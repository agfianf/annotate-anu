"""Saving files of AnnotateANU on the machine of the user. Only over stdio, where the server runs on that machine."""

import os
import tempfile
from pathlib import Path

from anyio import to_thread
from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError

from .client import Api

CHUNK = 1024 * 1024


def download_folder(api: Api, link: str) -> Path:
    """Where the user wants downloads. `link` is where they can get the file without one."""
    if api.settings.download_dir is None:
        raise ToolError(
            f"No download folder is set. The user can name one in the settings of this MCP server, with the environment variable ANNOTATEANU_DOWNLOAD_DIR, and restart it. Until then they can download it at {link}"
        )
    return api.settings.download_dir.expanduser().absolute()


def _keep(part: Path, folder: Path, stem: str) -> Path:
    """Give a finished download its name, or the next free one. Opening with `x` claims a name, so that nothing that is there is ever replaced."""
    number = 1
    while True:
        target = folder / (f"{stem}.zip" if number == 1 else f"{stem}-{number}.zip")
        try:
            target.open("x").close()
        except FileExistsError:
            number += 1
            continue
        os.replace(part, target)
        return target


async def save_zip(
    api: Api, ctx: Context, path: str, size: int | None, folder: Path, stem: str
) -> tuple[Path, int]:
    """Download the archive at `path` of the API as `stem`.zip. Gives where it is and its size in bytes. `size` is what has to arrive."""
    part = None
    try:
        folder.mkdir(parents=True, exist_ok=True)
        handle, partial = tempfile.mkstemp(".part", ".annotateanu-", folder)
        part = Path(partial)
        written = reported = 0
        with os.fdopen(handle, "wb") as file:
            async with api.stream(path) as response:
                async for chunk in response.aiter_bytes(CHUNK):
                    await to_thread.run_sync(file.write, chunk)
                    written += len(chunk)
                    if size and written - reported >= size / 20:
                        reported = written
                        await ctx.report_progress(written, size, "Downloading")
        if size is not None and written != size:
            raise ToolError(
                f"Only {written} of {size} bytes arrived, so nothing was saved. Try again"
            )
        return _keep(part, folder, stem), written
    except OSError as error:
        raise ToolError(f"Cannot save in {folder}: {error.strerror or error}") from error
    finally:
        if part is not None:
            part.unlink(missing_ok=True)
