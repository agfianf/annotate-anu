"""Pictures for the agent: small enough to read, with numbered shapes drawn on them."""

import base64
import io
from collections.abc import Sequence
from dataclasses import dataclass, field
from math import hypot
from typing import Any

from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ImageContent
from PIL import Image, ImageDraw, ImageFont, ImageOps, UnidentifiedImageError

from .geometry import Box, box_of

#: Larger pictures are refused before they are decoded.
MAX_PIXELS = 120_000_000


@dataclass
class Mark:
    """A shape to draw. `shape` has a `polygon` or corners, as shares of the picture."""

    shape: dict[str, Any]
    text: str = ""
    color: str = "#2563EB"
    #: Suggestions are dashed, as in the web app.
    dashed: bool = False


@dataclass
class Tile:
    """One picture of a contact sheet."""

    image: Image.Image
    caption: str
    marks: Sequence[Mark] = field(default_factory=list)


def open_image(data: bytes) -> Image.Image:
    """Decode a picture the way up it is meant to be, which is how the API measures it."""
    try:
        image = Image.open(io.BytesIO(data))
        if image.width * image.height > MAX_PIXELS:
            raise ToolError("This picture is too large to show")
        return ImageOps.exif_transpose(image).convert("RGB")
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise ToolError("This file is not a picture that can be shown") from error


