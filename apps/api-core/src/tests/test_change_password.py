"""Changing one's own password through `PATCH /api/v1/auth/me`."""

import asyncio
import threading
import uuid
from datetime import datetime, timedelta, timezone

import jwt
import pytest

from app.config import settings
from app.core.security import (
    create_access_token,
    decode_token,
    hash_password,
    is_from_before,
    verify_password,
)
from tests.router_support import World, error, http_client, recorded_statements

ME = "/api/v1/auth/me"
OLD = "Old-secret-1!"
NEW = "New-secret-2!"


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture
def user(db_engine):
    # Signing in takes no address under .test, which is what other test users have
    email = f"{uuid.uuid4().hex}@example.com"
    return World(db_engine).user(email=email, hashed_password=hash_password(OLD))


async def change(client, user, **fields):
    form = {"new_password": NEW, "confirm_new_password": NEW} | fields
    return await client.patch(ME, data=form, headers=user["headers"])


async def sign_in_status(client, user, password) -> int:
    form = {"username": user["email"], "password": password}
    return (await client.post("/api/v1/auth/login", data=form)).status_code


async def assert_password_is_still_old(client, user):
    assert await sign_in_status(client, user, OLD) == 200
    assert await sign_in_status(client, user, NEW) == 401


async def test_the_new_password_replaces_the_old_one(client, user):
    response = await change(client, user, current_password=OLD)
    assert response.status_code == 200, response.text
    assert response.json()["data"]["id"] == str(user["id"])
    assert "hashed_password" not in response.text
    assert await sign_in_status(client, user, NEW) == 200
    assert await sign_in_status(client, user, OLD) == 401


async def test_a_wrong_current_password_is_refused(client, user):
    response = await change(client, user, current_password="Wrong-secret-3!")
    assert response.status_code == 400
    assert response.json() == error(400, "Current password is incorrect")
    await assert_password_is_still_old(client, user)


async def test_a_missing_current_password_is_refused(client, user):
    response = await change(client, user)
    assert response.status_code == 400
    assert response.json() == error(400, "Current password is required to change password")
    await assert_password_is_still_old(client, user)


async def test_a_new_password_like_the_username_is_refused(client, user):
    password = f"{user['username'].capitalize()}!A1"
    response = await change(
        client, user, current_password=OLD, new_password=password, confirm_new_password=password
    )
    assert response.status_code == 400
    assert "too similar to username" in response.json()["message"]
    assert await sign_in_status(client, user, OLD) == 200


async def sign_in(client, user, password=OLD) -> str:
    """Sign in on one more device, and return the refresh token it keeps."""
    form = {"username": user["email"], "password": password}
    response = await client.post("/api/v1/auth/login", data=form)
    assert response.status_code == 200, response.text
    return response.json()["data"]["refresh_token"]


async def is_signed_in(client, refresh_token) -> bool:
    response = await client.post("/api/v1/auth/refresh", data={"refresh_token": refresh_token})
    assert response.status_code in (200, 401), response.text
    return response.status_code == 200


async def test_a_new_password_signs_out_the_other_devices_only(client, user, db_engine):
    here, elsewhere = await sign_in(client, user), await sign_in(client, user)
    somebody = World(db_engine).user(
        email=f"{uuid.uuid4().hex}@example.com", hashed_password=hash_password(OLD)
    )
    theirs = await sign_in(client, somebody)

    response = await change(client, user, current_password=OLD, refresh_token=here)

    assert response.status_code == 200, response.text
    assert await is_signed_in(client, here)
    assert not await is_signed_in(client, elsewhere)
    assert await is_signed_in(client, theirs)


async def test_a_new_password_signs_out_everywhere_when_no_device_is_named(client, user):
    device = await sign_in(client, user)
    assert (await change(client, user, current_password=OLD)).status_code == 200
    assert not await is_signed_in(client, device)


