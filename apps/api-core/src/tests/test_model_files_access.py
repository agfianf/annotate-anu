"""The .pt files serve every project, so everybody may use them and only admins may add, replace or delete them."""

import pytest

from app.routers.model_server import model_server_service
from tests.router_support import World, error, http_client

FILE = {"file": ("best.pt", b"weights")}


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture
def reached(monkeypatch):
    """The calls that get through to the model server, which is not running here."""
    calls = []

    async def upload_model(file):
        calls.append(f"upload {file.filename}")
        return {
            "name": "best",
            "size_bytes": 7,
            "task": "detect",
            "classes": [],
            "endpoint_url": "",
        }

    async def delete_model(name):
        calls.append(f"delete {name}")
        return {"deleted": name}

    async def list_models():
        return {"models": [], "models_dir": "/models"}

    for call in (upload_model, delete_model, list_models):
        monkeypatch.setattr(model_server_service, call.__name__, call)
    return calls


@pytest.mark.parametrize("role", ["member", "annotator"])
async def test_only_admins_change_the_files(client, db_engine, reached, role):
    headers = World(db_engine).user(role)["headers"]
    refused = error(403, "Admin access required")
    upload = await client.post("/api/v1/model-server/models/upload", files=FILE, headers=headers)
    assert upload.json() == refused
    delete = await client.delete("/api/v1/model-server/models/best", headers=headers)
    assert delete.json() == refused
    assert reached == []

    listed = await client.get("/api/v1/model-server/models", headers=headers)
    assert listed.is_success, listed.text


async def test_an_admin_changes_the_files(client, db_engine, reached):
    headers = World(db_engine).user("admin")["headers"]
    upload = await client.post("/api/v1/model-server/models/upload", files=FILE, headers=headers)
    assert upload.is_success, upload.text
    delete = await client.delete("/api/v1/model-server/models/best", headers=headers)
    assert delete.is_success, delete.text
    assert reached == ["upload best.pt", "delete best"]
