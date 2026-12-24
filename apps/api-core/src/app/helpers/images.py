"""Reading pictures the way people see them.

Phones often store a photo lying on its side with a note (EXIF orientation) saying how to turn it. Browsers follow the note and Pillow does not, so sizes, crops and thumbnails have to be asked for here to agree with what the annotator sees.
"""

from io import BytesIO
from pathlib import Path

from PIL import Image, ImageOps

_ORIENTATION = 0x0112
_ON_ITS_SIDE = {5, 6, 7, 8}


def _orientation(img: Image.Image) -> int:
    return img.getexif().get(_ORIENTATION, 1)


def is_turned(img: Image.Image) -> bool:
    """Whether the stored picture differs from the one a browser shows."""
    return _orientation(img) in range(2, 9)


def on_its_side(img: Image.Image) -> bool:
    """Whether width and height are swapped between the stored picture and the shown one."""
    return _orientation(img) in _ON_ITS_SIDE


def upright_size(img: Image.Image) -> tuple[int, int]:
    """Width and height as shown. Reads the header only."""
    width, height = img.size
    return (height, width) if on_its_side(img) else (width, height)


def upright(img: Image.Image) -> Image.Image:
    """The picture as shown; the same object when nothing has to be turned."""
    return ImageOps.exif_transpose(img) if is_turned(img) else img


def upright_file(path: Path) -> bytes:
    """The file as it is, or a copy with the picture turned when it is stored differently from how it is shown."""
    try:
        with Image.open(path) as img:
            if is_turned(img):
                out = BytesIO()
                options = {"quality": 95, "subsampling": 0} if img.format == "JPEG" else {}
                upright(img).save(out, img.format, **options)
                return out.getvalue()
    except (OSError, ValueError, SyntaxError):
        pass  # not readable as a picture: hand it over unchanged
    return path.read_bytes()