async def test_a_refused_password_or_a_new_name_signs_nobody_out(client, user):
    here, elsewhere = await sign_in(client, user), await sign_in(client, user)
    refused = await change(client, user, current_password="Wrong-secret-3!", refresh_token=here)
    assert refused.status_code == 400
    renamed = await client.patch(ME, data={"full_name": "New Name"}, headers=user["headers"])
    assert renamed.status_code == 200
    assert await is_signed_in(client, here)
    assert await is_signed_in(client, elsewhere)


async def overtake(monkeypatch, first, second):
    """Start `second` while `first` has checked the password but not saved anything yet, and return both results."""
    checked, go_on = threading.Event(), threading.Event()

    def verify(password, hashed):
        is_right = verify_password(password, hashed)
        if not checked.is_set():
            checked.set()
            go_on.wait(20)
        return is_right

    monkeypatch.setattr("app.services.auth.verify_password", verify)
    leading = asyncio.create_task(first)
    assert await asyncio.to_thread(checked.wait, 20)
    following = asyncio.create_task(second)
    # Long enough to finish, unless it waits for the first one as it should
    await asyncio.wait({following}, timeout=2)
    go_on.set()
    return await leading, await following


async def test_a_sign_in_during_the_change_is_signed_out_too(client, user, monkeypatch):
    device, response = await overtake(
        monkeypatch, sign_in(client, user), change(client, user, current_password=OLD)
    )
    assert response.status_code == 200, response.text
    assert not await is_signed_in(client, device)


async def test_of_two_changes_at_once_only_the_first_counts(client, user, monkeypatch):
    other = "Other-secret-4!"
    first, second = await overtake(
        monkeypatch,
        change(client, user, current_password=OLD),
        change(client, user, current_password=OLD, new_password=other, confirm_new_password=other),
    )
    assert first.status_code == 200, first.text
    assert second.json() == error(400, "Current password is incorrect")
    assert await sign_in_status(client, user, NEW) == 200


def bearer(access_token: str) -> dict:
    return {"Authorization": f"Bearer {access_token}"}


async def both_tokens(client, user, password=OLD) -> dict:
    """Sign in, and return the access token and the refresh token."""
    form = {"username": user["email"], "password": password}
    response = await client.post("/api/v1/auth/login", data=form)
    assert response.status_code == 200, response.text
    return response.json()["data"]


async def renewed(client, refresh_token) -> str:
    response = await client.post("/api/v1/auth/refresh", data={"refresh_token": refresh_token})
    assert response.status_code == 200, response.text
    return response.json()["data"]["access_token"]


async def assert_is_let_in(client, access_token):
    for path in (ME, "/api/v1/projects"):
        response = await client.get(path, headers=bearer(access_token))
        assert response.status_code == 200, response.text


async def assert_is_refused(client, access_token):
    headers = bearer(access_token)
    answers = [
        await client.get(ME, headers=headers),
        await client.get("/api/v1/projects", headers=headers),
        await client.post("/api/v1/auth/tokens", headers=headers, json={"name": "Stays"}),
    ]
    for response in answers:
        assert response.status_code == 401
        assert response.json() == error(401, "Could not validate credentials")


