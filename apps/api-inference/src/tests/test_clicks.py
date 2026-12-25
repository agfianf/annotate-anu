"""Clicks are followed one after the other, each correcting the mask the ones before it led to."""

import json
from types import SimpleNamespace

import pytest
import torch
from fastapi.testclient import TestClient

from app.integrations.sam3.inference import SAM3Inference
from app.main import app


def tracker(calls):
    """Returns masks filled with the number of the call and, of several, with their position behind the comma. The second of three is the surest."""

    def answer(*, input_points, input_labels, input_masks, multimask_output, **_):
        calls.append(
            {
                "points": input_points[0, 0].tolist(),
                "labels": input_labels[0, 0].tolist(),
                "mask": None
                if input_masks is None
                else (tuple(input_masks.shape), round(input_masks.mean().item(), 1)),
            }
        )
        n = 3 if multimask_output else 1
        masks = torch.stack([torch.full((4, 4), len(calls) + i / 10) for i in range(n)])[None, None]
        return SimpleNamespace(pred_masks=masks, iou_scores=torch.tensor([[[0.2, 0.9, 0.5][:n]]]))

    return answer


def follow(points, labels):
    calls = []
    inference = SAM3Inference()
    inference.tracker_model = tracker(calls)
    inputs = {"input_points": torch.tensor([[points]]), "input_labels": torch.tensor([[labels]])}
    return calls, *inference._follow_clicks(None, inputs)


def test_of_the_masks_for_one_click_the_surest_is_kept():
    calls, mask, score = follow([[1, 1]], [1])
    assert calls == [{"points": [[1, 1]], "labels": [1], "mask": None}]
    assert (tuple(mask.shape), round(mask.mean().item(), 1), round(score, 1)) == ((1, 1, 4, 4), 1.1, 0.9)


def test_each_further_click_corrects_the_mask_before_it():
    calls, mask, _ = follow([[1, 1], [2, 2], [3, 3]], [1, 0, 1])
    assert [(len(call["points"]), call["labels"], call["mask"]) for call in calls] == [
        (1, [1], None),
        (2, [1, 0], ((1, 1, 4, 4), 1.1)),
        (3, [1, 0, 1], ((1, 1, 4, 4), 2.0)),
    ]
    assert round(mask.mean().item(), 1) == 3.0


def test_the_first_point_on_the_object_goes_ahead_of_excluded_ones():
    calls, _, _ = follow([[1, 1], [2, 2], [3, 3]], [0, 1, 0])
    assert [(call["points"], call["labels"]) for call in calls] == [
        ([[2, 2]], [1]),
        ([[2, 2], [1, 1]], [1, 0]),
        ([[2, 2], [1, 1], [3, 3]], [1, 0, 0]),
    ]


@pytest.mark.parametrize(("count", "status"), [(100, 409), (101, 400)])
def test_the_number_of_points_is_limited(count, status):
    """Up to the limit the request gets as far as the image, which is not prepared here."""

    @app.middleware("http")
    async def with_sam3(request, call_next):
        request.state.sam3_inference = SAM3Inference()
        return await call_next(request)

    try:
        data = {"points": json.dumps([[1, 1]] * count), "image_key": "ab"}
        assert TestClient(app).post("/api/v1/sam3/inference/point", data=data).status_code == status
    finally:
        app.user_middleware.pop(0)
        app.middleware_stack = None
