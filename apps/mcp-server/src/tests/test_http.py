"""The server over real HTTP: who gets in, on whose behalf it asks AnnotateANU, and which tools it offers."""

import asyncio
import os
import socket
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import partial
from typing import Annotated

import httpx
import httpx2
import pytest
import uvicorn
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from mcp.server.mcpserver import Context, Resolve
from mcp.types import ElicitResult

from annotateanu_mcp import server
from annotateanu_mcp.config import Settings
from annotateanu_mcp.toolkit import (
    Answer,
    ApiDep,
    ConfirmFlag,
    Toolset,
    ask_user,
    require,
)

from .conftest import text

first, second = Toolset("first"), Toolset("second")


@first.tool("Who", "read")
async def who(api: ApiDep) -> dict[str, str]:
    """Ask twice, so that another caller can come in between."""
    names = [(await api.get("/auth/me"))["username"] for _ in range(2)]
    return {"first": names[0], "second": names[1]}


def _agree(ctx: Context, confirm: bool):
    return ask_user(ctx, "Delete it?", confirm)


@first.tool("Remove", "destructive")
async def remove(
    api: ApiDep,
    answer: Annotated[Answer, Resolve(_agree)],
    confirm: ConfirmFlag = False,
) -> dict[str, str]:
    """Something the user is asked about."""
    require(answer)
    await api.delete("/thing")
    return {"by": (await api.get("/auth/me"))["username"]}


@first.tool("Write", "write")
async def write_something(api: ApiDep) -> None:
    """Changes something."""


@second.tool("Local", "write", transport="stdio")
async def only_local(api: ApiDep) -> None:
    """Touches this machine."""


@second.tool("Remote", "read", transport="http")
async def only_remote(api: ApiDep) -> None:
    """Makes no sense on this machine."""


@pytest.fixture(autouse=True)
def tools_of_the_test(monkeypatch):
    monkeypatch.setattr(server, "TOOLSETS", [first, second])
    for name in [name for name in os.environ if name.startswith("ANNOTATEANU_")]:
        monkeypatch.delenv(name)


@pytest.fixture
def core(fake):
    """Knows its callers by their token, as api-core does, and takes a moment to answer."""

    async def answer(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/auth/me"):
            await asyncio.sleep(0.02)
            token = request.headers["authorization"].removeprefix("Bearer ")
            if token == "ended":
                return httpx.Response(401, json={"message": "Could not validate credentials"})
            fake.requests.append(request)
            return httpx.Response(200, json={"data": {"username": token}})
        return fake(request)

    fake.on("DELETE", "/thing")
    fake.answer = answer
    return fake


@pytest.fixture
def app(core, monkeypatch, tmp_path):
    """The app as `annotateanu-mcp http` serves it, in front of the stand-in for AnnotateANU."""

    def make(**options):
        network = httpx.MockTransport(core.answer)
        monkeypatch.setattr(
            server, "create_server", partial(server.create_server, http_transport=network)
        )
        defaults = {
            "core_url": "http://core.example",
            "credentials_file": tmp_path / "credentials.json",
        }
        return server.create_http_app(Settings(**{**defaults, **options}))

    return make


@asynccontextmanager
async def serve(app) -> AsyncIterator[str]:
    with socket.socket() as free:
        free.bind(("127.0.0.1", 0))
        web = uvicorn.Server(uvicorn.Config(app, log_level="error", timeout_graceful_shutdown=1))
        free.listen()
        running = asyncio.create_task(web.serve(sockets=[free]))
        while not web.started and not running.done():
            await asyncio.sleep(0.01)
        try:
            yield f"http://127.0.0.1:{free.getsockname()[1]}"
        finally:
            web.should_exit = True
            await running


@asynccontextmanager
async def signed_in(url: str, token: str, **options) -> AsyncIterator[Client]:
    headers = {"Authorization": f"Bearer {token}"}
    async with (
        httpx2.AsyncClient(headers=headers, timeout=10) as http,
        Client(streamable_http_client(f"{url}/mcp", http_client=http), **options) as client,
    ):
        yield client


def raw(app) -> httpx.AsyncClient:
    """Straight to the app. Its lifespan does not run, so nothing that reaches MCP itself can be answered."""
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app), base_url="http://127.0.0.1:18714", timeout=5
    )


