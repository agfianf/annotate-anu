"""Personal access tokens: a program acts as its user until the token expires, is withdrawn or the user is locked out."""

import re
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import delete, update

from app.core.security import (
    create_access_token,
    create_personal_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.models.access_token import personal_access_tokens as tokens
from app.models.user import users
from tests.router_support import World, error, http_client, parse_time, recorded_statements
from tests.test_open_routes import OPEN, _routes

URL = "/api/v1/auth/tokens"
ME = "/api/v1/auth/me"
REFUSED = error(401, "Could not validate credentials")
NEEDS_THE_PERSON = error(403, "An access token cannot do this. Sign in with your password")
READS_ONLY = error(403, "This access token can only read")

#: POST routes that change nothing, each looked at by hand before it was marked with `only_reads`
READING_POSTS = {
    "/api/v1/projects/{project_id}/exports/preview",
    "/api/v1/projects/{project_id}/images/bulk-tag/preview",
    "/api/v1/projects/{project_id}/tasks/preview",
    "/api/v1/projects/{project_id}/versions/preview",
    "/api/v1/projects/{project_id}/versions/preview/changes",
    "/api/v1/projects/{project_id}/auto-label/selection",
    "/api/v1/projects/{project_id}/sets/resolve",
    "/api/v1/projects/{project_id}/annotations/batch",
    "/api/v1/projects/{project_id}/polygons/simplify/preview",
    "/api/v1/share/batch-info",
    "/api/v1/share/resolve-selection",
}


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture
def world(db_engine):
    return World(db_engine)


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


async def make_token(client, user, **options) -> dict:
    response = await client.post(URL, headers=user["headers"], json={"name": "Agent"} | options)
    assert response.status_code == 201, response.text
    return response.json()["data"]


async def test_a_token_is_shown_once_and_only_its_hash_is_kept(client, world):
    user = world.user()
    created = await make_token(client, user, name="  Claude  ", expires_in_days=30)
    token = created.pop("token")
    assert token.startswith("anu_pat_") and len(token) > 50
    assert created["name"] == "Claude"
    assert (created["last_used_at"], created["revoked_at"], created["is_read_only"]) == (
        None,
        None,
        False,
    )
    left = parse_time(created["expires_at"]) - datetime.now(timezone.utc)
    assert timedelta(days=29, hours=23) < left <= timedelta(days=30)

    listed = await client.get(URL, headers=user["headers"])
    assert listed.json()["data"] == [created]
    row = world.row(tokens, uuid.UUID(created["id"]))
    assert row["token_hash"] == hash_token(token)
    assert token not in str(row) and row["token_hash"] not in listed.text


@pytest.mark.parametrize(
    "wrong",
    [
        {"name": "  "},
        {"name": "x" * 101},
        {"name": "a\x00b"},
        {"expires_in_days": 0},
        {"expires_in_days": 366},
    ],
)
async def test_a_token_needs_a_name_and_an_end(client, world, wrong):
    response = await client.post(
        URL, headers=world.user()["headers"], json={"name": "Agent"} | wrong
    )
    assert response.status_code == 422


async def test_a_token_has_the_rights_of_its_owner(client, world):
    team = world.team()
    path = f"/api/v1/projects/{team['project']['id']}"
    for person in ("owner", "maintainer", "viewer", "outsider", "admin"):
        user = team[person]
        headers = bearer((await make_token(client, user))["token"])
        assert (await client.get(ME, headers=headers)).json()["data"]["id"] == str(user["id"])
        for method, url, body in (
            ("GET", path, None),
            ("PATCH", path, {"description": person}),
            ("GET", "/api/v1/admin/users", None),
        ):
            signed_in = await client.request(method, url, headers=user["headers"], json=body)
            with_token = await client.request(method, url, headers=headers, json=body)
            assert with_token.status_code == signed_in.status_code, (person, method, url)


@pytest.mark.parametrize("why", ["expired", "withdrawn", "unknown", "deleted owner"])
async def test_a_token_that_no_longer_counts_is_refused(client, world, why):
    user = world.user()
    created = await make_token(client, user)
    headers = bearer(created["token"])
    assert (await client.get(ME, headers=headers)).status_code == 200
    if why == "expired":
        world.execute(
            update(tokens)
            .where(tokens.c.id == uuid.UUID(created["id"]))
            .values(expires_at=datetime.now(timezone.utc) - timedelta(seconds=1))
        )
    elif why == "withdrawn":
        answer = await client.delete(f"{URL}/{created['id']}", headers=user["headers"])
        assert answer.json()["data"]["revoked_at"]
    elif why == "unknown":
        headers = bearer(create_personal_token())
    else:
        world.execute(delete(users).where(users.c.id == user["id"]))
        assert world.count(tokens, tokens.c.user_id == user["id"]) == 0
    response = await client.get(ME, headers=headers)
    assert response.json() == REFUSED


async def test_a_token_stops_while_its_owner_is_deactivated(client, world):
    user, admin = world.user(), world.user("admin")
    headers = bearer((await make_token(client, user))["token"])
    active = f"/api/v1/admin/users/{user['id']}/active"
    for is_active, expected in ((False, 403), (True, 200)):
        await client.patch(active, headers=admin["headers"], json={"is_active": is_active})
        assert (await client.get(ME, headers=headers)).status_code == expected
        assert (await client.get("/api/v1/projects", headers=headers)).status_code == expected


async def test_withdrawing_again_keeps_the_time_and_the_token_stays_listed(client, world):
    user = world.user()
    created = await make_token(client, user)
    url = f"{URL}/{created['id']}"
    first = (await client.delete(url, headers=user["headers"])).json()["data"]
    again = (await client.delete(url, headers=user["headers"])).json()["data"]
    assert first == again
    assert (await client.get(URL, headers=user["headers"])).json()["data"] == [first]


async def test_nobody_sees_or_withdraws_the_token_of_somebody_else(client, world):
    owner, admin = world.user(), world.user("admin")
    created = await make_token(client, owner)
    assert (await client.get(URL, headers=admin["headers"])).json()["data"] == []
    response = await client.delete(f"{URL}/{created['id']}", headers=admin["headers"])
    assert response.json() == error(404, "Token not found")
    assert (await client.get(ME, headers=bearer(created["token"]))).status_code == 200


async def test_a_token_manages_no_tokens(client, world):
    user = world.user()
    created = await make_token(client, user)
    headers = bearer(created["token"])
    answers = [
        await client.post(URL, headers=headers, json={"name": "Second"}),
        await client.get(URL, headers=headers),
        await client.delete(f"{URL}/{created['id']}", headers=headers),
    ]
    assert [answer.json() for answer in answers] == [NEEDS_THE_PERSON] * 3
    rows = world.rows(tokens, tokens.c.user_id == user["id"])
    assert [row["revoked_at"] for row in rows] == [None]


async def test_a_token_of_an_admin_lets_nobody_in(client, world):
    admin, waiting = world.user("admin"), world.user(is_active=False)
    headers = bearer((await make_token(client, admin))["token"])
    url = f"/api/v1/admin/users/{waiting['id']}"
    changes = {"active": {"is_active": True}, "role": {"role": "admin"}}
    for part, body in changes.items():
        response = await client.patch(f"{url}/{part}", headers=headers, json=body)
        assert response.json() == NEEDS_THE_PERSON
    row = world.row(users, waiting["id"])
    assert (row["is_active"], row["role"]) == (False, "annotator")
    # The rest of the admin's rights stay, and so do both with a sign-in
    assert (await client.get(f"{url}/activity", headers=headers)).status_code == 200
    for part, body in changes.items():
        response = await client.patch(f"{url}/{part}", headers=admin["headers"], json=body)
        assert response.status_code == 200


async def test_a_token_changes_the_name_but_not_the_password(client, world):
    user = world.user(hashed_password=hash_password("Old-pass-1"))
    headers = bearer((await make_token(client, user))["token"])
    change = {
        "current_password": "Old-pass-1",
        "new_password": "New-pass-2",
        "confirm_new_password": "New-pass-2",
        "full_name": "Changed",
    }
    assert (await client.patch(ME, headers=headers, data=change)).json() == NEEDS_THE_PERSON
    row = world.row(users, user["id"])
    assert verify_password("Old-pass-1", row["hashed_password"])
    assert row["full_name"] == user["full_name"]
    named = await client.patch(ME, headers=headers, data={"full_name": "Changed"})
    assert named.json()["data"]["full_name"] == "Changed"


async def test_a_token_is_no_refresh_token(client, world):
    token = (await make_token(client, world.user()))["token"]
    response = await client.post("/api/v1/auth/refresh", data={"refresh_token": token})
    assert response.status_code == 401


async def test_the_last_use_is_noted_once_a_minute_even_on_a_route_that_only_reads(client, world):
    created = await make_token(client, world.user())
    headers, token_id = bearer(created["token"]), uuid.UUID(created["id"])

    async def uses() -> int:
        with recorded_statements() as statements:
            assert (await client.get(ME, headers=headers)).status_code == 200
        return sum(s.startswith("UPDATE personal_access_tokens") for s in statements)

    assert await uses() == 1
    noted = world.row(tokens, token_id)["last_used_at"]
    assert datetime.now(timezone.utc) - noted < timedelta(minutes=1)
    assert await uses() == 0

    earlier = noted - timedelta(minutes=2)
    world.execute(update(tokens).where(tokens.c.id == token_id).values(last_used_at=earlier))
    assert await uses() == 1
    assert world.row(tokens, token_id)["last_used_at"] >= noted


async def test_a_sign_in_does_not_look_for_tokens(client, world):
    user = world.user()
    with recorded_statements() as statements:
        headers = bearer(create_access_token({"sub": str(user["id"])}))
        assert (await client.get(ME, headers=headers)).status_code == 200
    assert not [s for s in statements if "personal_access_tokens" in s]


async def test_a_read_only_token_is_refused_by_every_route_that_can_change_something(client, world):
    # An admin, so that no other rule refuses first
    token = (await make_token(client, world.user("admin"), is_read_only=True))["token"]
    not_refused = set()
    for method, path, _ in _routes():
        if (method, path) in OPEN or method in ("GET", "HEAD"):
            continue
        url = re.sub(r"\{[^}]+\}", "1", path)
        response = await client.request(method, url, headers=bearer(token))
        if response.json() != READS_ONLY:
            not_refused.add((method, path))
    assert not_refused == {("POST", path) for path in READING_POSTS}


async def test_a_read_only_token_reads(client, world):
    owner = world.user()
    project = world.project(owner)
    headers = bearer((await make_token(client, owner, is_read_only=True))["token"])
    # The first is what SAM3 asks, so a read-only token works there, where nothing is stored
    for path in (ME, "/api/v1/projects", f"/api/v1/projects/{project['id']}"):
        assert (await client.get(path, headers=headers)).status_code == 200
    preview = await client.post(
        "/api/v1/share/resolve-selection", headers=headers, json={"paths": [], "recursive": True}
    )
    assert preview.status_code == 200
