"""The counting behind the charts of Explore, without a database."""

import numpy as np

from app.repositories.explore_board import Rows
from app.schemas.image_filters import REGION_COLUMNS, REGION_ROWS
from app.services import board_counts as counts
from app.services.board_counts import Annotated


def rows(groups: list[str], met: list[int], **columns: list) -> Rows:
    found = {name: np.array(column) for name, column in columns.items()}
    return Rows(found | {"met": np.array(met, dtype=int)}, groups)


def found(images: Rows, boxes: Rows, polygons: Rows) -> Annotated:
    return Annotated(images, {"box": boxes, "polygon": polygons})


def test_numbers_outside_of_a_scale_are_in_its_first_and_last_bar():
    bars = counts.bar_of(np.array([-5, 0, 9.9, 10, 20, 99]), [0, 10, 20, 30])
    assert bars.tolist() == [0, 0, 0, 1, 2, 2]


def test_an_image_counts_once_in_each_bar():
    places, images = np.array([0, 0, 0, 2]), np.array([1, 1, 3, 1])
    assert counts.count_images(places, images, 3, 4) == [2, 0, 1]
    assert counts.count_images(places[:0], images[:0], 3, 4) == [0, 0, 0]


def test_percentiles_of_each_group_leave_out_what_is_unknown():
    numbers, groups = np.array([5, np.nan, 1, 3, np.nan]), np.array([2, 2, 0, 0, 1])
    assert counts.percentiles(numbers, groups, 4, (0, 50)) == [[1, 2], None, [5, 5], None]


def test_cells_of_boxes_are_those_from_the_first_to_the_last():
    last_column, last_row = REGION_COLUMNS - 1, REGION_ROWS - 1
    boxes = [
        (0, 0, last_column, last_row),
        (2, 1, 3, 1),
        (last_column, last_row, last_column, last_row),
    ]
    cells = counts.box_cells(*np.array(boxes).T)
    grid = np.reshape(cells, (REGION_ROWS, REGION_COLUMNS))
    assert grid.sum() == REGION_COLUMNS * REGION_ROWS + 3
    assert grid[1, 2] == grid[1, 3] == grid[last_row, last_column] == 2


def test_one_object_has_to_meet_all_filters():
    boxes = rows(["box_size", "box_ratio"], [0b01, 0b10, 0b11], image=[0, 0, 1])
    board = found(rows([], [0, 0], place=[0, 1]), boxes, rows([], [], image=np.array([], int)))
    assert board.images().tolist() == [False, True]
    # The chart of the sizes shows what the other filter leaves
    assert board.images(("box_size",)).tolist() == [True, True]
    assert board.objects("box", ("box_size",), "image")[0].tolist() == [0, 1]


def test_a_label_needs_an_object_of_every_kind_that_is_filtered_for():
    boxes = rows(["box_size"], [1, 1], image=[0, 0], label=[0, 1], size=[4.0, 5.0])
    polygons = rows(["polygon_size"], [1], image=[0], label=[1], size=[6.0])
    left = found(rows([], [0], place=[0]), boxes, polygons).labelled(("labels",))
    assert left["label"].tolist() == [1, 1]
    assert left["is_box"].tolist() == [True, False]
