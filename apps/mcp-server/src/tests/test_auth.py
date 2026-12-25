import base64
import json
import os
import stat
import time

import anyio
import httpx
import pytest
from mcp.server.mcpserver.exceptions import ToolError

from annotateanu_mcp.auth import (
    BearerToken,
    SignedInUser,
    expires_at,
    load_refresh_token,
    save_credentials,
)
from annotateanu_mcp.client import Api, ApiError
from annotateanu_mcp.config import Settings

HERE = "http://here.example"


def jwt(name: str, lasts: float = 3600) -> str:
    claims = json.dumps({"sub": name, "exp": time.time() + lasts}).encode()
    return f"head.{base64.urlsafe_b64encode(claims).decode().rstrip('=')}.sign"


@pytest.fixture(autouse=True)
def no_settings_of_the_machine(monkeypatch):
    for name in [name for name in os.environ if name.startswith("ANNOTATEANU_")]:
        monkeypatch.delenv(name)


@pytest.fixture
def core(fake):
    """Signs in with a password and with the refresh token "good", and gives out numbered access tokens."""
    given = []

    def give(request):
        given.append(jwt(f"access-{len(given)}"))
        return given[-1]

    def refresh(request):
        if httpx.QueryParams(request.content.decode())["refresh_token"] != "good":
            return httpx.Response(401, json={"message": "Invalid refresh token"})
        return {"access_token": give(request)}

    def login(request):
        if httpx.QueryParams(request.content.decode())["password"] != "right":
            return httpx.Response(401, json={"message": "Incorrect email or password"})
        return {"access_token": give(request), "refresh_token": "good"}

    fake.on("POST", "/auth/refresh", refresh)
    fake.on("POST", "/auth/login", login)
    fake.on("GET", "/projects", [])
    fake.given = given
    return fake


@pytest.fixture
def user(core, tmp_path):
    def make(**settings):
        defaults = {"core_url": HERE, "credentials_file": tmp_path / "credentials.json"}
        http = httpx.AsyncClient(transport=httpx.MockTransport(core))
        return SignedInUser(http, Settings(**{**defaults, **settings}))

    return make


def api(user: SignedInUser) -> Api:
    return Api(user._http, user._settings, user)


WITH_PASSWORD = {"email": "ana@example.com", "password": "right"}


# What is kept on disk


def test_only_this_user_can_read_the_credentials(tmp_path):
    path = tmp_path / "new" / "credentials.json"
    save_credentials(path, HERE, "good")
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert stat.S_IMODE(path.parent.stat().st_mode) == 0o700
    # An old file that everybody can read does not pass its mode on
    path.chmod(0o644)
    save_credentials(path, HERE, "better")
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert load_refresh_token(path, HERE) == "better"
    assert [found.name for found in path.parent.iterdir()] == ["credentials.json"]


async def test_credentials_go_only_to_the_api_they_came_from(core, user, tmp_path):
    save_credentials(tmp_path / "credentials.json", "http://elsewhere.example", "good")
    with pytest.raises(ToolError, match="annotateanu-mcp login"):
        await user().token()
    assert not core.requests


@pytest.mark.parametrize("content", ["", "[]", "nonsense", '{"core_url": "http://here.example"}'])
def test_a_damaged_file_is_like_none(tmp_path, content):
    path = tmp_path / "credentials.json"
    path.write_text(content)
    assert load_refresh_token(path, HERE) is None


@pytest.mark.parametrize("token", ["", "a.b.c", "a.bnVsbA.c", "opaque", "a.W10.c"])
def test_a_token_that_cannot_be_read_counts_as_ended(token):
    assert expires_at(token) == 0


# Signing in


async def test_the_saved_sign_in_is_enough(core, user, tmp_path):
    save_credentials(tmp_path / "credentials.json", HERE, "good")
    signed_in = user()
    assert await signed_in.token() == core.given[0] == await signed_in.token()
    assert len(core.sent("POST", "/auth/refresh")) == 1


async def test_an_account_in_the_settings_wins_over_a_saved_sign_in(core, user, tmp_path):
    """The saved one can be of somebody else, and nobody would notice whose rights are used."""
    save_credentials(tmp_path / "credentials.json", HERE, "good")
    assert await user(**WITH_PASSWORD).token() == core.given[0]
    assert not core.sent("POST", "/auth/refresh")
    assert len(core.sent("POST", "/auth/login")) == 1


async def test_a_refused_refresh_token_without_a_password_asks_for_a_login(core, user, tmp_path):
    save_credentials(tmp_path / "credentials.json", HERE, "revoked")
    with pytest.raises(ToolError, match="annotateanu-mcp login"):
        await user().token()


