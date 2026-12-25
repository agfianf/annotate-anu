"""Requests to api-core and SAM3, with their answers unwrapped and their refusals in words an agent can act on."""

from collections.abc import AsyncIterator, Mapping, Sequence
from contextlib import asynccontextmanager
from typing import Any
from uuid import UUID

import httpx
from mcp.server.mcpserver.exceptions import ToolError

from .auth import TokenSource
from .config import Settings

HINTS = {
    401: "The sign-in is missing or has ended. An access token ends on its date, or when its owner withdraws it on the Profile page",
    403: "This account may not do that. get_project shows its role in a project",
    404: "It does not exist, or this account may not see it",
    413: "The request is too large. Send less at once",
    429: "Too many requests. Wait a little before trying again",
}


#: api-core says this about a token that its owner made read-only, whatever their role is.
READ_ONLY_TOKEN = "This access token can only read"


class ApiError(ToolError):
    """A refusal of AnnotateANU. The agent reads its message."""

    def __init__(self, status: int, message: str) -> None:
        self.status = status
        hint = HINTS.get(status)
        if message == READ_ONLY_TOKEN:
            hint = "Its owner made it so. Tell the user that this needs a token that may also change things"
        super().__init__(
            f"{message} (status {status}). {hint}" if hint else f"{message} (status {status})"
        )


def _refusal(response: httpx.Response) -> ApiError:
    try:
        body = response.json()
    except ValueError:
        body = None
    message = body.get("message") or body.get("detail") if isinstance(body, dict) else None
    return ApiError(response.status_code, str(message or response.reason_phrase or "Refused"))


def _query(params: Mapping[str, Any] | None) -> list[tuple[str, str]]:
    """Leave out what is None, repeat what is a list, and write booleans as the API reads them."""
    pairs = []
    for name, value in (params or {}).items():
        many = value if isinstance(value, (list, tuple, set, frozenset)) else [value]
        pairs += [
            (name, str(one).lower() if isinstance(one, bool) else str(one))
            for one in many
            if one is not None
        ]
    return pairs


class Api:
    """AnnotateANU as one signed-in person sees it."""

    def __init__(self, http: httpx.AsyncClient, settings: Settings, tokens: TokenSource) -> None:
        self._http = http
        self._tokens = tokens
        self.settings = settings

    async def _send(self, url: str, method: str, timeout: float, **request: Any) -> httpx.Response:
        token = await self._tokens.token()
        for attempt in range(2):
            try:
                response = await self._http.request(
                    method,
                    url,
                    headers={"Authorization": f"Bearer {token}"},
                    timeout=timeout,
                    **request,
                )
            except httpx.TimeoutException as error:
                raise ToolError(
                    f"No answer within {timeout:g} seconds. A change may still have been made: look before trying again"
                ) from error
            except httpx.HTTPError as error:
                raise ToolError(f"{httpx.URL(url).host} does not answer") from error
            if response.status_code == 401 and attempt == 0:
                if (other := await self._tokens.renewed(token)) and other != token:
                    token = other
                    continue
            break
        if response.is_error:
            raise _refusal(response)
        return response

    async def call(
        self,
        method: str,
        path: str,
        *,
        params: Mapping[str, Any] | None = None,
        json: Any = None,
        data: Mapping[str, Any] | None = None,
        files: Any = None,
        timeout: float | None = None,
    ) -> Any:
        """Ask api-core and give the `data` of its answer. `path` starts after `/api/v1`."""
        response = await self._send(
            f"{self.settings.core_url}/api/v1{path}",
            method,
            timeout or self.settings.request_timeout,
            params=_query(params),
            json=json,
            data=data,
            files=files,
        )
        return response.json().get("data") if response.content else None

    async def get(self, path: str, /, **params: Any) -> Any:
        return await self.call("GET", path, params=params)

    async def post(self, path: str, /, json: Any = None, **params: Any) -> Any:
        return await self.call("POST", path, json=json, params=params)

    async def patch(self, path: str, json: Any) -> Any:
        return await self.call("PATCH", path, json=json)

    async def delete(self, path: str, /, json: Any = None, **params: Any) -> Any:
        return await self.call("DELETE", path, json=json, params=params)

    async def fetch(self, path: str, /, **params: Any) -> bytes:
        """A file, such as a picture, from api-core."""
        response = await self._send(
            f"{self.settings.core_url}/api/v1{path}",
            "GET",
            self.settings.request_timeout,
            params=_query(params),
        )
        return response.content

    @asynccontextmanager
    async def stream(self, path: str) -> AsyncIterator[httpx.Response]:
        """A large file from api-core, piece by piece."""
        headers = {"Authorization": f"Bearer {await self._tokens.token()}"}
        url = f"{self.settings.core_url}/api/v1{path}"
        try:
            async with self._http.stream("GET", url, headers=headers) as response:
                if response.is_error:
                    await response.aread()
                    raise _refusal(response)
                yield response
        except httpx.HTTPError as error:
            raise ToolError("The download broke off") from error

    async def sam3(self, kind: str, image: bytes, fields: Mapping[str, Any]) -> dict:
        """Prompt SAM3 with `text`, `bbox` or `point`. Its answer is in pixels of the picture that was sent."""
        response = await self._send(
            f"{self.settings.sam3_url}/api/v1/sam3/inference/{kind}",
            "POST",
            self.settings.inference_timeout,
            data={name: str(value) for name, value in fields.items() if value is not None},
            files={"image": ("image", image)},
        )
        return response.json()["data"]

    async def health(self, url: str) -> dict[str, Any]:
        """What a service says about itself, without a token. Empty when it does not answer."""
        try:
            answer = (await self._http.get(url, timeout=10)).raise_for_status().json()
        except (httpx.HTTPError, ValueError):
            return {}
        return answer if isinstance(answer, dict) else {}

    def web_link(self, path: str) -> str:
        """An address in the web app, for a person."""
        return f"{self.settings.web_url}{path}"


def ids(values: Sequence[UUID | str]) -> list[str]:
    return [str(value) for value in values]
