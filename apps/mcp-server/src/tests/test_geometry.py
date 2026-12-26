import pytest
from pydantic import ValidationError

from annotateanu_mcp.geometry import Box, box_of, model_shapes, outline_area


def shapes(answer, width=200, height=100):
    return list(model_shapes(answer, width, height))


def test_pixels_become_shares_of_the_right_side():
    (box,) = shapes({"boxes": [[20, 10, 100, 50]], "scores": [0.7], "masks": []})
    assert box == {"confidence": 0.7, "x_min": 0.1, "y_min": 0.1, "x_max": 0.5, "y_max": 0.5}


def test_what_lies_outside_the_picture_is_cut_off():
    (box,) = shapes({"boxes": [[-5, -5, 250, 101]], "scores": [1.0000001]})
    assert box_of(box) == (0, 0, 1, 1)
    assert box["confidence"] == 1


def test_an_object_in_pieces_keeps_its_largest_outline():
    speck = [[0, 0], [2, 0], [2, 2]]
    line = [[0, 0], [200, 100]]
    body = [[100, 20], [180, 20], [180, 80], [100, 80]]
    (shape,) = shapes(
        {"boxes": [[0, 0, 180, 80]], "scores": [0.9], "masks": [{"polygons": [speck, line, body]}]}
    )
    assert shape["polygon"] == [[0.5, 0.2], [0.9, 0.2], [0.9, 0.8], [0.5, 0.8]]
    assert "x_min" not in shape


def test_a_mask_without_an_outline_falls_back_to_its_box():
    boxes = [[0, 0, 100, 50], [100, 50, 200, 100]]
    triangle = [[100, 50], [200, 50], [200, 100]]
    first, second = shapes(
        {
            "boxes": boxes,
            "scores": [0.9, 0.8],
            "masks": [{"polygons": []}, {"polygons": [triangle]}],
        }
    )
    assert box_of(first) == (0, 0, 0.5, 0.5) and "polygon" not in first
    assert second["confidence"] == 0.8 and len(second["polygon"]) == 3


def test_a_model_that_does_not_say_how_sure_it_is():
    (box,) = shapes({"boxes": [[0, 0, 100, 50]], "scores": [], "masks": None})
    assert box["confidence"] is None


@pytest.mark.parametrize("turned", [1, -1])
def test_the_area_does_not_depend_on_the_direction(turned):
    assert outline_area([(0, 0), (2, 0), (2, 1), (0, 1)][::turned]) == 2


@pytest.mark.parametrize(
    "corners", [(0.5, 0, 0.5, 1), (0.6, 0, 0.5, 1), (0, 0, 120, 80), (-0.1, 0, 0.5, 1)]
)
def test_boxes_that_are_none_are_refused(corners):
    with pytest.raises(ValidationError):
        Box(**dict(zip(("x_min", "y_min", "x_max", "y_max"), corners, strict=True)))
