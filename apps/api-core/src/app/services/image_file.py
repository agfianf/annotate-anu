"""Resolve stored image keys within the configured share root."""

from pathlib import Path

from fastapi import HTTPException, status
from PIL import Image

from app.config import settings

#: The kinds of picture that every browser shows and none runs as a page, by Pillow's name for them.
SHOWN_AS = {
    "JPEG": "image/jpeg",
    "PNG": "image/png",
    "GIF": "image/gif",
    "BMP": "image/bmp",
    "WEBP": "image/webp",
}


def resolve_image_path(key: str, root: Path | None = None) -> Path:
    root = (root or settings.SHARE_ROOT).resolve()
    source = (root / key).resolve()
    if not source.is_relative_to(root):
        raise FileNotFoundError("Image not found")
    return source


def find_picture(key: str) -> tuple[Path, str]:
    """The file behind a key and its media type, which is read from the file itself: a name can say anything. Blocking.

    Raises FileNotFoundError alike for a key that leads out of the share, for a missing file and for one that is not a picture a browser can show.
    """
    try:
        source = resolve_image_path(key)
        if source.is_file():
            with Image.open(source, formats=tuple(SHOWN_AS)) as img:
                # Pillow calls a JPEG with a second photo inside, as phones make them, an MPO
                return source, SHOWN_AS.get(img.format, "image/jpeg")
    except (OSError, ValueError, Image.DecompressionBombError):
        pass
    raise FileNotFoundError("Image not found")


def require_relative_path(value: str, what: str = "filename") -> None:
    """Refuse a client's name or key that could point anywhere but below the place it is put.

    A filename becomes part of an image's s3_key, which is read as a path under the file share. Relative subfolders are fine.
    """
    if value.startswith("/") or "\\" in value or "\0" in value or ".." in value.split("/"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid {what} '{value}': use a name or a relative path without '..', a leading '/' or backslashes",
        )


def require_key_in_share(key: str, what: str = "s3_key") -> None:
    """Refuse a key that is not a relative path, or that a link inside the share leads out of it.

    The file itself need not exist yet.
    """
    require_relative_path(key, what)
    try:
        resolve_image_path(key)
    except FileNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid {what} '{key}': it leads outside the file share",
        ) from None
