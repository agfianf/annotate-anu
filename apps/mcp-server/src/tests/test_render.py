import base64
import io

import pytest
from mcp.server.mcpserver.exceptions import ToolError
from PIL import Image

from annotateanu_mcp import render
from annotateanu_mcp.geometry import Box
from annotateanu_mcp.render import Mark, Tile, contact_sheet, draw, image_content, open_image

from .conftest import png

GREY, BLUE, RED, GREEN = (136, 136, 136), (0, 0, 255), (255, 0, 0), (0, 128, 0)


def plain(width: int = 400, height: int = 300) -> Image.Image:
    return Image.new("RGB", (width, height), GREY)


def box(x_min: float, y_min: float, x_max: float, y_max: float) -> dict:
    return {"x_min": x_min, "y_min": y_min, "x_max": x_max, "y_max": y_max}


def amount(picture: Image.Image, color: tuple[int, int, int]) -> int:
    return sum(count for count, found in picture.getcolors(1 << 24) if found == color)


def test_a_photo_on_its_side_is_turned_upright():
    exif = Image.Exif()
    exif[0x0112] = 6
    data = io.BytesIO()
    plain(40, 30).save(data, "JPEG", exif=exif)
    assert open_image(data.getvalue()).size == (30, 40)


def test_what_is_no_picture_or_too_large_is_refused(monkeypatch):
    with pytest.raises(ToolError, match="not a picture"):
        open_image(b"<html>")
    monkeypatch.setattr(render, "MAX_PIXELS", 100)
    with pytest.raises(ToolError, match="too large"):
        open_image(png(20, 20))


def test_a_shape_is_drawn_where_it_is():
    picture = draw(plain(), [Mark(box(0.25, 0.5, 0.75, 1), color="#0000FF")], 1280)
    assert picture.size == (400, 300)
    assert picture.getpixel((100, 200)) == picture.getpixel((200, 150)) == BLUE
    assert picture.getpixel((200, 225)) == picture.getpixel((90, 200)) == GREY


def test_an_outline_is_followed_and_not_its_box():
    triangle = {"polygon": [[0.5, 0.1], [0.9, 0.9], [0.1, 0.9]]}
    picture = draw(plain(300, 300), [Mark(triangle, color="#0000FF")], 300)
    assert picture.getpixel((150, 270)) == picture.getpixel((90, 150)) == BLUE
    assert picture.getpixel((30, 30)) == picture.getpixel((30, 150)) == GREY


def test_a_large_picture_shrinks_and_its_shapes_with_it():
    picture = draw(plain(4000, 1000), [Mark(box(0.5, 0, 1, 1), color="#0000FF")], 1000)
    assert picture.size == (1000, 250)
    assert picture.getpixel((500, 125)) == BLUE


def test_a_region_is_enlarged_and_shapes_keep_their_place():
    region = Box(x_min=0.5, y_min=0.5, x_max=0.75, y_max=0.75)
    picture = draw(plain(), [Mark(box(0.625, 0.4, 0.9, 0.9), color="#0000FF")], 800, region)
    assert picture.size == (800, 600)
    assert picture.getpixel((400, 300)) == BLUE
    assert amount(picture.crop((0, 0, 390, 600)), BLUE) == 0


def test_a_region_of_less_than_a_pixel_can_be_shown():
    region = Box(x_min=0.5, y_min=0.5, x_max=0.5001, y_max=0.5001)
    assert max(draw(plain(), [Mark(box(0, 0, 1, 1), "1 Car")], 640, region).size) == 640


@pytest.mark.parametrize(
    "place", [(0, 0, 0.05, 0.05), (0.97, 0, 1, 0.05), (0, 0.97, 0.05, 1), (0.97, 0.97, 1, 1)]
)
def test_a_caption_at_the_edge_stays_on_the_picture(place):
    middle = draw(plain(), [Mark(box(0.4, 0.4, 0.45, 0.45), "12 Elephant", "#0000FF")], 400)
    edge = draw(plain(), [Mark(box(*place), "12 Elephant", "#0000FF")], 400)
    assert amount(edge, (255, 255, 255)) == amount(middle, (255, 255, 255)) > 0


def test_a_caption_is_readable_on_light_and_dark_colors():
    light = draw(plain(), [Mark(box(0.2, 0.2, 0.8, 0.8), "1 Bus", "#FFE000")], 400)
    dark = draw(plain(), [Mark(box(0.2, 0.2, 0.8, 0.8), "1 Bus", "#101040")], 400)
    assert light.convert("L").getextrema()[0] < 40 and dark.convert("L").getextrema()[1] > 215


def test_a_suggested_outline_of_many_points_is_dashed_too():
    """Models answer with outlines whose segments are shorter than a dash."""
    edge = [[0.2 + 0.6 * step / 100, 0.2] for step in range(101)]
    outline = {"polygon": [*edge, [0.8, 0.8], [0.2, 0.8]]}
    picture = draw(plain(), [Mark(outline, color="#0000FF", dashed=True)], 400)
    along = [picture.getpixel((x, 60)) for x in range(90, 310)]
    assert 0.3 < along.count(BLUE) / len(along) < 0.7


#: Found while writing these. To be taken off together with the fix in `draw`.
def test_a_shape_outside_the_region_leaves_nothing_behind():
    region = Box(x_min=0.5, y_min=0.5, x_max=1, y_max=1)
    outside = Mark(box(0.1, 0.1, 0.2, 0.2), "1 Car", "#0000FF")
    assert amount(draw(plain(), [outside], 400, region), BLUE) == 0


def test_no_caption_hides_another():
    """Shapes that start in nearly the same corner are common: an object and a part of it, or a label and its suggestion."""
    marks = [
        Mark(box(0.3, 0.3, 0.7, 0.7), "1 Car", "#0000FF"),
        Mark(box(0.31, 0.32, 0.8, 0.8), "2 Bus", "#FF0000"),
        Mark(box(0.32, 0.34, 0.9, 0.9), "3 Van", "#008000"),
    ]
    together = draw(plain(), marks, 400)
    for mark, color in zip(marks, (BLUE, RED, GREEN), strict=True):
        alone = amount(draw(plain(), [mark], 400), color)
        # A caption may lie on a line, which is some 150 pixels. A hidden caption would be over 500
        assert amount(together, color) > alone - 250


def test_a_contact_sheet_shows_every_picture_in_order():
    tiles = [Tile(Image.new("RGB", (200, 100), color), "x" * 300) for color in (BLUE, RED, GREEN)]
    sheet = contact_sheet(tiles, columns=2, tile_side=100)
    assert sheet.size == (218, 262)
    assert [sheet.getpixel(at) for at in ((56, 56), (162, 56), (56, 184))] == [BLUE, RED, GREEN]
    # Next to the last one nothing is drawn, and no caption runs into the next column
    assert sheet.getpixel((162, 184)) == sheet.getpixel((109, 117)) == (255, 255, 255)


def test_a_picture_goes_out_as_a_jpeg():
    block = image_content(plain())
    assert block.mime_type == "image/jpeg"
    assert Image.open(io.BytesIO(base64.b64decode(block.data))).size == (400, 300)
