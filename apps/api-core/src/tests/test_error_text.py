"""An exception nobody wrote for the user is answered with a reference, not with its text."""

import json
import re
import shutil
import uuid
from datetime import datetime, timezone

import httpx
import pytest
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from app.helpers.errors import RefusalError, public_message
from app.models.byom import registered_models
from app.routers import share
from app.schemas.models.base import ModelBase
from app.services.filesystem import FileSystemService
from app.services.inference_proxy import InferenceProxyService
from app.services.moondream_proxy import MoondreamProxyService
from app.services.thumbnail import ThumbnailService
from tests.router_support import World, app, error

SECRET = "postgresql://user:password@10.0.0.5/db /data/share/private"
REFERENCE = re.compile(r"^Something went wrong on the server\. Error reference: [0-9a-f]{12}$")


@pytest.fixture
async def client(db_engine):
    engine = create_async_engine(
        db_engine.url.set(drivername="postgresql+asyncpg"), poolclass=NullPool
    )
    # Nothing listens on port 1
    proxy = InferenceProxyService(sam3_url="http://127.0.0.1:1")

    async def with_state(scope, receive, send):
        scope.setdefault("state", {}).update(engine=engine, inference_proxy=proxy)
        await app(scope, receive, send)

    transport = httpx.ASGITransport(app=with_state, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        user = World(db_engine).user()
        client.headers.update(user["headers"])
        yield client
    app.dependency_overrides.clear()
    await proxy.aclose()
    await engine.dispose()


def crash(*_args, **_kwargs):
    raise RuntimeError(SECRET)


async def crash_later(*_args, **_kwargs):
    raise RuntimeError(SECRET)


def test_only_a_refusal_keeps_its_words():
    assert public_message(RefusalError("No images match"), "x") == "No images match"
    for unexpected in (
        RuntimeError(SECRET),
        ValueError(SECRET),
        json.JSONDecodeError(SECRET, "", 0),
    ):
        assert REFERENCE.match(public_message(unexpected, "x"))


async def text_inference(client):
    return await client.post(
        "/api/v1/inference/text",
        data={"model_id": "sam3", "text_prompt": "cat"},
        files={"image": ("a.jpg", b"x", "image/jpeg")},
    )


async def test_a_model_that_cannot_be_reached_is_named_without_its_address(client):
    response = await text_inference(client)
    assert response.status_code == 502, response.text
    assert response.json()["message"] == "Model SAM3 (Built-in) could not be reached"


async def test_a_crash_during_inference_is_answered_with_a_reference(client, monkeypatch):
    monkeypatch.setattr(InferenceProxyService, "text_prompt", crash_later)
    response = await text_inference(client)
    assert response.status_code == 500
    assert REFERENCE.match(response.json()["message"]) and SECRET not in response.text


async def test_an_inactive_model_is_said_to_be_inactive_not_missing(client, db_engine):
    model = World(db_engine).insert(
        registered_models,
        id=str(uuid.uuid4()),
        name="Sleeper",
        endpoint_url="http://127.0.0.1:1",
        is_active=False,
    )
    response = await client.post(
        "/api/v1/inference/text",
        data={"model_id": str(model["id"]), "text_prompt": "cat"},
        files={"image": ("a.jpg", b"x", "image/jpeg")},
    )
    assert response.json() == error(400, "Model Sleeper is not active")


async def test_share_errors_leave_the_cause_in_the_log(client, tmp_path, monkeypatch):
    app.dependency_overrides[share.get_filesystem_service] = lambda: FileSystemService(tmp_path)
    thumbnails = ThumbnailService()
    thumbnails.base_path = tmp_path
    app.dependency_overrides[share.get_thumbnail_service] = lambda: thumbnails
    (tmp_path / "set").mkdir()
    (tmp_path / "set" / "a.jpg").write_bytes(b"not an image")

    info = await client.post("/api/v1/share/batch-info", json=["set/a.jpg", "set/none.jpg"])
    errors = [entry["error"] for entry in info.json()["data"]["errors"]]
    assert str(tmp_path) not in info.text
    assert REFERENCE.match(errors[0]) and errors[1] == "Image not found: set/none.jpg"

    def refuse(path, *_args, **_kwargs):
        raise PermissionError(13, "Permission denied", str(path))

    monkeypatch.setattr(shutil, "rmtree", refuse)
    deleted = await client.post("/api/v1/share/delete", json={"paths": ["set"]})
    assert deleted.json()["data"]["failed"] == [{"path": "set", "error": "Permission denied"}]

    monkeypatch.setattr(FileSystemService, "save_uploaded_file", crash_later)
    upload = await client.post(
        "/api/v1/share/upload",
        params={"destination": "set"},
        files=[("files", ("b.jpg", b"x", "image/jpeg"))],
    )
    assert REFERENCE.match(upload.json()["data"]["failed"][0]["reason"])


@pytest.mark.parametrize(
    "failure, message",
    [
        (httpx.ConnectError(SECRET), "Could not reach the API"),
        (RuntimeError(SECRET), None),
    ],
)
async def test_a_connection_test_does_not_repeat_what_went_wrong(monkeypatch, failure, message):
    service = MoondreamProxyService(httpx.AsyncClient)
    now = datetime.now(timezone.utc)
    model = ModelBase(
        id="1",
        name="Moon",
        endpoint_url="http://moondream.invalid",
        is_active=True,
        is_healthy=True,
        created_at=now,
        updated_at=now,
    )

    async def fail(*_args, **_kwargs):
        raise failure

    monkeypatch.setattr(httpx.AsyncClient, "post", fail)
    result = await service.test_connection(model)
    assert result.success is False and SECRET not in result.message
    assert result.message == message if message else REFERENCE.match(result.message)
