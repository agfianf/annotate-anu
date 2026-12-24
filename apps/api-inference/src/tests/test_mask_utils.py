"""Mask to polygon conversion."""

import numpy as np
import pytest
import torch

from app.integrations.sam3.mask_utils import mask_to_polygons, masks_to_numpy, masks_to_polygon_data


def square_mask(size=100, start=20, stop=60):
    mask = np.zeros((size, size), dtype=np.uint8)
    mask[start:stop, start:stop] = 255
    return mask


def test_square_becomes_its_four_corners():
    polygons = mask_to_polygons(square_mask())
    assert len(polygons) == 1
    assert sorted(map(tuple, polygons[0])) == [(20, 20), (20, 59), (59, 20), (59, 59)]


def test_disconnected_regions_and_holes_each_get_a_polygon():
    mask = square_mask()
    mask[30:40, 30:40] = 0
    mask[80:90, 80:90] = 255
    assert len(mask_to_polygons(mask)) == 3


def test_contours_with_too_few_points_are_dropped():
    mask = np.zeros((20, 20), dtype=np.uint8)
    mask[5, 5] = 255
    assert mask_to_polygons(mask) == []


@pytest.mark.parametrize(
    "masks",
    [
        torch.tensor([[[0, 1], [1, 0]]], dtype=torch.int64),
        torch.tensor([[0, 1], [1, 0]], dtype=torch.bool),
        np.array([[[0, 1], [1, 0]]], dtype=np.uint8),
        np.array([[0, 7], [7, 0]], dtype=np.int64),
    ],
)
def test_masks_to_numpy_normalises_shape_dtype_and_values(masks):
    result = masks_to_numpy(masks)
    assert result.dtype == np.uint8
    assert result.tolist() == [[[0, 255], [255, 0]]]


def test_polygon_data_reports_pixel_area_per_mask():
    stack = np.stack([square_mask(), square_mask(start=0, stop=10)])
    data = masks_to_polygon_data(stack)
    assert [item["area"] for item in data] == [1600.0, 100.0]
    assert all(len(item["polygons"]) == 1 for item in data)


def test_no_detections_gives_no_polygon_data():
    assert masks_to_polygon_data(torch.zeros((0, 10, 10), dtype=torch.int64)) == []
