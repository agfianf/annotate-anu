"""Upload size and image dimension limits, checked before anything reaches the model."""

import asyncio
import io

import pytest
from fastapi import UploadFile
from PIL import Image

from app.config import settings
from app.integrations.sam3.inference import SAM3Inference


def upload(content: bytes) -> UploadFile:
    return UploadFile(io.BytesIO(content), filename="image.jpg")


def encoded(width: int, height: int, mode: str = "RGB", format: str = "PNG") -> bytes:
    buffer = io.BytesIO()
    Image.new(mode, (width, height)).save(buffer, format=format)
    return buffer.getvalue()


def test_upload_at_the_size_limit_is_read(monkeypatch):
    monkeypatch.setattr(settings, "MAX_IMAGE_SIZE_MB", 1)
    content = b"x" * (1024 * 1024)
    assert asyncio.run(SAM3Inference._read_upload(upload(content))) == content


def test_upload_over_the_size_limit_is_rejected(monkeypatch):
    monkeypatch.setattr(settings, "MAX_IMAGE_SIZE_MB", 1)
    with pytest.raises(ValueError, match="exceeds limit of 1MB"):
        asyncio.run(SAM3Inference._read_upload(upload(b"x" * (1024 * 1024 + 1))))


def test_image_is_decoded_to_rgb():
    image = SAM3Inference._decode_image(encoded(8, 6, mode="RGBA"))
    assert (image.mode, image.size) == ("RGB", (8, 6))


@pytest.mark.parametrize(("width", "height"), [(65, 8), (8, 65)])
def test_image_over_the_dimension_limit_is_rejected(monkeypatch, width, height):
    monkeypatch.setattr(settings, "MAX_IMAGE_DIMENSION", 64)
    with pytest.raises(ValueError, match="exceeds max dimension 64"):
        SAM3Inference._decode_image(encoded(width, height))


def test_corrupt_image_is_rejected():
    with pytest.raises(ValueError, match="Unsupported or corrupt"):
        SAM3Inference._decode_image(b"not an image")


def test_a_photo_stored_on_its_side_is_read_upright():
    image = Image.new("RGB", (40, 30), "white")
    image.paste("black", (0, 0, 20, 30))  # the left half, which is the top once turned
    exif = Image.Exif()
    exif[0x0112] = 6
    content = io.BytesIO()
    image.save(content, "PNG", exif=exif)

    shown = SAM3Inference._decode_image(content.getvalue())
    assert shown.size == (30, 40)
    assert (shown.getpixel((15, 5)), shown.getpixel((15, 35))) == ((0, 0, 0), (255, 255, 255))
