"""Prompting by image key: what the client may leave out, and what it hears when the features are gone."""

import asyncio
import io

import pytest
from fastapi import UploadFile
from fastapi.testclient import TestClient

from app.integrations.sam3.inference import ImageNotPreparedError, SAM3Inference
from app.main import app

PROMPTS = [
    ("text", {"text_prompt": "cat"}),
    ("bbox", {"bounding_boxes": "[[0,0,9,9,1]]"}),
    ("point", {"points": "[[1,1]]"}),
]


class FakeInference:
    """Answers like SAM3Inference for an image that was never prepared."""

    async def _missing(self, *, image_file, image_key, **_):
        assert image_file is None and image_key == "ab"
        raise ImageNotPreparedError

    inference_text = inference_bbox = inference_point = _missing


@pytest.fixture
def client():
    @app.middleware("http")
    async def with_fake(request, call_next):
        request.state.sam3_inference = FakeInference()
        return await call_next(request)

    yield TestClient(app)
    app.user_middleware.pop(0)
    app.middleware_stack = None


@pytest.mark.parametrize(("route", "data"), PROMPTS)
def test_expired_key_is_a_409_so_the_client_can_resend_the_image(client, route, data):
    response = client.post(f"/api/v1/sam3/inference/{route}", data={**data, "image_key": "ab"})
    assert response.status_code == 409


@pytest.mark.parametrize(("route", "data"), PROMPTS)
def test_a_prompt_needs_an_image_or_a_key(client, route, data):
    response = client.post(f"/api/v1/sam3/inference/{route}", data=data)
    assert response.status_code == 400
    assert "image_key" in response.json()["detail"]


def test_an_uploaded_image_wins_over_the_key_and_gives_the_same_key_again():
    inference = SAM3Inference()
    upload = UploadFile(io.BytesIO(b"pixels"), filename="a.jpg")
    content, key = asyncio.run(inference._image_source(upload, "ab"))
    assert content == b"pixels"
    assert asyncio.run(inference._image_source(None, key.hex())) == (None, key)


def test_a_malformed_key_is_rejected():
    with pytest.raises(ValueError, match="not a valid key"):
        asyncio.run(SAM3Inference()._image_source(None, "xyz"))
