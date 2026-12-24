"""A request that is too large is refused before it is stored.

The client is deliberately not used as a context manager: that would run the lifespan and load SAM3.
"""

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.main import app

MEGABYTE = 1024 * 1024
TOO_LARGE = {"detail": "The image is too large. The limit is 1 MB for each image."}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(settings, "MAX_IMAGE_SIZE_MB", 1)
    monkeypatch.setattr(settings, "MAX_BATCH_SIZE", 3)
    yield TestClient(app, headers={"Origin": "http://localhost:18712"})
    # Other tests add a middleware, which a started application refuses
    app.middleware_stack = None


def body(size: int, field: str = "image") -> dict:
    head = f'--x\r\nContent-Disposition: form-data; name="{field}"; filename="a.jpg"\r\n\r\n'.encode()
    return {
        "content": head + b"0" * size + b"\r\n--x--\r\n",
        "headers": {"Content-Type": "multipart/form-data; boundary=x"},
    }


@pytest.mark.parametrize("known_length", [True, False])
@pytest.mark.parametrize(
    ("route", "size"), [("prepare", 2 * MEGABYTE), ("inference/text", 2 * MEGABYTE), ("inference/batch", 4 * MEGABYTE)]
)
def test_a_request_over_the_limit_is_refused_with_a_reason(client, route, size, known_length):
    request = body(size)
    if not known_length:
        request["content"] = iter([request["content"][i : i + 65536] for i in range(0, size + 200, 65536)])
    response = client.post(f"/api/v1/sam3/{route}", **request)
    assert response.status_code == 413
    assert response.json() == TOO_LARGE
    assert response.headers["access-control-allow-origin"]


@pytest.mark.parametrize(("route", "size"), [("inference/text", MEGABYTE), ("inference/batch", 3 * MEGABYTE)])
def test_images_up_to_the_limit_reach_the_route(client, route, size):
    # The missing fields are what is wrong with it
    assert client.post(f"/api/v1/sam3/{route}", **body(size)).status_code == 422
