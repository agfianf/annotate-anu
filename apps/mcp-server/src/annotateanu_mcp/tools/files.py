"""The file share of AnnotateANU: looking around in it, and bringing pictures from this machine into it."""

import asyncio
import io
import os
import posixpath
import re
import stat
from itertools import chain, count, takewhile
from pathlib import Path
from typing import Annotated, Any

from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError
from PIL import Image
from pydantic import BaseModel, Field

from ..client import Api, ApiError
from ..render import MAX_PIXELS
from ..toolkit import ApiDep, Toolset

toolset = Toolset("files")

MB = 1024 * 1024
#: What api-core takes, by file ending, and its limit for one file.
MEDIA_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
    ".webp": "image/webp",
}
MAX_FILE = 50 * MB
#: One request holds at most this much, and one more file.
BATCH_FILES, BATCH_BYTES = 20, 50 * MB
#: One call uploads at most this much, and one more batch.
CALL_FILES, CALL_BYTES = 200, 500 * MB


def share_path(path: str) -> str:
    """A path on the share in the one form that images are registered under. The same file by another spelling would become a second image."""
    parts = path.replace("\\", "/").split("/")
    if ".." in parts or "\0" in path:
        raise ToolError(f"{path!r} is not a path on the file share. Leave out '..'")
    clean = posixpath.normpath("/".join(parts)).strip("/")
    return "" if clean == "." else clean


async def _items(api: Api, folder: str) -> list[dict[str, Any]]:
    return (await api.get("/share", path=folder))["items"]


class Folder(BaseModel):
    path: str
    entries: int = Field(description="Everything directly in it, also what is not an image")


class Listing(BaseModel):
    path: str
    folders: list[Folder]
    images: list[str] = Field(description="Paths to give to create_task")
    total_folders: int
    total_images: int
    next_page: int | None


@toolset.tool("Look into the file share", "read")
async def browse_files(
    api: ApiDep,
    path: Annotated[str, Field(description="A folder of the share. Empty is the top")] = "",
    search: Annotated[str | None, Field(description="Part of the name")] = None,
    page: Annotated[int, Field(ge=1)] = 1,
    limit: Annotated[int, Field(ge=1, le=200, description="Entries per page")] = 50,
) -> Listing:
    """Folders and images on the server's file share, from which create_task takes images. Other files and hidden ones are not shown."""
    folder = share_path(path)
    items = [
        item
        for item in await _items(api, folder)
        if (search or "").casefold() in item["name"].casefold()
    ]
    shown = items[(page - 1) * limit : page * limit]
    folders = sum(item["type"] == "directory" for item in items)
    return Listing(
        path=folder,
        folders=[
            Folder(path=item["path"], entries=item["children_count"] or 0)
            for item in shown
            if item["type"] == "directory"
        ],
        images=[item["path"] for item in shown if item["type"] == "file"],
        total_folders=folders,
        total_images=len(items) - folders,
        next_page=page + 1 if page * limit < len(items) else None,
    )


class _RefusalError(Exception):
    """Why a file is not uploaded."""


def _roots(folders: list[Path]) -> list[str]:
    if not folders:
        raise ToolError(
            "Uploading is turned off. The user can allow a folder of this machine by setting ANNOTATEANU_UPLOAD_ROOTS to its full path in the settings of this server and starting it again"
        )
    if os.open not in os.supports_dir_fd:
        raise ToolError(
            "Uploading works on Linux and macOS only. The user can upload in the web app instead"
        )
    roots = [os.path.realpath(folder.expanduser()) for folder in folders]
    if there := [root for root in roots if os.path.isdir(root)]:
        return there
    raise ToolError(
        f"The folder that uploads are allowed from does not exist: {', '.join(roots)}. The user can correct ANNOTATEANU_UPLOAD_ROOTS"
    )


