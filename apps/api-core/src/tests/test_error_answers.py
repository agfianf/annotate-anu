"""What a client is told when a request is rejected or fails."""

import logging

import pytest
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.helpers.logger import logger
from app.repositories.export import SavedFilterRepository
from app.routers import share
from app.services.filesystem import FileSystemService
from tests.api_support import asgi_client, make_world


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


async def _upload(engine, tmp_path, files):
    from app.main import app

    app.dependency_overrides[share.get_filesystem_service] = lambda: FileSystemService(tmp_path)
    try:
        async with asgi_client(engine, await make_world(engine)) as client:
            return await client.post(
                "/api/v1/share/upload", params={"destination": ""}, files=files
            )
    finally:
        app.dependency_overrides.clear()


async def test_more_than_a_thousand_files_fit_in_one_upload(engine, tmp_path):
    files = [("files", (f"{i:04}.jpg", b"x", "image/jpeg")) for i in range(1001)]
    response = await _upload(engine, tmp_path, files)
    assert response.status_code == 200, response.text
    assert response.json()["data"]["total_uploaded"] == 1001


async def test_a_file_without_a_name_is_a_validation_error(engine, tmp_path):
    from app.main import app

    app.dependency_overrides[share.get_filesystem_service] = lambda: FileSystemService(tmp_path)
    body = b'--b\r\nContent-Disposition: form-data; name="files"\r\nContent-Type: image/jpeg\r\n\r\nx\r\n--b--\r\n'
    try:
        async with asgi_client(engine, await make_world(engine)) as client:
            response = await client.post(
                "/api/v1/share/upload",
                params={"destination": ""},
                content=body,
                headers={"Content-Type": "multipart/form-data; boundary=b"},
            )
    finally:
        app.dependency_overrides.clear()
    assert response.status_code == 422, response.text
    assert response.json()["meta"]["errors"]


async def test_a_rejected_nan_is_a_validation_error(engine):
    world = await make_world(engine)
    async with asgi_client(engine, world) as client:
        response = await client.post(
            f"{world.url}/saved-filters",
            content='{"name": "x", "filter_config": {"quality_min": NaN}}',
            headers={"Content-Type": "application/json"},
        )
    assert response.status_code == 422, response.text


async def test_a_crash_is_logged_and_answered_with_a_reference_only(engine, monkeypatch, caplog):
    secret = "SELECT hashed_password FROM users -- /data/share/secret.jpg"

    async def crash(*_args):
        raise RuntimeError(secret)

    monkeypatch.setattr(SavedFilterRepository, "list_for_project", crash)
    monkeypatch.setattr(logger, "disabled", False)  # alembic switches existing loggers off
    world = await make_world(engine)
    with caplog.at_level(logging.ERROR):
        async with asgi_client(engine, world) as client:
            response = await client.get(f"{world.url}/saved-filters")
    assert response.status_code == 500
    assert "hashed_password" not in response.text and "/data/share" not in response.text
    error_id = response.json()["meta"]["error_id"]
    assert error_id in response.json()["message"]
    logged = next(r for r in caplog.records if error_id in r.getMessage())
    assert secret in str(logged.exc_info[1])


async def test_a_browser_on_another_origin_can_read_the_answer_to_a_crash(engine, monkeypatch):
    async def crash(*_args):
        raise RuntimeError("boom")

    monkeypatch.setattr(SavedFilterRepository, "list_for_project", crash)
    world = await make_world(engine)
    origin = settings.CORS_ORIGINS[0]
    async with asgi_client(engine, world) as client:
        response = await client.get(f"{world.url}/saved-filters", headers={"Origin": origin})
    assert response.status_code == 500
    assert response.headers["access-control-allow-origin"] in ("*", origin)
    assert response.json()["meta"]["error_id"]
