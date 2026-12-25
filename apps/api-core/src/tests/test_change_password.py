"""Changing one's own password through `PATCH /api/v1/auth/me`."""

import asyncio
import threading
import uuid

import pytest

from app.core.security import hash_password, verify_password
from tests.router_support import World, error, http_client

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
