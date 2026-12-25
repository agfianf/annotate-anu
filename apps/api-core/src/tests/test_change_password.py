"""Changing one's own password through `PATCH /api/v1/auth/me`."""

import uuid

import pytest

from app.core.security import hash_password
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