def _open(path: str, roots: list[str]) -> int:
    """A descriptor for a file or folder inside one of the roots.

    The path is resolved first and then walked from the root one name at a time without following any link. So a link put in place of a file or folder after the check makes opening fail, instead of leading somewhere else.
    """
    if not os.path.isabs(path) or "\0" in path:
        raise _RefusalError("not a full path")
    real = os.path.realpath(path)
    root = next((one for one in roots if Path(real).is_relative_to(one)), None)
    if root is None:
        raise _RefusalError(f"outside the folders the user allowed: {', '.join(roots)}")
    names = Path(real).relative_to(root).parts
    if any(name.startswith(".") for name in names):
        raise _RefusalError("hidden files are not uploaded")
    try:
        here = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
        for name in names:
            above = here
            try:
                kind = os.stat(name, dir_fd=above, follow_symlinks=False).st_mode
                # Opening a device can already do something, and opening a pipe waits for the other end
                if not (stat.S_ISREG(kind) or stat.S_ISDIR(kind)):
                    raise _RefusalError("not a file")
                flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_NOCTTY | os.O_CLOEXEC
                here = os.open(name, flags, dir_fd=above)
            finally:
                os.close(above)
        return here
    except FileNotFoundError as error:
        raise _RefusalError("there is no such file") from error
    except OSError as error:
        raise _RefusalError(error.strerror or "it cannot be opened") from error


