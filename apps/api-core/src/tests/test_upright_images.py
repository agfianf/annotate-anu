"""A photo stored on its side is measured, cropped, scaled and exported the way a browser shows it."""

import io
import zipfile

import numpy as np
import pytest
from PIL import Image

from app.services.export import _add_image_file
from app.services.roi_crop import ROICropService
from app.services.thumbnail import ThumbnailService

BLACK, WHITE = (0, 0, 0), (255, 255, 255)


@pytest.fixture(params=["JPEG", "PNG"])
def turned(request, tmp_path):
    """Stored 800 × 600 with a black left half, shown 600 × 800 with a black top half."""
    image = Image.new("RGB", (800, 600), "white")
    image.paste("black", (0, 0, 400, 600))
    exif = Image.Exif()
    exif[0x0112] = 6
    path = tmp_path / f"photo.{request.param.lower()}"
    image.save(path, request.param, exif=exif)
    return path


def shows_black_top(img: Image.Image) -> bool:
    width, height = img.size
    top, bottom = (img.convert("L").getpixel((width // 2, height * part // 8)) for part in (1, 7))
    return height > width and top < 20 and bottom > 235


async def test_size_and_thumbnail(turned, tmp_path):
    service = ThumbnailService()
    service.base_path = tmp_path
    info = await service.get_image_info(turned.name)
    assert (info["width"], info["height"]) == (600, 800)

    target = tmp_path / "thumb.jpg"
    service._render_thumbnail(turned, target, (200, 160))
    with Image.open(target) as thumbnail:
        assert thumbnail.size == (120, 160)
        assert shows_black_top(thumbnail)


def test_crop(turned, tmp_path):
    target = tmp_path / "crop.jpg"
    ROICropService._render_crop("a", turned, target, (0.2, 0.05, 0.8, 0.35))
    with Image.open(target) as crop:
        assert crop.convert("L").getextrema()[1] < 40  # only the black top half


def test_exported_file_is_upright(turned, tmp_path):
    with zipfile.ZipFile(tmp_path / "out.zip", "w") as archive:
        _add_image_file(archive, turned, "a")
    with zipfile.ZipFile(tmp_path / "out.zip") as archive:
        content = archive.read("a")
    with Image.open(io.BytesIO(content)) as exported:
        assert exported.size == (600, 800)
        assert exported.getexif().get(0x0112, 1) == 1
        assert shows_black_top(exported)


def test_other_files_are_exported_byte_for_byte(tmp_path):
    plain, broken = tmp_path / "plain.jpg", tmp_path / "broken.jpg"
    Image.new("RGB", (40, 30), "red").save(plain)
    broken.write_bytes(b"not an image")
    with zipfile.ZipFile(tmp_path / "out.zip", "w") as archive:
        for path in (plain, broken):
            _add_image_file(archive, path, path.name)
    with zipfile.ZipFile(tmp_path / "out.zip") as archive:
        assert archive.read("plain.jpg") == plain.read_bytes()
        assert archive.read("broken.jpg") == b"not an image"


@pytest.mark.parametrize("orientation", [1, 6])
def test_a_picture_with_16_bits_keeps_its_brightness(tmp_path, orientation):
    """Its thumbnail failed, and its crops were white."""
    values = np.full((60, 80), 128 * 257, "uint16")
    exif = Image.Exif()
    exif[0x0112] = orientation
    Image.fromarray(values).save(tmp_path / "a.png", exif=exif)

    ThumbnailService()._render_thumbnail(tmp_path / "a.png", tmp_path / "thumb.jpg", (40, 40))
    ROICropService._render_crop("a", tmp_path / "a.png", tmp_path / "crop.jpg", (0, 0, 1, 1))
    for name in ("thumb.jpg", "crop.jpg"):
        with Image.open(tmp_path / name) as img:
            assert abs(img.convert("L").getpixel((5, 5)) - 128) <= 2
            assert (img.width > img.height) == (orientation == 1)