def _dashed(draw: ImageDraw.ImageDraw, points: list, color: str, width: int) -> None:
    """The dashes go on around corners, because the segments of an outline are often shorter than one dash."""
    dash = 4 * width
    gone = 0.0
    for (x1, y1), (x2, y2) in zip(points, points[1:], strict=False):
        length = hypot(x2 - x1, y2 - y1)
        at = 0.0
        while at < length:
            left = dash - gone % dash
            end = min(at + left, length)
            if int(gone // dash) % 2 == 0:
                a, b = at / length, end / length
                start = x1 + (x2 - x1) * a, y1 + (y2 - y1) * a
                stop = x1 + (x2 - x1) * b, y1 + (y2 - y1) * b
                draw.line([start, stop], fill=color, width=width)
            # A rest too small to add up would never end
            gone += max(end - at, 1e-6)
            at = end if end > at else length


def _free_place(
    box: tuple[float, float, float, float],
    text: tuple[float, float],
    size: tuple[int, int],
    taken: list[tuple[float, float, float, float]],
) -> tuple[float, float, float, float]:
    """Where a caption hides the least of the captions that are there: at a corner of its shape, preferably above it."""
    x_min, y_min, x_max, y_max = box
    width, height = text
    places = []
    for y in (y_min - height, y_min, y_max, y_max - height):
        for x in (x_min, x_max - width):
            x = min(max(x, 0), max(size[0] - width, 0))
            y = min(max(y, 0), max(size[1] - height, 0))
            places.append((x, y, x + width, y + height))

    def hidden(place: tuple[float, float, float, float]) -> float:
        return sum(
            max(0, min(place[2], other[2]) - max(place[0], other[0]))
            * max(0, min(place[3], other[3]) - max(place[1], other[1]))
            for other in taken
        )

    # The first of equals
    return min(places, key=hidden)


def _readable_on(color: str) -> str:
    red, green, blue = (int(color[i : i + 2], 16) for i in (1, 3, 5))
    return "#000000" if 0.299 * red + 0.587 * green + 0.114 * blue > 150 else "#FFFFFF"


#: What is shown is enlarged to this if it is smaller, so that shapes and numbers have room.
LEAST_SIDE = 896
WHOLE = Box(x_min=0, y_min=0, x_max=1, y_max=1)


def draw_large(image: Image.Image, marks: Sequence[Mark], longest: int) -> Image.Image:
    """The whole picture with the marks on it, enlarged if it is small."""
    side = min(longest, max(*image.size, LEAST_SIDE))
    return draw(image, marks, side, WHOLE)


def draw(
    image: Image.Image, marks: Sequence[Mark], side: int, region: Box | None = None
) -> Image.Image:
    """The picture, or a region of it, at most `side` pixels long, with the marks on it. Small regions are enlarged."""
    left, top, right, bottom = (
        region.pixels(*image.size) if region else (0, 0, image.width, image.height)
    )
    width, height = max(right - left, 1), max(bottom - top, 1)
    scale = side / max(width, height)
    if not region:
        scale = min(scale, 1)
    size = max(1, round(width * scale)), max(1, round(height * scale))
    canvas = image.resize(size, Image.Resampling.LANCZOS, box=(left, top, right, bottom))
    pen = ImageDraw.Draw(canvas)
    line = max(2, round(max(size) / 500))
    font = ImageFont.load_default(max(12, round(max(size) / 75)))

    def place(x: float, y: float) -> tuple[float, float]:
        return (x * image.width - left) * scale, (y * image.height - top) * scale

    captions = []
    for mark in marks:
        x_min, y_min, x_max, y_max = box_of(mark.shape)
        x1, y1 = place(x_min, y_min)
        x2, y2 = place(x_max, y_max)
        if x1 >= size[0] or y1 >= size[1] or x2 <= 0 or y2 <= 0:
            continue
        outline = mark.shape.get("polygon") or [
            (x_min, y_min),
            (x_max, y_min),
            (x_max, y_max),
            (x_min, y_max),
        ]
        points = [place(x, y) for x, y in outline]
        points.append(points[0])
        if mark.dashed:
            _dashed(pen, points, mark.color, line)
        else:
            pen.line(points, fill=mark.color, width=line, joint="curve")
        if mark.text:
            captions.append((mark, (x1, y1, x2, y2)))
    # On top of every outline, so that no number is crossed out
    taken: list[tuple[float, float, float, float]] = []
    for mark, around in captions:
        box = pen.textbbox((0, 0), mark.text, font=font)
        spot = _free_place(around, (box[2] + 6, box[3] + 4), size, taken)
        taken.append(spot)
        pen.rectangle(spot, fill=mark.color)
        pen.text((spot[0] + 3, spot[1] + 1), mark.text, fill=_readable_on(mark.color), font=font)
    return canvas


def contact_sheet(tiles: Sequence[Tile], columns: int, tile_side: int) -> Image.Image:
    """Several pictures in one, each with its caption below."""
    columns = min(columns, len(tiles)) or 1
    bar, gap = 22, 6
    rows = (len(tiles) + columns - 1) // columns
    cell = tile_side + gap, tile_side + bar + gap
    sheet = Image.new("RGB", (columns * cell[0] + gap, rows * cell[1] + gap), "#FFFFFF")
    pen, font = ImageDraw.Draw(sheet), ImageFont.load_default(14)
    for index, tile in enumerate(tiles):
        x = gap + index % columns * cell[0]
        y = gap + index // columns * cell[1]
        picture = draw(tile.image, tile.marks, tile_side)
        offset = (tile_side - picture.width) // 2, (tile_side - picture.height) // 2
        pen.rectangle((x, y, x + tile_side, y + tile_side), fill="#F1F5F9")
        sheet.paste(picture, (x + offset[0], y + offset[1]))
        caption = tile.caption
        while caption and pen.textlength(caption, font=font) > tile_side:
            caption = caption[:-2].rstrip("…") + "…" if len(caption) > 2 else ""
        pen.text((x, y + tile_side + 3), caption, fill="#0F172A", font=font)
    return sheet


def image_content(image: Image.Image, longest: int | None = None) -> ImageContent:
    """A picture as a content block, made smaller if a side is over `longest`. JPEG, because photos as PNG are many times larger."""
    if longest and max(image.size) > longest:
        image = ImageOps.contain(image, (longest, longest), Image.Resampling.LANCZOS)
    buffer = io.BytesIO()
    image.save(buffer, "JPEG", quality=85)
    return ImageContent(
        type="image", data=base64.b64encode(buffer.getvalue()).decode(), mime_type="image/jpeg"
    )