CALL = {
    "json": {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
    "headers": {"Accept": "application/json, text/event-stream"},
}


# Getting in


@pytest.mark.parametrize("header", [None, "", "Bearer", "Bearer  ", "Basic YTpi", "token"])
@pytest.mark.parametrize("method", ["GET", "POST", "DELETE"])
async def test_without_a_token_nothing_is_answered(app, core, method, header):
    headers = {} if header is None else {"Authorization": header}
    async with raw(app()) as http:
        # Not valid MCP and from an unknown host, which would be said if anything had looked at it
        answer = await http.request(
            method, "/mcp", content=b"{", headers={**headers, "Host": "evil.example"}
        )
        unknown = await http.request(method, "/anything", headers=headers)
    assert answer.status_code == unknown.status_code == 401
    assert answer.headers["www-authenticate"] == "Bearer"
    assert not core.requests


async def test_health_needs_no_token(app):
    async with raw(app()) as http:
        answer = await http.get("/health")
    assert answer.status_code == 200 and answer.json()["status"] == "healthy"


@pytest.mark.parametrize(
    ("options", "host", "status"),
    [
        ({}, "evil.example", 421),
        ({}, "127.0.0.1.evil.example:18714", 421),
        ({}, "localhost:9999", 200),
        ({"allowed_hosts": "mcp.example.com,10.0.0.5:*"}, "mcp.example.com", 200),
        ({"allowed_hosts": "mcp.example.com,10.0.0.5:*"}, "10.0.0.5:18714", 200),
        ({"allowed_hosts": "mcp.example.com"}, "evil.example", 421),
    ],
)
async def test_only_known_hosts_are_answered(app, options, host, status):
    headers = {**CALL["headers"], "Authorization": "Bearer ana", "Host": host}
    async with serve(app(**options)) as url, httpx.AsyncClient() as http:
        answer = await http.post(
            f"{url}/mcp",
            headers=headers,
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-11-25",
                    "capabilities": {},
                    "clientInfo": {"name": "test", "version": "1"},
                },
            },
        )
    assert answer.status_code == status


async def test_a_web_page_from_elsewhere_is_refused(app):
    headers = {**CALL["headers"], "Authorization": "Bearer ana", "Origin": "http://evil.example"}
    async with serve(app()) as url, httpx.AsyncClient() as http:
        answer = await http.post(f"{url}/mcp", headers=headers, json=CALL["json"])
    assert answer.status_code == 403


# On whose behalf


async def test_callers_are_never_mixed_up(app, core, mode):
    async with (
        serve(app()) as url,
        signed_in(url, "ana", mode=mode) as ana,
        signed_in(url, "ben", mode=mode) as ben,
    ):
        answers = await asyncio.gather(
            *(client.call_tool("who", {}) for _ in range(8) for client in (ana, ben))
        )
    names = [answer.structured_content for answer in answers]
    assert names == [{"first": who, "second": who} for _ in range(8) for who in ("ana", "ben")]
    seen = [request.headers["authorization"] for request in core.requests]
    # They really were under way at the same time
    assert seen != sorted(seen) and seen.count("Bearer ana") == seen.count("Bearer ben") == 16


async def test_a_session_belongs_to_whoever_opened_it(app, core):
    """Somebody who learns the id of a session could answer the questions that wait in it, or end it."""
    async with serve(app()) as url, httpx.AsyncClient(timeout=10) as http:

        async def post(token, message, **headers):
            return await http.post(
                f"{url}/mcp",
                json={"jsonrpc": "2.0", **message},
                headers={**CALL["headers"], "Authorization": f"Bearer {token}", **headers},
            )

        params = {
            "protocolVersion": "2025-11-25",
            "capabilities": {},
            "clientInfo": {"name": "test", "version": "1"},
        }
        opened = await post("ana", {"id": 1, "method": "initialize", "params": params})
        session = {
            "Mcp-Session-Id": opened.headers["mcp-session-id"],
            "Mcp-Protocol-Version": "2025-11-25",
        }
        await post("ana", {"method": "notifications/initialized"}, **session)
        call = {"id": 2, "method": "tools/call", "params": {"name": "who", "arguments": {}}}
        reply = {"id": 1, "result": {"action": "accept", "content": {"confirm": True}}}
        assert [(await post("ben", sent, **session)).status_code for sent in (call, reply)] == [
            404
        ] * 2
        headers = {"Authorization": "Bearer ben", **session}
        assert (await http.delete(f"{url}/mcp", headers=headers)).status_code == 404
        assert not core.requests
        answer = await post("ana", call, **session)
    assert answer.status_code == 200 and '"first":"ana"' in answer.text


