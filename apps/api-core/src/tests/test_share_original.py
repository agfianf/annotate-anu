"""`GET /share/original/{path}`: the file itself for the full-size view, and nothing but a picture from inside the share."""

import os

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image

from app.config import settings
from app.dependencies.auth import get_current_active_user
from app.routers import share as share_router

URL = "/api/v1/share/original"
SVG = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
HTML = b"<!doctype html><script>alert(1)</script>"


@pytest.fixture
def share(tmp_path, monkeypatch):
    share = tmp_path / "share"
    share.mkdir()
    monkeypatch.setattr(settings, "SHARE_ROOT", share)
    monkeypatch.setattr(settings, "SHARE_THUMBNAIL_CACHE_DIR", tmp_path / "cache")
    return share


@pytest.fixture
def client(share) -> TestClient:
    app = FastAPI()
    app.include_router(share_router.router)
    app.dependency_overrides[get_current_active_user] = lambda: object()
    return TestClient(app)


def write(path, kind: str = "JPEG", size=(1200, 900), **options):
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", size, (120, 90, 200)).save(path, kind, **options)
    return path


def assert_missing(response) -> None:
    """The route's own answer, and not one about an address that no route has."""
    assert (response.status_code, response.json()) == (404, {"detail": "Image not found"})


@pytest.mark.parametrize(
    "name, kind, media_type",
    [
        ("photo.jpg", "JPEG", "image/jpeg"),
        ("a folder/ünï çode.jpeg", "JPEG", "image/jpeg"),
        ("drawing.png", "PNG", "image/png"),
        ("moving.gif", "GIF", "image/gif"),
        ("old.bmp", "BMP", "image/bmp"),
        ("small.webp", "WEBP", "image/webp"),
        # The file decides, not its name
        ("really-a-png.jpg", "PNG", "image/png"),
        ("really-a-png.html", "PNG", "image/png"),
    ],
)
def test_the_file_is_sent_unchanged(client, share, name, kind, media_type):
    source = write(share / name, kind)
    response = client.get(f"{URL}/{name}")
    assert response.status_code == 200
    assert response.content == source.read_bytes()
    assert response.headers["content-type"] == media_type
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["cache-control"] == "private, max-age=86400"


def test_a_photo_with_a_second_one_inside_is_a_jpeg(client, share):
    """Phones save these as .jpg, and no browser knows the type `image/mpo`."""
    more = [Image.new("RGB", (64, 48), "red")]
    write(share / "phone.jpg", "MPO", save_all=True, append_images=more)
    assert client.get(f"{URL}/phone.jpg").headers["content-type"] == "image/jpeg"


@pytest.mark.parametrize(
    "name, content",
    [
        ("picture.svg", SVG),
        ("picture.jpg", SVG),
        ("page.html", HTML),
        ("page.png", HTML),
        ("empty.jpg", b""),
        ("notes.txt", b"secret"),
    ],
)
def test_what_is_not_a_picture_counts_as_missing(client, share, name, content):
    (share / name).write_bytes(content)
    assert_missing(client.get(f"{URL}/{name}"))


def test_a_picture_browsers_do_not_show_counts_as_missing(client, share):
    write(share / "scan.tif", "TIFF")
    assert_missing(client.get(f"{URL}/scan.tif"))


def test_missing_files_and_folders(client, share):
    write(share / "folder" / "photo.jpg")
    for path in ("nope.jpg", "folder", "folder/", "", "photo%00.jpg", "a" * 5000):
        assert_missing(client.get(f"{URL}/{path}"))


@pytest.mark.parametrize(
    "path",
    [
        "%2e%2e/secret.jpg",
        "%2e%2e%2fsecret.jpg",
        "folder/%2e%2e/%2e%2e/secret.jpg",
        "folder%2f..%2f..%2fsecret.jpg",
        "%2fROOT%2fsecret.jpg",
        "/ROOT/secret.jpg",
        "link.jpg",
        "linked/secret.jpg",
        "%2e%2e/share-too/secret.jpg",
    ],
)
def test_nothing_outside_the_share_is_reachable(client, share, tmp_path, path):
    """The file outside is a real picture, so only its place can be what refuses it."""
    secret = write(tmp_path / "secret.jpg")
    # A neighbour whose name starts like the share's
    write(tmp_path / "share-too" / "secret.jpg")
    write(share / "folder" / "photo.jpg")
    (share / "link.jpg").symlink_to(secret)
    (share / "linked").symlink_to(tmp_path)
    path = path.replace("ROOT", str(tmp_path).strip("/").replace("/", "%2f"))
    assert_missing(client.get(f"{URL}/{path}"))


def test_a_link_inside_the_share_is_followed(client, share):
    source = write(share / "folder" / "photo.jpg")
    (share / "link.jpg").symlink_to(source)
    assert client.get(f"{URL}/link.jpg").content == source.read_bytes()


def test_a_file_the_browser_has_is_not_sent_again(client, share):
    source = write(share / "photo.jpg")
    first = client.get(f"{URL}/photo.jpg")
    known = {"If-None-Match": first.headers["etag"]}
    again = client.get(f"{URL}/photo.jpg", headers=known)
    assert (again.status_code, again.content) == (304, b"")
    assert again.headers["etag"] == first.headers["etag"]
    assert again.headers["cache-control"] == "private, max-age=86400"

    write(source, size=(800, 800))
    later = source.stat().st_mtime + 60
    os.utime(source, (later, later))
    changed = client.get(f"{URL}/photo.jpg", headers=known)
    assert (changed.status_code, changed.content) == (200, source.read_bytes())


def test_batch_info_gives_the_details_of_a_file(client, share):
    """The full-size view shows these next to the picture."""
    source = write(share / "folder" / "photo.jpg")
    # Stored lying on its side: the size is the one a browser shows
    lying = Image.Exif()
    lying[0x0112] = 6
    write(share / "phone.jpeg", size=(400, 300), exif=lying)
    response = client.post(
        "/api/v1/share/batch-info", json=["folder/photo.jpg", "phone.jpeg", "nope.jpg"]
    )
    assert response.json()["data"] == {
        "images": [
            {
                "path": "folder/photo.jpg",
                "width": 1200,
                "height": 900,
                "size": source.stat().st_size,
                "mime_type": "image/jpg",
                "channels": 3,
                "thumbnail_url": "/api/v1/share/thumbnail/folder/photo.jpg",
            },
            {
                "path": "phone.jpeg",
                "width": 300,
                "height": 400,
                "size": (share / "phone.jpeg").stat().st_size,
                "mime_type": "image/jpeg",
                "channels": 3,
                "thumbnail_url": "/api/v1/share/thumbnail/phone.jpeg",
            },
        ],
        "errors": [{"path": "nope.jpg", "error": "Image not found: nope.jpg"}],
    }