def _check_picture(data: bytes) -> None:
    try:
        with Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "GIF", "BMP", "WEBP")) as image:
            if image.width * image.height > MAX_PIXELS:
                raise _RefusalError(f"more than {MAX_PIXELS // 10**6} megapixels")
            # A JPEG is read to its end, but in less memory
            image.draft("RGB", (max(1, image.width // 8), max(1, image.height // 8)))
            image.load()
    except _RefusalError:
        raise
    except Exception as error:  # Pillow raises nearly anything on a broken file
        raise _RefusalError("not a picture, or a damaged one") from error


def _images_at(path: str, roots: list[str]) -> list[str]:
    """The path itself, or the images directly in it if it is a folder."""
    if Path(path).suffix.lower() in MEDIA_TYPES:
        return [path]
    descriptor = _open(path, roots)
    try:
        if not stat.S_ISDIR(os.fstat(descriptor).st_mode):
            raise _RefusalError(f"not one of {', '.join(MEDIA_TYPES)}")
        names = os.listdir(descriptor)
    finally:
        os.close(descriptor)
    return [
        os.path.join(path, name)
        for name in sorted(names)
        if Path(name).suffix.lower() in MEDIA_TYPES and not name.startswith(".")
    ]


def _sizes_of(name: str, known: dict[str, int]) -> set[int]:
    """Sizes of the files that can be this one: under its name, or under those the share gives when the name is taken, `a_1.jpg` and so on."""
    stem, ending = os.path.splitext(name)
    names = chain([name], (f"{stem}_{number}{ending}" for number in count(1)))
    return {known[one] for one in takewhile(known.__contains__, names)}


def _read(path: str, roots: list[str], sizes_there: set[int]) -> bytes | None:
    """The bytes of a picture, or None if a file of this size is on the share already. These bytes are what is checked and what is sent, so it does not matter if the file changes meanwhile."""
    name = os.path.basename(path)
    if name.startswith("."):
        raise _RefusalError("hidden files are not uploaded")
    try:
        name.encode()
    except UnicodeEncodeError as error:
        raise _RefusalError("its name is not valid text") from error
    descriptor = _open(path, roots)
    try:
        found = os.fstat(descriptor)
        if not stat.S_ISREG(found.st_mode):
            raise _RefusalError("not a file")
        if found.st_size > MAX_FILE:
            raise _RefusalError(f"larger than {MAX_FILE // MB} MB")
        if found.st_size in sizes_there:
            return None
        with os.fdopen(descriptor, "rb", closefd=False) as file:
            data = file.read(MAX_FILE + 1)
    except OSError as error:
        raise _RefusalError(error.strerror or "it cannot be read") from error
    finally:
        os.close(descriptor)
    if len(data) > MAX_FILE:
        raise _RefusalError(f"larger than {MAX_FILE // MB} MB")
    _check_picture(data)
    return data


async def _sizes_in(api: Api, folder: str) -> dict[str, int] | None:
    """The files of a folder on the share with their sizes, or None if there is no such folder."""
    try:
        items = await _items(api, folder)
    except ApiError as error:
        if error.status == 404:
            return None
        raise
    return {item["name"]: item["size"] for item in items if item["type"] == "file"}


class RefusedFile(BaseModel):
    path: str
    reason: str


class Uploaded(BaseModel):
    folder: str = Field(description="Where they are on the share. Give it to create_task")
    uploaded: int
    already_there: int = Field(
        description="Not sent, because a file of the same name and size is there, or one of that size that got a number because the name was taken"
    )
    saved_under_other_names: list[str] = Field(
        description="Another file had the name, or the name had characters that are not kept"
    )
    refused: list[RefusedFile] = Field(description="The first 20")
    refused_total: int
    not_tried: int = Field(
        description="More than one call takes. Call again with the same arguments to go on"
    )


@toolset.tool("Upload images from this machine", "write", transport="stdio")
async def upload_images(
    ctx: Context,
    api: ApiDep,
    paths: Annotated[
        list[str],
        Field(
            min_length=1,
            max_length=200,
            description="Full paths on this machine. A folder brings the images directly in it",
        ),
    ],
    destination: Annotated[
        str, Field(min_length=1, description="Folder on the share. It is made if it is missing")
    ],
) -> Uploaded:
    """Copy pictures from this machine to the file share, so that create_task can use them. Only works for folders the user has allowed. A call can be repeated: a file that is there already is not sent again."""
    roots = _roots(api.settings.upload_roots)
    folder = share_path(destination)
    if any(part.startswith(".") for part in folder.split("/")):
        raise ToolError(
            "Folders that start with a dot are hidden on the share. Choose another name"
        )

    refused: list[RefusedFile] = []
    files: list[str] = []

    def refuse(path: str, reason: object) -> None:
        # A name that is not valid text could not be sent to the agent either
        shown = path.encode(errors="replace").decode()
        refused.append(RefusedFile(path=shown, reason=str(reason)))

    for path in paths:
        try:
            files += await asyncio.to_thread(_images_at, path, roots)
        except _RefusalError as reason:
            refuse(path, reason)
    files = list(dict.fromkeys(files))

    there = await _sizes_in(api, folder)
    known = there or {}
    saved: list[str] = []
    names: set[str] = set()
    already_there = sent_files = sent_bytes = 0
    batch: list[tuple[str, tuple[str, bytes, str]]] = []

    async def send(done: int) -> None:
        nonlocal there
        if not batch:
            return
        try:
            if there is None:
                await api.post("/share/mkdir-nested", {"base_path": "", "nested_path": folder})
                there = {}
            answer: dict[str, Any] = await api.call(
                "POST",
                "/share/upload",
                params={"destination": folder},
                files=batch,
                timeout=max(300, api.settings.request_timeout),
            )
        except ToolError as error:
            raise ToolError(
                f"{error}. {len(saved)} images were uploaded before that. Call again with the same arguments to go on"
            ) from error
        saved.extend(answer["uploaded"])
        for failure in answer["failed"]:
            refuse(failure["filename"], failure["reason"])
        batch.clear()
        await ctx.report_progress(done, len(files), f"{len(saved)} images uploaded")

    tried = 0
    batch_bytes = 0
    for path in files:
        if sent_files >= CALL_FILES or sent_bytes >= CALL_BYTES:
            break
        tried += 1
        # The form would carry these characters escaped, and the file would never be found again under its own name
        name = re.sub(r'["\\\x00-\x1f]', "_", os.path.basename(path))
        try:
            data = await asyncio.to_thread(_read, path, roots, _sizes_of(name, known))
        except _RefusalError as reason:
            refuse(path, reason)
            continue
        if data is None:
            already_there += 1
            continue
        batch.append(("files", (name, data, MEDIA_TYPES[Path(name).suffix.lower()])))
        names.add(os.path.basename(path))
        sent_files += 1
        sent_bytes += len(data)
        batch_bytes += len(data)
        if len(batch) >= BATCH_FILES or batch_bytes >= BATCH_BYTES:
            await send(tried)
            batch_bytes = 0
    await send(tried)

    return Uploaded(
        folder=folder,
        uploaded=len(saved),
        already_there=already_there,
        saved_under_other_names=[path for path in saved if posixpath.basename(path) not in names],
        refused=refused[:20],
        refused_total=len(refused),
        not_tried=len(files) - tried,
    )