async def test_the_account_in_the_settings_is_not_for_others(app, core, mode):
    core.on("POST", "/auth/(login|refresh)", {"access_token": "owner", "refresh_token": "owner"})
    settings = {"email": "owner@example.com", "password": "secret", "access_token": "owner"}
    async with serve(app(**settings)) as url, signed_in(url, "ended", mode=mode) as client:
        result = await client.call_tool("who", {})
    assert result.is_error and "401" in text(result)
    # Neither to sign in nor to try again after the refusal
    assert not core.requests


async def test_the_user_is_asked_over_http_too(app, core, mode):
    asked = []

    async def answer(context, params):
        asked.append(params.message)
        return ElicitResult(action="accept", content={"confirm": True})

    async with (
        serve(app()) as url,
        signed_in(url, "ana", mode=mode, elicitation_callback=answer) as client,
    ):
        result = await client.call_tool("remove", {"confirm": "yes"})
    assert asked == ["Delete it?"]
    assert result.structured_content == {"by": "ana"}
    assert [r.headers["authorization"] for r in core.sent("DELETE", "/thing")] == ["Bearer ana"]


# Which tools


@pytest.mark.parametrize(
    ("options", "offered"),
    [
        ({}, {"who", "remove", "write_something", "only_remote"}),
        ({"read_only": True}, {"who", "only_remote"}),
        ({"toolsets": "second"}, {"only_remote"}),
        ({"toolsets": "first", "read_only": True}, {"who"}),
    ],
)
async def test_http_offers_what_the_settings_allow(app, mode, options, offered):
    async with serve(app(**options)) as url, signed_in(url, "ana", mode=mode) as client:
        assert {tool.name for tool in (await client.list_tools()).tools} == offered
        # A tool that is not listed cannot be called either
        with pytest.raises(Exception, match="only_local"):
            result = await client.call_tool("only_local", {})
            raise RuntimeError(text(result))


async def test_stdio_offers_its_own_tools(connect):
    async with connect() as client:
        names = {tool.name for tool in (await client.list_tools()).tools}
    assert "only_local" in names and "only_remote" not in names


async def test_the_hints_say_what_a_tool_does(connect):
    async with connect() as client:
        hints = {tool.name: tool.annotations for tool in (await client.list_tools()).tools}
    assert hints["who"].read_only_hint and not hints["write_something"].read_only_hint
    assert hints["remove"].destructive_hint and hints["write_something"].destructive_hint is False


def test_an_unknown_toolset_is_named(app):
    with pytest.raises(ValueError, match="Unknown toolsets: third. Known: first, second"):
        app(toolsets="first,third")


@pytest.mark.parametrize("read_only", [True, False])
async def test_the_real_tools_keep_to_their_kind(monkeypatch, connect, read_only):
    """Every tool the server ships: none that changes something is left when it may only read."""
    from annotateanu_mcp import tools

    monkeypatch.setattr(server, "TOOLSETS", tools.TOOLSETS)
    specs = {spec.fn.__name__: spec for toolset in tools.TOOLSETS for spec in toolset.specs}
    async with connect(read_only=read_only) as client:
        listed = (await client.list_tools()).tools
    assert listed
    for tool in listed:
        assert tool.annotations.read_only_hint == (specs[tool.name].kind == "read"), tool.name
        assert tool.annotations.read_only_hint or not read_only, tool.name
