"""A limit on how much a request may send, checked before any of it is kept."""

from fastapi import HTTPException, status
from fastapi.responses import JSONResponse
from starlette.datastructures import Headers

from app.config import settings

MEGABYTE = 1024 * 1024


class LimitBody:
    """Refuse a request that sends more than its images may take up.

    This service has no sign-in, and FastAPI stores a whole form, files included, before the route can look at the size of an image.

    FastAPI's own `max_body_size` answers from outside the CORS layer, where a browser cannot read why it was refused.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        images = settings.MAX_BATCH_SIZE if scope["path"].rstrip("/").endswith("/inference/batch") else 1
        # One megabyte on top for the other fields
        limit = (images * settings.MAX_IMAGE_SIZE_MB + 1) * MEGABYTE
        if int(Headers(scope=scope).get("content-length") or 0) > limit:
            refusal = _too_large()
            answer = JSONResponse(status_code=refusal.status_code, content={"detail": refusal.detail})
            return await answer(scope, receive, send)

        received = 0

        async def counted_receive():
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > limit:
                raise _too_large()
            return message

        await self.app(scope, counted_receive, send)


def _too_large() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
        detail=f"The image is too large. The limit is {settings.MAX_IMAGE_SIZE_MB} MB for each image.",
    )
