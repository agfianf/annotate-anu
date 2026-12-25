"""Only people who are signed in to AnnotateANU may use the GPU."""

import hashlib
import time

import httpx2
from fastapi import status
from fastapi.responses import JSONResponse
from starlette.datastructures import Headers

from app.config import settings
from app.helpers.logger import logger

PROTECTED = "/api/v1/sam3/"
OPEN = "/api/v1/sam3/health"
#: Seconds an accepted token is not asked about again. A click should not wait for api-core each time, and somebody who is locked out may go on for this long.
REMEMBERED = 60
MOST_REMEMBERED = 1000
#: How a personal access token starts. api-core is asked about it every time: it can be withdrawn, and has to stop working then.
PERSONAL_TOKEN_PREFIX = "anu_pat_"


class RequireSignIn:
    """Refuse a request without a valid access token or personal access token of api-core, before its images are read.

    api-core itself is asked about the token, so that this service needs neither its signing key nor its database.
    """

    def __init__(self, app):
        self.app = app
        #: Until when a token is accepted, by its hash
        self.accepted: dict[str, float] = {}

    async def __call__(self, scope, receive, send):
        path = scope.get("path", "")
        if (
            scope["type"] != "http"
            or not settings.CORE_API_URL
            or not path.startswith(PROTECTED)
            or path.rstrip("/") == OPEN
        ):
            return await self.app(scope, receive, send)

        refusal = await self._refusal(Headers(scope=scope).get("authorization") or "")
        if refusal is None:
            return await self.app(scope, receive, send)
        code, reason = refusal
        headers = {"WWW-Authenticate": "Bearer"} if code == status.HTTP_401_UNAUTHORIZED else None
        await JSONResponse(status_code=code, content={"detail": reason}, headers=headers)(scope, receive, send)

    async def _refusal(self, authorization: str) -> tuple[int, str] | None:
        """Why the request is not let through: a status and a reason."""
        scheme, _, token = authorization.partition(" ")
        if scheme.lower() != "bearer" or not token.strip():
            return status.HTTP_401_UNAUTHORIZED, "Sign in to use SAM3"

        now = time.monotonic()
        key = hashlib.sha256(token.strip().encode()).hexdigest()
        if self.accepted.get(key, 0) > now:
            return None

        try:
            # Never through a proxy from the environment: api-core is on the same network, and the token is nobody else's business
            async with httpx2.AsyncClient(timeout=5, trust_env=False) as client:
                answer = await client.get(
                    f"{settings.CORE_API_URL.rstrip('/')}/api/v1/auth/me",
                    headers={"Authorization": f"Bearer {token.strip()}"},
                )
        except httpx2.HTTPError as error:
            logger.error(f"Could not ask api-core about a sign-in: {error!r}")
            return status.HTTP_503_SERVICE_UNAVAILABLE, "The sign-in could not be checked. Try again in a moment."

        if answer.status_code in (status.HTTP_401_UNAUTHORIZED, status.HTTP_403_FORBIDDEN):
            self.accepted.pop(key, None)
            return status.HTTP_401_UNAUTHORIZED, "Sign in to use SAM3"
        if answer.status_code != status.HTTP_200_OK:
            logger.error(f"api-core answered {answer.status_code} about a sign-in")
            return status.HTTP_503_SERVICE_UNAVAILABLE, "The sign-in could not be checked. Try again in a moment."

        if token.strip().startswith(PERSONAL_TOKEN_PREFIX):
            return None
        if len(self.accepted) >= MOST_REMEMBERED:
            self.accepted = {k: until for k, until in self.accepted.items() if until > now}
        if len(self.accepted) < MOST_REMEMBERED:
            self.accepted[key] = now + REMEMBERED
        return None
