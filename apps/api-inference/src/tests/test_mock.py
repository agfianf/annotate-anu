"""SAM3_MOCK: the whole service without a model."""

import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.config import settings
from app.main import app

ROUTE = "/api/v1/sam3"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(settings, "SAM3_MOCK", True)
    with TestClient(app) as client:
        yield client


@pytest.fixture(scope="module")
def picture() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (400, 200)).save(buffer, "PNG")
    return buffer.getvalue()


def prompt(client, kind, picture, **data):
    files = {"image": ("a.png", picture, "image/png")} if picture else None
    response = client.post(f"{ROUTE}/inference/{kind}", data=data, files=files)
    assert response.status_code == 200, response.text
    return response.json()["data"]


def test_it_is_healthy_and_says_what_it_is(client):
    health = client.get(f"{ROUTE}/health").json()
    assert health["status"] == "healthy" and health["device"] == "mock"


def test_a_name_finds_one_object_in_the_middle(client, picture):
    found = prompt(client, "text", picture, text_prompt="car", return_visualization="true")
    assert found["boxes"] == [pytest.approx([120, 60, 280, 140])]
    assert found["masks"][0]["area"] == pytest.approx(3.1416 * 80 * 40, rel=0.02)
    assert found["visualization_base64"]
    assert prompt(client, "text", picture, text_prompt="car", threshold=0.95)["num_objects"] == 0


def test_every_included_box_gets_an_object(client, picture):
    boxes = "[[10,10,60,60,1],[100,100,150,150,0],[200,20,300,120,1]]"
    found = prompt(client, "bbox", picture, bounding_boxes=boxes)
    assert found["boxes"] == [[10, 10, 60, 60], [200, 20, 300, 120]]


def test_a_click_finds_what_is_under_it(client, picture):
    found = prompt(client, "point", picture, points="[[100,100]]", point_labels="[1]")
    (x0, y0, x1, y1), polygon = found["boxes"][0], found["masks"][0]["polygons"][0]
    assert x0 < 100 < x1 and y0 < 100 < y1
    assert all(x0 - 1 <= x <= x1 + 1 and y0 - 1 <= y <= y1 + 1 for x, y in polygon)


def test_a_prepared_image_is_named_by_its_key(client, picture):
    files = {"image": ("a.png", picture, "image/png")}
    prepared = client.post(f"{ROUTE}/prepare", files=files)
    assert prepared.status_code == 200, prepared.text
    key = prepared.json()["data"]["image_key"]
    assert prompt(client, "text", None, text_prompt="car", image_key=key)["num_objects"] == 1
    gone = client.post(f"{ROUTE}/inference/text", data={"text_prompt": "car", "image_key": "ab"})
    assert gone.status_code == 409


def test_signing_in_is_still_needed(client, monkeypatch):
    monkeypatch.setattr(settings, "CORE_API_URL", "http://127.0.0.1:1")
    response = client.post(f"{ROUTE}/inference/text", data={"text_prompt": "car", "image_key": "ab"})
    assert response.status_code == 401
