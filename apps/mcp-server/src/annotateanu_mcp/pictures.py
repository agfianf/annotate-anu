"""Getting pictures from AnnotateANU, and turning what is on them into marks to draw."""

import asyncio
from collections.abc import Iterable
from typing import Any
from urllib.parse import quote

from PIL import Image

from .client import Api
from .lookups import JobImage, Labels
from .render import Mark, open_image

#: Pictures fetched at the same time.
AT_ONCE = 6


async def job_picture_bytes(api: Api, image: JobImage) -> bytes:
    """The file itself, at full size. This is what a model has to see, so that its pixels are those of the image."""
    return await api.fetch(f"/jobs/{image.job_id}/images/{image.id}/file")


async def job_picture(api: Api, image: JobImage) -> Image.Image:
    data = await job_picture_bytes(api, image)
    return await asyncio.to_thread(open_image, data)


async def pool_thumbnail(api: Api, path: str, size: str = "2x") -> Image.Image:
    """A small version of a picture in the pool by its path: 1x is 256 pixels, 2x 512, 3x 768, 4x 1024."""
    data = await api.fetch(f"/share/thumbnail/{quote(path)}", size=size)
    return await asyncio.to_thread(open_image, data)


async def annotations_of(api: Api, image: JobImage) -> dict[str, list[dict[str, Any]]]:
    """`detections`, `segmentations`, `tags`, `keypoints`, and the open suggestions as `predictions`."""
    found = await api.get(f"/images/{image.id}/annotations")
    for shape in (*found["segmentations"], *found["predictions"]):
        if polygon := shape.get("polygon"):
            # Nothing checks that a stored point has two numbers
            shape["polygon"] = [point[:2] for point in polygon if len(point) >= 2]
    return found


def percent(shape: dict[str, Any]) -> int | None:
    """Confidence in whole percent, rounded down as api-core and the web app do. So a number that is shown can be given as `min_percent`."""
    confidence = shape.get("confidence")
    return None if confidence is None else int(confidence * 100 + 1e-6)


def marks_of(
    shapes: Iterable[dict[str, Any]], labels: Labels, prefix: str = "", start: int = 1
) -> list[Mark]:
    """Numbered marks for boxes, outlines or suggestions. The numbers are how an agent matches picture and list."""
    return [
        Mark(
            shape=shape,
            text=f"{prefix}{number} {labels.name_of(shape['label_id'])}",
            color=labels.color_of(shape["label_id"]),
            dashed="run_id" in shape,
        )
        for number, shape in enumerate(shapes, start)
        if shape.get("polygon") or shape.get("x_min") is not None
    ]