def token_without_issue_time(user) -> str:
    """An access token as they were before they had an issue time."""
    expires = datetime.now(timezone.utc) + timedelta(minutes=5)
    claims = {"sub": str(user["id"]), "exp": expires, "type": "access"}
    return jwt.encode(claims, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


async def test_a_new_password_ends_the_access_of_other_devices_at_once(client, user):
    here, elsewhere = await both_tokens(client, user), await both_tokens(client, user)
    await assert_is_let_in(client, elsewhere["access_token"])

    response = await change(client, user, current_password=OLD, refresh_token=here["refresh_token"])

    assert response.status_code == 200, response.text
    await assert_is_refused(client, elsewhere["access_token"])
    # The device that made the change goes on with a new token, which it gets for its refresh token
    await assert_is_refused(client, here["access_token"])
    await assert_is_let_in(client, await renewed(client, here["refresh_token"]))


async def test_a_sign_in_right_after_the_change_works(client, user):
    # Nothing waits here, so the change and what comes before and after it are within a second or two
    for old, new in ((OLD, NEW), (NEW, OLD), (OLD, NEW)):
        before = (await both_tokens(client, user, old))["access_token"]
        response = await client.patch(
            ME,
            data={"current_password": old, "new_password": new, "confirm_new_password": new},
            headers=bearer(before),
        )
        assert response.status_code == 200, response.text
        await assert_is_let_in(client, (await both_tokens(client, user, new))["access_token"])
        assert (await client.get(ME, headers=bearer(before))).status_code == 401


def test_tokens_of_the_same_second_are_told_apart():
    changed_at = datetime(2026, 12, 25, 12, 0, 0, 500_000, tzinfo=timezone.utc)
    second = int(changed_at.timestamp())
    assert is_from_before({"iat": second + 0.4}, changed_at)
    assert not is_from_before({"iat": second + 0.6}, changed_at)
    issued_at = decode_token(create_access_token({"sub": "x"}))["iat"]
    assert abs(issued_at - datetime.now(timezone.utc).timestamp()) < 5
    assert isinstance(issued_at, float)


async def test_a_token_from_a_clock_that_is_ahead_works(client, user):
    now = datetime.now(timezone.utc)
    claims = {"sub": str(user["id"]), "exp": now + timedelta(minutes=5), "type": "access"}
    claims["iat"] = now.timestamp() + 30
    token = jwt.encode(claims, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)
    await assert_is_let_in(client, token)


async def test_other_users_are_not_affected(client, user, db_engine):
    somebody = World(db_engine).user()
    assert (await change(client, user, current_password=OLD)).status_code == 200
    assert (await client.get(ME, headers=somebody["headers"])).status_code == 200


async def test_a_token_without_an_issue_time_works_until_the_password_changes(client, user):
    token = token_without_issue_time(user)
    await assert_is_let_in(client, token)
    assert (await change(client, user, current_password=OLD)).status_code == 200
    await assert_is_refused(client, token)


async def test_a_refused_password_or_a_new_name_ends_no_access(client, user):
    refused = await change(client, user, current_password="Wrong-secret-3!")
    assert refused.status_code == 400
    renamed = await client.patch(ME, data={"full_name": "New Name"}, headers=user["headers"])
    assert renamed.status_code == 200
    assert (await client.get(ME, headers=user["headers"])).status_code == 200


async def test_a_personal_access_token_outlives_the_password(client, user):
    created = await client.post(
        "/api/v1/auth/tokens", headers=user["headers"], json={"name": "Script"}
    )
    assert created.is_success, created.text
    assert (await change(client, user, current_password=OLD)).status_code == 200
    await assert_is_let_in(client, created.json()["data"]["token"])


async def test_a_renewal_during_the_change_gets_no_access(client, user, monkeypatch):
    device = await sign_in(client, user)
    response, renewal = await overtake(
        monkeypatch,
        change(client, user, current_password=OLD),
        client.post("/api/v1/auth/refresh", data={"refresh_token": device}),
    )
    assert response.status_code == 200, response.text
    assert renewal.status_code == 401


async def test_the_time_of_the_change_is_in_no_answer(client, user, db_engine):
    changed = await change(client, user, current_password=OLD)
    session = await client.post(
        "/api/v1/auth/login", data={"username": user["email"], "password": NEW}
    )
    me = await client.get(ME, headers=bearer(session.json()["data"]["access_token"]))
    admin = World(db_engine).user("admin")
    everybody = await client.get("/api/v1/admin/users", headers=admin["headers"])
    for response in (changed, session, me, everybody):
        assert response.status_code == 200, response.text
        assert "password_changed_at" not in response.text


async def test_checking_a_sign_in_reads_the_user_once(client, user):
    with recorded_statements() as statements:
        assert (await client.get("/api/v1/auth/tokens", headers=user["headers"])).is_success
    assert len([s for s in statements if "FROM users" in s]) == 1
