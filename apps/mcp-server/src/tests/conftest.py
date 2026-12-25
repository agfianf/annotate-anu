"""A stand-in for AnnotateANU, and the server talking to it over the client of the SDK."""

import io
import json
import re
from collections.abc import Callable
from contextlib import asynccontextmanager
from typing import Any

import httpx
import pytest
from mcp import Client
from mcp.types import CallToolResult, TextContent
from PIL import Image

from annotateanu_mcp.config import Settings
from annotateanu_mcp.server import create_server


def png(width: int = 400, height: int = 300, color: str = "#88AACC") -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), color).save(buffer, "PNG")
    return buffer.getvalue()


class FakeApi:
    """Answers registered routes and remembers what was asked. Anything else is a 404, as api-core answers it."""

    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []
        self._routes: list[tuple[str, re.Pattern[str], Any]] = []

    def on(self, method: str, path: str, answer: Any = None, status: int = 200) -> None:
        """Answer `path`, a regular expression after `/api/v1`, with data, bytes, or what a function of the request returns. The newest route wins."""
        self._routes.insert(0, (method, re.compile(path), (answer, status)))

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path.removeprefix("/api/v1")
        for method, pattern, (answer, status) in self._routes:
            if method == request.method and pattern.fullmatch(path):
                found = answer(request) if callable(answer) else answer
                if isinstance(found, httpx.Response):
                    return found
                if isinstance(found, bytes):
                    return httpx.Response(status, content=found)
                message = found if status >= 400 else "OK"
                return httpx.Response(
                    status, json={"data": found if status < 400 else None, "message": message}
                )
        return httpx.Response(404, json={"data": None, "message": "Not found"})

    def sent(self, method: str, path: str) -> list[httpx.Request]:
        pattern = re.compile(path)
        return [
            request
            for request in self.requests
            if request.method == method
            and pattern.fullmatch(request.url.path.removeprefix("/api/v1"))
        ]


def body(request: httpx.Request) -> Any:
    return json.loads(request.content)


def text(result: CallToolResult) -> str:
    return "\n".join(block.text for block in result.content if isinstance(block, TextContent))


async def agreed(client: Client, tool: str, arguments: dict[str, Any]) -> CallToolResult:
    """Call a tool from a client that cannot ask, with the code of the question that the user has said yes to."""
    refused = await client.call_tool(tool, arguments)
    code = re.search(r'confirm="(\w+)"', text(refused))
    assert refused.is_error and code, text(refused)
    return await client.call_tool(tool, {**arguments, "confirm": code[1]})


@pytest.fixture
def fake() -> FakeApi:
    api = FakeApi()
    api.on("GET", "/auth/me", {"username": "ana", "role": "member"})
    return api


Connect = Callable[..., Any]


@pytest.fixture(params=["auto", "legacy"])
def mode(request: pytest.FixtureRequest) -> str:
    """Both revisions of the protocol: 2026-07-28, and the older one that many clients still speak."""
    return request.param


@pytest.fixture
def connect(fake: FakeApi, tmp_path) -> Connect:
    """`async with connect() as client`. Keywords starting with `client_` go to the client, the others are settings."""

    @asynccontextmanager
    async def open_client(**options: Any):
        for_client = {
            name.removeprefix("client_"): options.pop(name)
            for name in list(options)
            if name.startswith("client_")
        }
        defaults = {"access_token": "token", "credentials_file": tmp_path / "credentials.json"}
        settings = Settings(**{**defaults, **options})
        server = create_server(settings, http_transport=httpx.MockTransport(fake))
        async with Client(server, **for_client) as client:
            yield client

    return open_client
