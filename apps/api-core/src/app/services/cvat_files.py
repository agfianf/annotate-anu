"""The image files of a CVAT import: where they are in the share, and PNG copies of those that browsers cannot show. Blocking."""

import re
from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

import numpy as np
from PIL import Image

from app.helpers.images import ON_ITS_SIDE, channels_of, orientation
from app.services.image_file import resolve_image_path

#: Files looked at together. They are often on one spinning disk, which gets slower with more
READERS = 16

NOT_SHOWN_BY_BROWSERS = {".tif", ".tiff"}


@dataclass(frozen=True)
class Folders:
    """Where CVAT's two image folders are mounted below SHARE_ROOT, and where downloads and copies go."""

    share: str = "cvat-share"
    data: str = "cvat-data"
    converted: str = "cvat-converted"
    download: str = "cvat-downloads"

    @classmethod
    def of_server(cls, address: str) -> "Folders":
        """With a folder for the downloads from this server alone: every CVAT counts from 1, so two of them can have a file of the same number and name."""
        name = re.sub(r"[^a-z0-9.-]+", "_", address.split("://")[-1].lower()).strip("_")
        return cls(download=f"{cls.download}/{name}")

    def original(self, path: str, storage: str, data_id: int) -> str:
        """The key of a file that CVAT read from its share, of one that somebody uploaded there ("local"), or of one that is downloaded."""
        if storage == "share":
            folder = self.share
        else:
            folder = f"{self.download if storage == 'download' else self.data}/{data_id}/raw"
        return str(PurePosixPath(folder, path.lstrip("/")))

    def name(self, key: str) -> str:
        """The name that CVAT has for a file, the opposite of `original`."""
        for folder in (self.download, self.data):
            if key.startswith(f"{folder}/"):
                return key.removeprefix(f"{folder}/").split("/", 2)[-1]
        return key.removeprefix(f"{self.share}/")

    def shown(self, original: str) -> str:
        """The key of the file that people see: the file itself, or its PNG copy."""
        if PurePosixPath(original).suffix.lower() in NOT_SHOWN_BY_BROWSERS:
            return f"{self.converted}/{original}.png"
        return original


@dataclass(frozen=True)
class File:
    """What the header of an image file says."""

    bytes: int
    #: Width and height of the stored picture, which lies on its side in many photos from phones
    stored: tuple[int, int]
    #: EXIF orientation, 1 when the stored picture is shown as it is
    orientation: int = 1
    #: As `helpers.images.channels_of` counts them
    channels: int | None = None

    @property
    def shown(self) -> tuple[int, int]:
        """Width and height as a browser shows it."""
        return self.stored[::-1] if self.orientation in ON_ITS_SIDE else self.stored

    def turned_since(self, width: int, height: int) -> int:
        """The orientation that labels drawn on a picture of this size still have to follow.

        CVAT 1.x does not look at the orientation: people labelled the picture as it is stored. Where its size is the turned one, CVAT did turn it.
        """
        return 1 if (width, height) != self.stored else self.orientation


def inspect(root: Path, keys: Iterable[str]) -> dict[str, File]:
    """Read the header of each file. Those that are not there or no readable image are left out."""

    def look(key: str) -> tuple[str, File | None]:
        try:
            source = resolve_image_path(key, root)
            with Image.open(source) as img:
                return key, File(
                    source.stat().st_size, img.size, orientation(img), channels_of(img)
                )
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
            return key, None

    with ThreadPoolExecutor(READERS) as pool:
        return {key: file for key, file in pool.map(look, keys) if file is not None}


def convert(root: Path, originals: dict[str, str]) -> list[str]:
    """Write the missing PNG copies, `{original: copy}`, and return the originals that could not be read."""

    def write(pair: tuple[str, str]) -> str | None:
        original, copy = pair
        target = resolve_image_path(copy, root)
        if target.is_file():
            return None
        draft = target.with_name(f"{target.name}.part")
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            with Image.open(resolve_image_path(original, root)) as img:
                _eight_bits(img).save(draft, "PNG")
            # It gets its name when it is complete, so that a run that stops here leaves no half image
            draft.replace(target)
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
            draft.unlink(missing_ok=True)
            return original
        return None

    with ThreadPoolExecutor(4) as pool:
        return [original for original in pool.map(write, originals.items()) if original]


def _eight_bits(img: Image.Image) -> Image.Image:
    """The first page in a form that every browser shows. More than 8 bits are stretched over the range that is in use."""
    if img.mode in ("L", "RGB", "RGBA"):
        return img
    if img.mode.startswith(("I", "F")):
        values = np.nan_to_num(np.asarray(img, dtype="float64"))
        low, high = values.min(), values.max()
        return Image.fromarray(((values - low) / ((high - low) or 1) * 255).astype("uint8"))
    return img.convert("RGB")
