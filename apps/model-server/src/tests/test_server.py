"""Model server behaviour that needs no weights and no GPU."""

import io
import os
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app import inference, main, registry


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(registry, "MODELS_DIR", tmp_path / "models")
    return TestClient(main.app)


@pytest.mark.parametrize("name", ["../escape", "nested/model", "/etc/passwd"])
def test_model_names_cannot_leave_the_models_directory(client, name):
    with pytest.raises(ValueError, match="Invalid model name"):
        registry.model_path(name)


def test_empty_server_is_healthy_and_lists_nothing(client):
    assert client.get("/health").json()["models"] == 0
    assert client.get("/models").json()["models"] == []


def test_upload_accepts_only_pt_files(client):
    response = client.post("/models/upload", files={"file": ("weights.onnx", b"x")})
    assert response.status_code == 400
    assert not registry.MODELS_DIR.exists()


def test_oversized_upload_is_rejected_and_not_kept(client, monkeypatch):
    monkeypatch.setattr(main, "MAX_UPLOAD_BYTES", 4)
    response = client.post("/models/upload", files={"file": ("big.pt", b"12345")})
    assert response.status_code == 413
    assert list(registry.MODELS_DIR.iterdir()) == []


class RunsCode:
    """Unpickles by creating the folder it names, as a stand-in for any code."""

    def __init__(self, folder):
        self.folder = str(folder)

    def __reduce__(self):
        return os.mkdir, (self.folder,)


def test_code_inside_an_uploaded_file_does_not_run(client, tmp_path):
    torch = pytest.importorskip("torch")
    weights = io.BytesIO()
    torch.save({"model": RunsCode(tmp_path / "ran")}, weights)
    response = client.post("/models/upload", files={"file": ("evil.pt", weights.getvalue())})
    assert not (tmp_path / "ran").exists()
    assert response.status_code == 400
    assert "could not be opened" in response.json()["detail"]
    assert list(registry.MODELS_DIR.iterdir()) == []


@pytest.mark.parametrize("limit", [4, 1000], ids=["too large", "cannot be opened"])
def test_a_refused_upload_leaves_the_model_of_that_name(client, monkeypatch, limit):
    pytest.importorskip("ultralytics")
    monkeypatch.setattr(main, "MAX_UPLOAD_BYTES", limit)
    registry.MODELS_DIR.mkdir()
    (registry.MODELS_DIR / "mine.pt").write_bytes(b"in use")
    response = client.post("/models/upload", files={"file": ("mine.pt", b"not a model")})
    assert response.status_code in (400, 413)
    assert {path.name: path.read_bytes() for path in registry.MODELS_DIR.iterdir()} == {"mine.pt": b"in use"}


def test_unknown_model_is_404(client):
    assert client.get("/models/nope/health").status_code == 404
    assert client.delete("/models/nope").status_code == 404


def test_polygon_area():
    assert inference._polygon_area([[0, 0], [4, 0], [4, 3], [0, 3]]) == 12
    assert inference._polygon_area([[0, 0], [4, 0]]) == 0


def test_prediction_settings_do_not_follow_ultralytics_defaults():
    calls = []

    def predict(**kwargs):
        calls.append(kwargs)
        return [SimpleNamespace(boxes=None, masks=None)]

    buffer = io.BytesIO()
    Image.new("RGB", (8, 8)).save(buffer, format="PNG")
    loaded = registry.LoadedModel("fake", None, SimpleNamespace(predict=predict), "detect", ["thing"])
    inference.run(loaded, buffer.getvalue(), 0.25, None, False)
    # An RGB array here would swap red and blue for the model.
    assert isinstance(calls[0]["source"], Image.Image)
    assert {k: calls[0][k] for k in ("conf", "iou", "max_det", "retina_masks")} == {
        "conf": 0.25,
        "iou": 0.7,
        "max_det": 300,
        "retina_masks": False,
    }


def test_a_photo_stored_on_its_side_is_read_upright():
    image = Image.new("RGB", (40, 30), "white")
    image.paste("black", (0, 0, 20, 30))  # the left half, which is the top once turned
    exif = Image.Exif()
    exif[0x0112] = 6
    content = io.BytesIO()
    image.save(content, "PNG", exif=exif)

    shown = inference._open_upright(content.getvalue())
    assert shown.size == (30, 40)
    assert (shown.getpixel((15, 5)), shown.getpixel((15, 35))) == ((0, 0, 0), (255, 255, 255))
