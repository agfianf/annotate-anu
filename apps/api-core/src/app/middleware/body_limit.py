"""A limit on how much a request may send, checked before any of it is kept."""

from fastapi import HTTPException, status
from fastapi.responses import JSONResponse
from starlette.datastructures import Headers

from app.config import settings
from app.core.security import is_personal_token
from app.services.access_token import AccessTokenService
from app.services.auth import AuthService

# Enough for every request that needs no sign-in, and what the form parser still keeps in memory
SIGNED_OUT_LIMIT = 1024 * 1024


class LimitBody:
    """Refuse a request that sends too much, and accept large ones only with a valid access token or personal access token.

    FastAPI stores a whole form, files included, before it runs a route's dependencies. Without this, somebody without an account could fill the disk with uploads that are refused afterwards. The token is checked here as it is for a route, so one that a new password ended does not count; whether the account may use the route is still up to the route.

    FastAPI's own `max_body_size` answers from outside the CORS layer, where a browser cannot read why it was refused.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        headers = Headers(scope=scope)
        # Missing when the client sends its body in chunks of unknown number
        length = int(headers.get("content-length") or 0)
        if length <= SIGNED_OUT_LIMIT and "transfer-encoding" not in headers:
            return await self.app(scope, receive, send)

        signed_in = await _has_access_token(headers, scope)
        limit = settings.MAX_REQUEST_SIZE_MB * 1024 * 1024 if signed_in else SIGNED_OUT_LIMIT
        if length > limit:
            refusal = _too_large() if signed_in else _sign_in_first()
            answer = JSONResponse(
                status_code=refusal.status_code,
                headers=refusal.headers,
                content={
                    "data": None,
                    "message": refusal.detail,
                    "success": False,
                    "status_code": refusal.status_code,
                    "meta": None,
                },
            )
            return await answer(scope, receive, send)

        received = 0

        async def counted_receive():
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > limit:
                raise _too_large() if signed_in else _sign_in_first()
            return message

        await self.app(scope, counted_receive, send)


async def _has_access_token(headers: Headers, scope) -> bool:
    scheme, _, token = headers.get("authorization", "").partition(" ")
    token = token.strip()
    if scheme.lower() != "bearer":
        return False
    async with scope["state"]["engine"].connect() as connection:
        if is_personal_token(token):
            found = await AccessTokenService.authenticate(connection, token)
            user = found and found[0]
        else:
            user = await AuthService.authenticate(connection, token)
    return bool(user) and user.is_active


def _too_large() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
        detail=f"This is too large to send at once. The limit is {settings.MAX_REQUEST_SIZE_MB} MB.",
    )


def _sign_in_first() -> HTTPException:
    # The web app renews an expired token on a 401 and sends the request again
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Sign in to send this much data",
        headers={"WWW-Authenticate": "Bearer"},
    )
