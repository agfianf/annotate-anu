"""Files that a browser keeps, so that it does not download them again."""

import os
from pathlib import Path

from fastapi import Request, Response
from fastapi.responses import FileResponse
from starlette.staticfiles import NotModifiedResponse

#: Kept for a day by the browser, and by nothing in between: the file needs a sign-in
FOR_A_DAY = "private, max-age=86400"
#: Kept too, but the browser asks each time, so that somebody who may not see the file any more does not get it from there either
ASK_EACH_TIME = "private, no-cache"


def kept_by_browser(
    request: Request,
    path: Path,
    media_type: str,
    headers: dict[str, str] | None = None,
    cache_control: str = FOR_A_DAY,
) -> Response:
    """The file, or just a 304 when the browser already has this version of it."""
    # Passing the stat makes Starlette send an ETag, but only its StaticFiles answers a request that already has that version
    response = FileResponse(
        path,
        media_type=media_type,
        headers={"Cache-Control": cache_control} | (headers or {}),
        stat_result=os.stat(path),
    )
    known = request.headers.get("if-none-match", "")
    if response.headers["etag"] in [tag.strip().removeprefix("W/") for tag in known.split(",")]:
        return NotModifiedResponse(response.headers)
    return response
