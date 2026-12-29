"""The work on imports from CVAT that were started in the app: reading a project, downloading its pictures, storing it.

A picture that is in the share already is not fetched again. That is how an import goes on after a restart, a stop or a failure.
"""

import asyncio
import errno
import shutil
import tempfile
import time
from collections import Counter
from io import BytesIO
from pathlib import Path, PurePosixPath
from uuid import UUID, uuid4

import httpx
from PIL import Image
from sqlalchemy.ext.asyncio import AsyncEngine

from app.config import settings
from app.helpers.errors import RefusalError, public_message
from app.helpers.logger import logger
from app.integrations.cvat_api import AT_ONCE, CvatApi, CvatApiProject, NoAccessError, together
from app.repositories.cvat_import_run import CvatImportRunRepository
from app.repositories.user import UserAsyncRepository
from app.schemas.auth import UserBase
from app.services import cvat_files
from app.services.cvat_import import LARGE_TABLES, CvatImport, ProjectReport
from app.services.image_file import resolve_image_path
from app.services.storage_s3 import decrypt_secret
from app.services.table_statistics import analyze

#: How long one task works before it hands over to the next. Every slice reads the names of the images again, so it is not short
SLICE_SECONDS = 600
#: How long to wait before asking again when somebody else works
BUSY_SECONDS = 30
#: Pictures between two looks at the clock and at whether somebody stopped it
PICTURES = AT_ONCE * 6
#: Pictures a check downloads to see whether they can be read, and how large they are
SAMPLES = 6
FILES_NAMED = 50
#: Kept free on the disk of the share
SPARE_BYTES = 5 * 1024**3


class BusyError(Exception):
    """Another worker is at it, or one that just died still seems to be."""


class _StoppedError(Exception):
    """Somebody stopped the import."""


class _Later(Exception):  # noqa: N818 - not an error
    """The slice of time is over."""


def _is_picture(content: bytes) -> bool:
    try:
        with Image.open(BytesIO(content)):
            return True
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        return False


def _allowed(key: str) -> bool:
    """Whether CVAT's name for a file leads to where it belongs, and says that it is a picture."""
    path = PurePosixPath(key)
    kinds = settings.SHARE_ALLOWED_EXTENSIONS | cvat_files.NOT_SHOWN_BY_BROWSERS
    return ".." not in path.parts and "\x00" not in key and path.suffix.lower() in kinds


def _save(root: Path, key: str, content: bytes) -> None:
    target = resolve_image_path(key, root)
    draft = target.with_name(f"{uuid4().hex}.part")
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        draft.write_bytes(content)
        draft.replace(target)
    except OSError as error:
        draft.unlink(missing_ok=True)
        if error.errno in (errno.ENOSPC, errno.EROFS, errno.EACCES, errno.EPERM, errno.EDQUOT):
            raise RefusalError(
                f"The pictures cannot be saved in the file share: {error.strerror}"
            ) from error
        raise


def _summary(report: ProjectReport, fetch: dict | None, folders: cvat_files.Folders) -> dict:
    """The report as the page shows it. Every number, and the first of what is named."""
    left_out = Counter((row["kind"], row["reason"]) for row in report.not_imported)
    return {
        "counts": dict(report.counts),
        "download": fetch,
        "missing": {
            "count": len(report.missing_files),
            "files": [folders.name(key) for key in report.missing_files[:FILES_NAMED]],
        },
        "left_out": [
            {"kind": kind, "reason": reason, "count": count}
            for (kind, reason), count in left_out.most_common()
        ],
        "other_sizes": len(report.other_sizes),
        "unknown_people": sorted(report.unknown_people),
    }


