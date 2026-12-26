"""Large requests are refused before they are stored, and only somebody who is signed in may send one."""

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import update

from app.config import settings
from app.core.security import (
    create_access_token,
    create_personal_token,
    create_refresh_token,
    hash_token,
)
from app.middleware.body_limit import SIGNED_OUT_LIMIT
from app.models.access_token import personal_access_tokens
from app.models.user import users
from app.routers.model_server import model_server_service
from tests.router_support import World, error, http_client

UPLOAD = "/api/v1/model-server/models/upload"
SIGN_IN = error(401, "Sign in to send this much data")
TOO_LARGE = error(413, "This is too large to send at once. The limit is 2 MB.")
ORIGIN = "http://localhost:5173"


@pytest.fixture
async def client(db_engine, monkeypatch):
    monkeypatch.setattr(settings, "MAX_REQUEST_SIZE_MB", 2)
    async for client in http_client(db_engine):
        client.headers["Origin"] = ORIGIN
        yield client


@pytest.fixture
def taken(client):
    """How many bytes the application took in, per request."""
    counts, inner = [], client._transport.app

    async def counting(scope, receive, send):
        counts.append(0)

        async def counted():
            message = await receive()
            counts[-1] += len(message.get("body", b""))
            return message

        await inner(scope, counted, send)

    client._transport.app = counting
    return counts


def form(size: int) -> dict:
    """A multipart body with one file of `size` bytes."""
    head = b'--x\r\nContent-Disposition: form-data; name="file"; filename="a.pt"\r\n\r\n'
    return {
        "content": head + b"0" * size + b"\r\n--x--\r\n",
        "headers": {"Content-Type": "multipart/form-data; boundary=x"},
    }


async def in_chunks(content: bytes):
    for start in range(0, len(content), 65536):
        yield content[start : start + 65536]


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


NOT_SIGNED_IN = {
    "no token": {},
    "forged": bearer("a.b.c"),
    "refresh token": bearer(create_refresh_token({"sub": "x"})),
    "made-up personal token": bearer(create_personal_token()),
    "other scheme": {"Authorization": f"Basic {create_access_token({'sub': 'x'})}"},
}


@pytest.mark.parametrize("sender", NOT_SIGNED_IN)
async def test_a_large_upload_without_sign_in_is_refused_unread(client, taken, sender):
    request = form(SIGNED_OUT_LIMIT)
    request["headers"] |= NOT_SIGNED_IN[sender]
    response = await client.post(UPLOAD, **request)
    assert response.json() == SIGN_IN
    # Without these a browser reports a network error, and the web app could not renew the token
    assert response.headers["access-control-allow-origin"] in ("*", ORIGIN)
    assert taken == [0]


async def test_a_body_of_unknown_length_is_cut_off_without_sign_in(client, taken):
    request = form(4 * SIGNED_OUT_LIMIT)
    request["content"] = in_chunks(request["content"])
    response = await client.post(UPLOAD, **request)
    assert response.json() == SIGN_IN
    assert SIGNED_OUT_LIMIT < taken[0] <= SIGNED_OUT_LIMIT + 65536


@pytest.mark.parametrize("known_length", [True, False])
async def test_nobody_sends_more_than_the_limit(client, db_engine, taken, known_length):
    request = form(2 * 1024 * 1024)
    request["headers"] |= World(db_engine).user("admin")["headers"]
    if not known_length:
        request["content"] = in_chunks(request["content"])
    response = await client.post(UPLOAD, **request)
    assert response.json() == TOO_LARGE
    assert response.headers["access-control-allow-origin"] in ("*", ORIGIN)
    assert taken[0] <= 2 * 1024 * 1024 + 65536 and (taken == [0]) == known_length


@pytest.mark.parametrize("known_length", [True, False])
async def test_a_signed_in_user_sends_up_to_the_limit(client, db_engine, monkeypatch, known_length):
    size = 2 * 1024 * 1024 - 200
    sizes = []

    async def upload_model(file):
        sizes.append(file.size)
        return {"name": "a", "size_bytes": 1, "task": "detect", "classes": [], "endpoint_url": ""}

    monkeypatch.setattr(model_server_service, "upload_model", upload_model)
    request = form(size)
    request["headers"] |= World(db_engine).user("admin")["headers"]
    if not known_length:
        request["content"] = in_chunks(request["content"])
    response = await client.post(UPLOAD, **request)
    assert response.is_success, response.text
    assert sizes == [size]


@pytest.mark.parametrize("state", ["valid", "expired", "withdrawn", "owner deactivated"])
async def test_a_personal_access_token_sends_large_requests_while_it_is_valid(
    client, db_engine, taken, monkeypatch, state
):
    async def upload_model(file):
        return {"name": "a", "size_bytes": 1, "task": "detect", "classes": [], "endpoint_url": ""}

    monkeypatch.setattr(model_server_service, "upload_model", upload_model)
    world, now = World(db_engine), datetime.now(timezone.utc)
    token = create_personal_token()
    world.insert(
        personal_access_tokens,
        user_id=world.user("admin", is_active=state != "owner deactivated")["id"],
        name="Agent",
        token_hash=hash_token(token),
        expires_at=now + timedelta(days=-1 if state == "expired" else 1),
        revoked_at=now if state == "withdrawn" else None,
    )
    request = form(SIGNED_OUT_LIMIT)
    request["headers"] |= bearer(token)
    response = await client.post(UPLOAD, **request)
    if state == "valid":
        assert response.is_success, response.text
    else:
        assert response.json() == SIGN_IN and taken == [0]


@pytest.mark.parametrize("state", ["password changed", "deactivated"])
async def test_a_sign_in_that_has_ended_sends_no_large_requests(client, db_engine, taken, state):
    world = World(db_engine)
    user = world.user("admin")
    # After the user got their token
    ended = {
        "password changed": {"password_changed_at": datetime.now(timezone.utc)},
        "deactivated": {"is_active": False},
    }
    world.execute(update(users).where(users.c.id == user["id"]).values(**ended[state]))
    request = form(SIGNED_OUT_LIMIT)
    request["headers"] |= user["headers"]
    response = await client.post(UPLOAD, **request)
    assert response.json() == SIGN_IN and taken == [0]


async def test_small_requests_need_no_sign_in(client):
    answer = await client.post("/api/v1/auth/login", data={"username": "nobody", "password": "x"})
    assert answer.status_code == 401
    assert answer.json()["message"] != SIGN_IN["message"]


def test_the_limit_leaves_room_for_the_largest_files():
    largest = type(settings).model_fields["MAX_REQUEST_SIZE_MB"].default
    # A model file, and a batch of images as the web app sends them
    assert largest > 500 and largest > 100 + settings.SHARE_MAX_UPLOAD_SIZE_MB
