"""Request validation that answers before the model is involved.

The client is deliberately not used as a context manager: that would run the lifespan and load SAM3.
"""

import pytest
from fastapi.testclient import TestClient

from app.main import app

IMAGE = ("image", ("image.jpg", b"unused", "image/jpeg"))


@pytest.fixture
def client():
    return TestClient(app)


@pytest.mark.parametrize(
    ("route", "data"),
    [
        ("text", {}),
        ("text", {"text_prompt": "cat", "threshold": "1.5"}),
        ("text", {"text_prompt": "cat", "mask_threshold": "-0.1"}),
        ("bbox", {"bounding_boxes": "[]", "simplify_tolerance": "11"}),
        ("point", {}),
    ],
)
def test_invalid_form_fields_are_422_in_the_error_format(client, route, data):
    response = client.post(f"/api/v1/sam3/inference/{route}", data=data, files=[IMAGE])
    assert response.status_code == 422
    body = response.json()
    assert body["error"] == "Validation Error"
    assert body["details"][0]["field"].startswith("body.")


def test_bbox_rejects_malformed_json(client):
    response = client.post("/api/v1/sam3/inference/bbox", data={"bounding_boxes": "nope"}, files=[IMAGE])
    assert response.status_code == 400
    assert response.json()["detail"] == "Invalid JSON format for bounding_boxes"


def test_batch_rejects_a_prompt_count_that_differs_from_the_image_count(client):
    files = [("images", ("a.jpg", b"unused", "image/jpeg"))]
    response = client.post("/api/v1/sam3/inference/batch", data={"text_prompts": '["a", "b"]'}, files=files)
    assert response.status_code == 400
    assert "must match" in response.json()["detail"]