class _Work:
    """One project of an import."""

    def __init__(
        self,
        engine: AsyncEngine,
        row: dict,
        api: CvatApi,
        owner: UserBase,
        root: Path,
        until: float,
    ):
        self._engine = engine
        self._import = row
        self._api = api
        self._owner = owner
        self._root = root
        self._until = until
        self._folders = cvat_files.Folders.of_server(api.address)
        #: Whether a project came over
        self.has_stored = False

    async def _tell(self, cvat_id: int, **values) -> None:
        """Say how far it is. Raises when somebody stopped the import."""
        async with self._engine.begin() as connection:
            if not await CvatImportRunRepository.update_project(
                connection, self._import["id"], cvat_id, **values
            ):
                raise _StoppedError

    async def run(self, cvat_id: int) -> None:
        await self._tell(cvat_id, state="working", step="reading")
        # A thread can still be writing there when the rest was given up
        with tempfile.TemporaryDirectory(prefix="cvat-", ignore_cleanup_errors=True) as folder:
            project = CvatApiProject(self._api, cvat_id, Path(folder))
            await project.load()
            wanted = await self._wanted(project, cvat_id)
            fetch = None
            if self._import["is_check"]:
                fetch = await self._sample(wanted)
            else:
                await self._fetch(cvat_id, wanted)
            await self._tell(cvat_id, step="storing", done=0, total=0)
            await project.load_labels()
            report = await CvatImport(
                self._engine,
                project,
                self._root,
                folders=self._folders,
                owner=self._owner,
                write=not self._import["is_check"],
                allow_missing_files=self._import["allow_missing_files"],
            ).run(project.described)
        await self._record(cvat_id, report, fetch)

    async def _record(self, cvat_id: int, report: ProjectReport, fetch: dict | None) -> None:
        if fetch:
            # What is not here yet will be downloaded, and only a try can tell that CVAT has lost it
            report.missing_files = fetch.pop("lost")
        self.has_stored |= report.state == "imported"
        state = "here" if report.state == "already imported" else report.state
        async with self._engine.begin() as connection:
            await CvatImportRunRepository.record_stored(
                connection,
                self._import["id"],
                cvat_id,
                state=state,
                step=None,
                message=report.message[:500] or None,
                report=_summary(report, fetch, self._folders),
                project_id=report.project_id,
            )

    async def _wanted(self, project: CvatApiProject, cvat_id: int) -> dict[str, tuple[int, int]]:
        """Files that are not in the file share, each with a task and frame to ask for."""
        images: dict[int, list[dict]] = {}
        for image in await project.images(cvat_id):
            images.setdefault(image["task_id"], []).append(image)
        keys = {}
        for task in await project.tasks(cvat_id):
            number, own = task["id"], images[task["id"]]
            storage, mounted = await self._mounted(task, own)
            project.storage |= {(number, frame): storage for frame in mounted}
            for image in own:
                if image["frame"] not in mounted:
                    key = self._folders.original(image["path"], "download", task["data_id"])
                    keys[key] = (number, image["frame"])
        there = await asyncio.to_thread(cvat_files.inspect, self._root, keys)
        return {key: place for key, place in keys.items() if key not in there}

    async def _mounted(self, task: dict, images: list[dict]) -> tuple[str, set[int]]:
        """Which of CVAT's own folders has files of this task, and of which frames, when that folder is mounted here. The rest is downloaded. One file is compared, because one of another server or an uploaded one can have the same name."""
        for storage in ("share", "local"):
            folder = self._folders.share if storage == "share" else self._folders.data
            if not (self._root / folder).is_dir():
                continue
            keys = {
                key: image["frame"]
                for image in images
                if _allowed(key := self._folders.original(image["path"], storage, task["data_id"]))
            }
            there = await asyncio.to_thread(cvat_files.inspect, self._root, keys)
            if not there:
                continue
            first = next(iter(there))
            path = resolve_image_path(first, self._root)
            try:
                content = await self._api.picture(task["id"], keys[first])
            except FileNotFoundError:
                continue
            if content == await asyncio.to_thread(path.read_bytes):
                return storage, {keys[key] for key in there}
        return "download", set()

    async def _picture(self, key: str, place: tuple[int, int]) -> bytes | None:
        """None when CVAT has lost it, or it is no picture."""
        if not _allowed(key):
            return None
        try:
            content = await self._api.picture(*place)
        except FileNotFoundError:
            return None
        return content if await asyncio.to_thread(_is_picture, content) else None

    async def _sample(self, wanted: dict[str, tuple[int, int]]) -> dict:
        """How much there is to download, from a few pictures all over the project."""
        keys = list(wanted)
        chosen = keys[:: max(1, -(-len(keys) // SAMPLES))]
        found = await together(self._picture(key, wanted[key]) for key in chosen)
        sizes = [len(content) for content in found if content]
        return {
            "files": len(keys),
            "bytes": round(sum(sizes) / len(sizes) * len(keys)) if sizes else None,
            "lost": [key for key, content in zip(chosen, found) if not content],
        }

    async def _fetch(self, cvat_id: int, wanted: dict[str, tuple[int, int]]) -> None:
        """Download the files that are not here. Those that CVAT has lost stay missing, and are not asked for again in the next slice."""
        async with self._engine.connect() as connection:
            lost = await CvatImportRunRepository.lost(connection, self._import["id"], cvat_id)
        known = set(lost)
        keys, done = [key for key in wanted if key not in known], 0

        async def fetch(key: str) -> None:
            if content := await self._picture(key, wanted[key]):
                await asyncio.to_thread(_save, self._root, key, content)
            else:
                lost.append(key)

        while done < len(keys):
            await self._tell(cvat_id, step="pictures", done=done, total=len(keys))
            # Never before the first pictures: reading a large project can take a whole slice
            if done and time.monotonic() > self._until:
                await self._tell(cvat_id, report={"lost": lost})
                raise _Later
            if (await asyncio.to_thread(shutil.disk_usage, self._root)).free < SPARE_BYTES:
                raise RefusalError("The disk of the file share has less than 5 GB left")
            part = keys[done : done + PICTURES]
            await together(map(fetch, part))
            done += len(part)


async def _work(
    engine: AsyncEngine, until: float, root: Path, transport: httpx.AsyncBaseTransport | None
) -> bool:
    """Work on the oldest import. True when there may be more to do."""
    async with engine.begin() as connection:
        row = await CvatImportRunRepository.next_in_line(connection)
        if not row:
            return False
        import_id: UUID = row["id"]
        await CvatImportRunRepository.start(connection, import_id)
        projects = await CvatImportRunRepository.projects(connection, [import_id])
        owner = row["started_by"] and await UserAsyncRepository.get_by_id(
            connection, row["started_by"]
        )
    status, error, work = "done", None, None
    try:
        if not owner or owner.role != "admin" or not owner.is_active:
            raise RefusalError("Whoever started it is no admin any more")
        async with CvatApi(
            row["address"], row["username"], decrypt_secret(row["secret"]), transport
        ) as api:
            work = _Work(engine, row, api, owner, root, until)
            for project in projects:
                if project["state"] not in ("waiting", "working"):
                    continue
                if time.monotonic() > until:
                    raise _Later
                try:
                    await work.run(project["cvat_id"])
                except (_Later, _StoppedError, NoAccessError):
                    raise
                except Exception as reason:
                    message = public_message(reason, f"importing CVAT project {project['cvat_id']}")
                    async with engine.begin() as connection:
                        await CvatImportRunRepository.update_project(
                            connection,
                            import_id,
                            project["cvat_id"],
                            state="failed",
                            step=None,
                            message=message[:500],
                        )
    except (_Later, _StoppedError):
        return True
    except Exception as reason:
        status, error = "failed", public_message(reason, f"working on CVAT import {import_id}")
    finally:
        if work and work.has_stored:
            await analyze(engine, *LARGE_TABLES)
    async with engine.begin() as connection:
        await CvatImportRunRepository.finish(connection, import_id, status, error)
    logger.info(f"CVAT import {import_id} is over: {status}")
    return True


async def work(
    engine: AsyncEngine,
    seconds: float = SLICE_SECONDS,
    root: Path | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> bool:
    """Work on the oldest import for a while. True when there may be more to do. Raises BusyError when somebody else works."""
    # The lock belongs to this connection, so it goes away with a worker that dies
    async with engine.connect() as connection:
        guard = await connection.execution_options(isolation_level="AUTOCOMMIT")
        if not await CvatImportRunRepository.take_lock(guard):
            raise BusyError
        try:
            return await _work(
                engine, time.monotonic() + seconds, root or settings.SHARE_ROOT, transport
            )
        finally:
            await CvatImportRunRepository.give_lock_back(guard)
