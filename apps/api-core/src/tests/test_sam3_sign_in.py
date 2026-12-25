"""The built-in SAM3 is told who asks. Other models are somebody else's servers and are not."""

from types import SimpleNamespace

import httpx
import pytest

from app.services.inference_proxy import InferenceProxyService

SIGN_IN = "Bearer token-of-the-user"
ANSWER = {"num_objects": 0, "boxes": [], "scores": [], "masks": [], "processing_time_ms": 1}


@pytest.mark.parametrize("model_id", ["sam3", "a-model-of-ours"])
@pytest.mark.parametrize("prompt", [{"text_prompt": "car"}, {"bounding_boxes": [[0, 0, 5, 5, 1]]}])
async def test_only_the_built_in_sam3_gets_the_sign_in(model_id, prompt):
    asked = []

    def answer(request):
        asked.append(request)
        return httpx.Response(200, json={"data": ANSWER})

    proxy = InferenceProxyService(sam3_url="http://sam3.test")
    proxy._client = httpx.AsyncClient(transport=httpx.MockTransport(answer))
    model = SimpleNamespace(
        id=model_id,
        name="M",
        endpoint_url="http://model.test",
        endpoint_config=None,
        auth_token="key-of-the-model",
    )
    ask = proxy.text_prompt if "text_prompt" in prompt else proxy.bbox_prompt
    await ask(
        model=model,
        image_bytes=b"x",
        image_filename="a.jpg",
        image_content_type="image/jpeg",
        threshold=0.5,
        mask_threshold=0.5,
        simplify_tolerance=1.5,
        return_visualization=False,
        authorization=SIGN_IN,
        **prompt,
    )
    await proxy.aclose()
    expected = SIGN_IN if model_id == "sam3" else "Bearer key-of-the-model"
    assert [request.headers["authorization"] for request in asked] == [expected]
