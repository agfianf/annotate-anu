"""What a client is told when a request is rejected or fails."""

import io
import logging

import pytest
from PIL import Image
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.helpers.images import is_picture
from app.helpers.logger import logger
from app.repositories.export import SavedFilterRepository
from app.routers import share
from app.services.filesystem import FileSystemService
from tests.api_support import asgi_client, make_world


def picture(kind: str) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (4, 4)).save(out, kind)
    return out.getvalue()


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
    png = picture("PNG")
    files = [("files", (f"{i:04}.png", png, "image/png")) for i in range(1001)]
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


async def test_only_pictures_can_be_uploaded(engine, tmp_path):
    png = picture("PNG")
    good = {f"a.{end}": picture(k) for end, k in (("jpg", "JPEG"), ("gif", "GIF"), ("bmp", "BMP"))}
    # Many tools give a picture the wrong ending, and every browser shows it all the same
    good |= {"a.webp": picture("WEBP"), "b.JPEG": png}
    bad = {
        "page.jpg": b"<html><script>alert(1)</script></html>",
        "empty.png": b"",
        "start.png": png[:12],
        # Pillow reads these, but no browser shows them as a picture
        "print.jpg": b"%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 9 9\n%%EndComments\n",
        "scan.png": picture("TIFF"),
    }
    files = [("files", (name, body, "image/jpeg")) for name, body in (good | bad).items()]
    data = (await _upload(engine, tmp_path, files)).json()["data"]
    assert sorted(data["uploaded"]) == sorted(good) == sorted(p.name for p in tmp_path.iterdir())
    assert {f["filename"]: f["reason"] for f in data["failed"]} == {
        name: f"Not a picture: {name}" for name in bad
    }


def test_a_kind_of_picture_that_pillow_does_not_know_is_not_refused():
    """Somebody who allows it in the settings can store it, though it cannot be checked."""
    assert is_picture(b"x", ".raw3", {".jpg", ".raw3"}) and not is_picture(
        b"x", ".JPG", {".jpg", ".raw3"}
    )