async def test_an_ended_token_is_renewed_once_for_all_calls(core, user):
    signed_in = user(**WITH_PASSWORD)
    signed_in._access = jwt("old", lasts=5)
    tokens = []

    async def ask():
        tokens.append(await signed_in.token())

    async with anyio.create_task_group() as group:
        for _ in range(10):
            group.start_soon(ask)
    assert set(tokens) == {core.given[0]} and len(core.given) == 1


async def test_a_token_refused_by_many_calls_is_renewed_once(core, user):
    signed_in = user(**WITH_PASSWORD)
    first = await signed_in.token()

    def only_newer(request):
        good = request.headers["authorization"] != f"Bearer {first}"
        return [] if good else httpx.Response(401, json={"message": "Ended"})

    core.on("GET", "/projects", only_newer)
    async with anyio.create_task_group() as group:
        for _ in range(10):
            group.start_soon(api(signed_in).get, "/projects")
    assert len(core.given) == 2
    # The first renewal uses the refresh token, not the password again
    assert len(core.sent("POST", "/auth/login")) == 1


async def test_a_call_that_stays_refused_is_tried_twice(core, user):
    core.on("GET", "/projects", "Not you", status=401)
    with pytest.raises(ApiError, match="Not you") as error:
        await api(user(**WITH_PASSWORD)).get("/projects")
    assert error.value.status == 401
    assert len(core.sent("GET", "/projects")) == 2


async def test_a_token_that_cannot_be_renewed_is_not_tried_again(core, user):
    core.on("GET", "/projects", "Not you", status=401)
    signed_in = user(**WITH_PASSWORD)
    with pytest.raises(ApiError):
        await Api(signed_in._http, signed_in._settings, BearerToken("mine")).get("/projects")
    assert len(core.requests) == 1


async def test_another_refusal_does_not_sign_in_again(core, user):
    core.on("GET", "/projects", "Viewers may not", status=403)
    with pytest.raises(ApiError, match="Viewers may not"):
        await api(user(**WITH_PASSWORD)).get("/projects")
    assert len(core.sent("GET", "/projects")) == 1 and len(core.given) == 1


async def test_a_wrong_password_is_sent_once_for_one_call(core, user):
    with pytest.raises(ToolError, match="refused the email or password"):
        await api(user(email="ana@example.com", password="wrong")).get("/projects")
    assert len(core.sent("POST", "/auth/login")) == 1
    assert not core.sent("GET", "/projects")


async def test_a_wrong_password_is_not_sent_again_and_again(core, user):
    signed_in = user(email="ana@example.com", password="wrong")
    for _ in range(3):
        with pytest.raises(ToolError, match="refused the email or password"):
            await signed_in.token()
    assert len(core.sent("POST", "/auth/login")) == 1


async def test_an_outage_is_not_taken_for_a_wrong_password(core, user):
    signed_in = user(**WITH_PASSWORD)
    core.on("POST", "/auth/login", "Down", status=503)
    with pytest.raises(ToolError, match="503"):
        await signed_in.token()
    core._routes.pop(0)
    assert await signed_in.token() == core.given[0]


async def test_a_login_made_while_the_server_runs_is_used(core, user, tmp_path):
    signed_in = user()
    with pytest.raises(ToolError):
        await signed_in.token()
    save_credentials(tmp_path / "credentials.json", HERE, "good")
    assert await signed_in.token() == core.given[0]


async def test_an_access_token_that_ended_says_where_to_look(core, user):
    core.on("GET", "/projects", "Could not validate credentials", status=401)
    signed_in = user()
    with pytest.raises(ApiError, match="Profile page"):
        await Api(signed_in._http, signed_in._settings, BearerToken("anu_pat_x")).get("/projects")


async def test_a_read_only_token_is_not_taken_for_a_missing_role(core, user):
    core.on("POST", "/projects", "This access token can only read", status=403)
    signed_in = user()
    with pytest.raises(ApiError, match="Its owner made it so") as error:
        await Api(signed_in._http, signed_in._settings, BearerToken("anu_pat_x")).post("/projects")
    assert "role" not in str(error.value)


async def test_an_access_token_in_the_settings_is_used_as_it_is(connect, fake):
    async with connect(
        access_token="anu_pat_x", email="a@example.com", password="secret"
    ) as client:
        await client.call_tool("get_status", {})
    assert {one.headers["authorization"] for one in fake.sent("GET", "/auth/me")} == {
        "Bearer anu_pat_x"
    }
    assert not fake.sent("POST", "/auth/.*")
