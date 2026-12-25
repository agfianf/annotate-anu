"""Who the requests to AnnotateANU are made for.

Over stdio one person runs the server and signs in once. Over HTTP every request brings the token of whoever sent it, and api-core decides what that person may do. The two never mix: a server that answers several people has no account of its own to fall back on.
"""

import base64
import binascii
import json
import os
import time
from pathlib import Path
from typing import Protocol

import anyio
import httpx
from mcp.server.mcpserver.exceptions import ToolError

from .config import Settings

SIGN_IN_HELP = (
    "Not signed in to AnnotateANU. Ask the user to run `annotateanu-mcp login` in a terminal, "
    "or to create an access token on their Profile page and set it as ANNOTATEANU_ACCESS_TOKEN for this server"
)
REFUSED = "AnnotateANU refused the email or password in this server's settings. Ask the user to correct them and restart this server"
#: Seconds before its end at which a token is no longer used.
MARGIN = 30


class TokenSource(Protocol):
    async def token(self) -> str: ...

    async def renewed(self, refused: str) -> str | None:
        """Another token after `refused` was answered with 401, or None when there is no other."""
        ...


class BearerToken:
    """The token that came with a request, or one given once in the settings."""

    def __init__(self, token: str) -> None:
        self._token = token

    async def token(self) -> str:
        return self._token

    async def renewed(self, refused: str) -> str | None:
        return None


def expires_at(token: str) -> float:
    """When a JWT ends. Its signature is checked by api-core, this only avoids sending one that is over."""
    try:
        payload = token.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        return float(claims["exp"])
    except (IndexError, KeyError, TypeError, ValueError, binascii.Error):
        return 0


def save_credentials(path: Path, core_url: str, refresh_token: str) -> None:
    """Keep a refresh token, readable by this user only."""
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    temporary = path.with_name(f".{path.name}.{os.getpid()}")
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w") as file:
        json.dump({"core_url": core_url, "refresh_token": refresh_token}, file)
    temporary.replace(path)


def load_refresh_token(path: Path, core_url: str) -> str | None:
    """The saved refresh token, if it was given out by this api-core."""
    try:
        saved = json.loads(path.read_text())
    except (OSError, ValueError):
        return None
    if not isinstance(saved, dict) or saved.get("core_url") != core_url:
        return None
    return saved.get("refresh_token")


class SignedInUser:
    """Signs in with what the settings hold, and again when the token runs out."""

    def __init__(self, http: httpx.AsyncClient, settings: Settings) -> None:
        self._http = http
        self._settings = settings
        self._access: str | None = None
        self._refresh: str | None = None
        self._password_refused = False
        self._lock = anyio.Lock()

    async def token(self) -> str:
        async with self._lock:
            if self._access is None or expires_at(self._access) - MARGIN < time.time():
                self._access = await self._sign_in()
            return self._access

    async def renewed(self, refused: str) -> str | None:
        async with self._lock:
            # Another call may have renewed it while this one waited
            if self._access == refused:
                self._access = await self._sign_in()
            return self._access

    async def _sign_in(self) -> str:
        settings = self._settings
        saved = self._refresh
        if not saved and not (settings.email and settings.password):
            # Whoever names an account in the settings means that one, not the one that signed in here before
            saved = load_refresh_token(settings.credentials_file, settings.core_url)
        if saved and (answer := await self._post("refresh", {"refresh_token": saved})):
            self._refresh = saved
            return answer["access_token"]
        self._refresh = None
        if settings.email and settings.password:
            # Asking again with every tool call would look like somebody guessing passwords
            if self._password_refused:
                raise ToolError(REFUSED)
            form = {"username": settings.email, "password": settings.password.get_secret_value()}
            if answer := await self._post("login", form):
                self._refresh = answer["refresh_token"]
                return answer["access_token"]
            self._password_refused = True
            raise ToolError(REFUSED)
        raise ToolError(SIGN_IN_HELP)

    async def _post(self, action: str, form: dict[str, str]) -> dict | None:
        url = f"{self._settings.core_url}/api/v1/auth/{action}"
        try:
            response = await self._http.post(url, data=form)
        except httpx.HTTPError as error:
            raise ToolError(f"AnnotateANU does not answer at {self._settings.core_url}") from error
        if response.status_code in (400, 401, 403, 422):
            return None
        if response.is_error:
            raise ToolError(f"Signing in to AnnotateANU failed with status {response.status_code}")
        return response.json()["data"]
