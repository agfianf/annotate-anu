"""Reading pictures the way people see them.

Phones often store a photo lying on its side with a note (EXIF orientation) saying how to turn it. Browsers follow the note and Pillow does not, so sizes, crops and thumbnails have to be asked for here to agree with what the annotator sees.
"""

from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

_ORIENTATION = 0x0112
ON_ITS_SIDE = {5, 6, 7, 8}


def orientation(img: Image.Image) -> int:
    """The EXIF orientation from 1 to 8. 1 means that the picture is shown as it is stored, and stands for the values without a meaning too: some phones write 0."""
    value = img.getexif().get(_ORIENTATION, 1)
    return value if value in range(1, 9) else 1


def is_turned(img: Image.Image) -> bool:
    """Whether the stored picture differs from the one a browser shows."""
    return orientation(img) in range(2, 9)


def on_its_side(img: Image.Image) -> bool:
    """Whether width and height are swapped between the stored picture and the shown one."""
    return orientation(img) in ON_ITS_SIDE


def upright_size(img: Image.Image) -> tuple[int, int]:
    """Width and height as shown. Reads the header only."""
    width, height = img.size
    return (height, width) if on_its_side(img) else (width, height)


def upright(img: Image.Image) -> Image.Image:
    """The picture as shown; the same object when nothing has to be turned."""
    return ImageOps.exif_transpose(img) if is_turned(img) else img


def colours(img: Image.Image) -> Image.Image:
    """The picture in RGB. One with 16 bits for each pixel keeps its brightness, as in a browser, where Pillow would cut off all but the darkest part."""
    if img.mode.startswith("I"):
        # Turned here, because the note on how to turn it is lost with the numbers
        img = Image.fromarray((np.asarray(upright(img)).clip(0, 65535) // 257).astype("uint8"))
    return img.convert("RGB")


def channels_of(img: Image.Image) -> int:
    """How many channels the picture has as people see it: 1 grey, 2 grey with transparency, 3 color, 4 color with transparency. Reads the header only.

    A palette counts as the colors it stands for, and CMYK as the three colors every reader here turns it into."""
    is_grey = img.mode in ("1", "L", "LA", "La", "F") or img.mode.startswith("I")
    return (1 if is_grey else 3) + img.has_transparency_data


def upright_bytes(content: bytes) -> bytes:
    """The picture as it is, or a copy that is turned when it is stored differently from how it is shown."""
    try:
        with Image.open(BytesIO(content)) as img:
            if is_turned(img):
                out = BytesIO()
                options = {"quality": 95, "subsampling": 0} if img.format == "JPEG" else {}
                upright(img).save(out, img.format, **options)
                return out.getvalue()
    except (OSError, ValueError, SyntaxError):
        pass  # not readable as a picture: hand it over unchanged
    return content


def upright_for_a_model(content: bytes) -> bytes:
    """`upright_bytes` of a picture that somebody else has to read. One that is too large to be turned here goes to the model unchanged."""
    try:
        return upright_bytes(content)
    except Image.DecompressionBombError:
        return content


def upright_file(path: Path) -> bytes:
    """`upright_bytes` of a file."""
    return upright_bytes(path.read_bytes())


def is_picture(content: bytes, extension: str, allowed: set[str]) -> bool:
    """Whether the bytes begin as a picture of one of the allowed kinds, which are given as file extensions. Reads the header only. A kind that Pillow does not know cannot be checked and counts as one."""
    kinds = Image.registered_extensions()
    if extension.lower() not in kinds:
        return True
    try:
        with Image.open(BytesIO(content), formats=[kinds[end] for end in allowed if end in kinds]):
            return True
    except Image.DecompressionBombError:
        return True  # a picture, however large
    except (OSError, ValueError, SyntaxError):
        return False
