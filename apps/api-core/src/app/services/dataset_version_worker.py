"""The work on versions that takes longer than a request: copying the labels, and reading every picture for its checksum.

The labels are copied in one statement and with it in one moment, however long the pictures take afterwards.
"""

import asyncio
import hashlib
import time
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncEngine

from app.helpers.errors import RefusalError, public_message
from app.helpers.logger import logger
from app.repositories.dataset_version import DatasetVersionRepository, _now
from app.schemas.dataset_version import VersionRules
from app.services.dataset_version import FILES_NAMED, _rules, missing_files
from app.services.image_file import resolve_image_path

#: How long one task works before it hands over to the next, so that exports and other jobs get their turn
SLICE_SECONDS = 120
FILES_AT_ONCE = 64
#: How long to wait before asking again for a version that somebody else works on
BUSY_SECONDS = 30
READERS = 4


class BusyError(Exception):
    """Another worker has this version, or one that just died still seems to."""


def checksum_of(path: str) -> tuple[str, int] | None:
    """SHA-256 and size of a picture; None when it cannot be read. Blocking."""
    digest, size = hashlib.sha256(), 0
    try:
        with resolve_image_path(path).open("rb") as file:
            while part := file.read(1 << 20):
                digest.update(part)
                size += len(part)
    except OSError:
        return None
    return digest.hexdigest(), size


async def _read(files: list[dict]) -> list[tuple[str, int] | None]:
    def read_all():
        with ThreadPoolExecutor(READERS) as readers:
            return list(readers.map(checksum_of, [file["file_path"] for file in files]))

    return await asyncio.to_thread(read_all)


def _with(problems: dict, files: list[str]) -> dict:
    known = problems.get("files", [])
    return {
        "count": problems.get("count", 0) + len(files),
        "files": [*known, *files][:FILES_NAMED],
    }


async def _copy(engine: AsyncEngine, version_id: UUID) -> bool:
    """Copy images and labels, unless that is done already. False when somebody cancelled it."""
    async with engine.connect() as connection:
        # One moment for all of it, the names of the labels included
        await connection.execution_options(isolation_level="REPEATABLE READ")
        async with connection.begin():
            version = await DatasetVersionRepository.lock_freezing(connection, version_id)
            if not version:
                return False
            if version["frozen_at"]:
                return True
            rules = VersionRules.model_validate(version["rules"])
            project_id = version["project_id"]
            await DatasetVersionRepository.pick(connection, project_id, _rules(rules))
            count = await DatasetVersionRepository.copy_picked(
                connection, version_id, rules.label_ids
            )
            if not count:
                raise RefusalError("No image matches this choice any more")
            labels = await DatasetVersionRepository.project_labels(connection, project_id)
            chosen = rules.label_ids and set(rules.label_ids)
            await DatasetVersionRepository.update(
                connection,
                version_id,
                frozen_at=_now(),
                files_total=count,
                labels=[
                    {**label, "id": str(label["id"]), "count": 0}
                    for label in labels
                    if not chosen or label["id"] in chosen
                ],
            )
    return True


async def _read_new(engine: AsyncEngine, version_id: UUID, until: float) -> bool:
    """Read the pictures that have no checksum yet. True when none is left."""
    while time.monotonic() < until:
        async with engine.connect() as connection:
            version = await DatasetVersionRepository.get(connection, version_id)
            if not version or version["state"] != "freezing":
                return False
            files = await DatasetVersionRepository.files(
                connection, version_id, FILES_AT_ONCE, is_unread=True
            )
        if not files:
            return True
        found = await _read(files)
        read = [(file["position"], *known) for file, known in zip(files, found) if known]
        missing = [file for file, known in zip(files, found) if not known]
        paths = [file["file_path"] for file in missing]
        # A share that has trouble for a moment must not take images out of the version for good
        gone = set(await asyncio.to_thread(missing_files, paths))
        if unreadable := [path for path in paths if path not in gone]:
            raise RefusalError(
                f"{len(unreadable)} image file(s) are there but could not be read, such as {unreadable[0]}. Create the version again once they can"
            )
        async with engine.begin() as connection:
            await DatasetVersionRepository.set_checksums(connection, version_id, read)
            await DatasetVersionRepository.drop_images(
                connection, version_id, [file["position"] for file in missing]
            )
            await DatasetVersionRepository.update_working(
                connection,
                version_id,
                files_done=version["files_done"] + len(files),
                left_out=_with(version["left_out"], paths),
            )
    return False


async def _finish(engine: AsyncEngine, version_id: UUID) -> None:
    async with engine.begin() as connection:
        version = await DatasetVersionRepository.lock_freezing(connection, version_id)
        if not version:
            return
        totals = await DatasetVersionRepository.totals(connection, version_id)
        if not totals["image_count"]:
            raise RefusalError("The files of all these images are missing")
        per_label = totals.pop("per_label")
        changes = None
        parent = version["parent_id"] and await DatasetVersionRepository.get(
            connection, version["parent_id"]
        )
        if parent:
            difference = DatasetVersionRepository.difference(parent["id"], version_id)
            counts = await DatasetVersionRepository.group_counts(connection, difference)
            changes = {"number": parent["number"], **counts}
        await DatasetVersionRepository.update(
            connection,
            version_id,
            **totals,
            state="frozen",
            changes=changes,
            labels=[
                {**label, "count": per_label.get(label["id"], 0)} for label in version["labels"]
            ],
            files_checked_at=_now(),
        )
    logger.info(f"Dataset version {version_id} is frozen")


async def _check(engine: AsyncEngine, version_id: UUID, until: float) -> bool:
    """Compare the files with their checksums. True when more is left."""
    while time.monotonic() < until:
        async with engine.connect() as connection:
            version = await DatasetVersionRepository.get(connection, version_id)
            if not version or not version["is_checking"]:
                return False
            files = await DatasetVersionRepository.files(
                connection, version_id, FILES_AT_ONCE, offset=version["files_done"]
            )
        if not files:
            async with engine.begin() as connection:
                await DatasetVersionRepository.update_working(
                    connection, version_id, is_checking=False, files_checked_at=_now()
                )
            return False
        found = await _read(files)
        wrong = [
            file["file_path"]
            for file, known in zip(files, found)
            if not known or known[0] != file["sha256"]
        ]
        async with engine.begin() as connection:
            await DatasetVersionRepository.update_working(
                connection,
                version_id,
                files_done=version["files_done"] + len(files),
                file_problems=_with(version["file_problems"], wrong),
            )
    return True


async def _work(engine: AsyncEngine, version_id: UUID, until: float) -> bool:
    async with engine.connect() as connection:
        version = await DatasetVersionRepository.get(connection, version_id)
    if not version:
        return False
    if version["is_checking"]:
        return await _check(engine, version_id, until)
    if version["state"] != "freezing" or not await _copy(engine, version_id):
        return False
    if await _read_new(engine, version_id, until):
        await _finish(engine, version_id)
        return False
    async with engine.connect() as connection:
        return version_id in await DatasetVersionRepository.unfinished(connection)


async def work(engine: AsyncEngine, version_id: UUID, seconds: float = SLICE_SECONDS) -> bool:
    """Work on a version for a while. True when there is more to do. Raises BusyError when somebody else works on it."""
    # The lock belongs to this connection, so it goes away with a worker that dies
    async with engine.connect() as connection:
        guard = await connection.execution_options(isolation_level="AUTOCOMMIT")
        if not await DatasetVersionRepository.take_lock(guard, version_id):
            raise BusyError
        try:
            return await _work(engine, version_id, time.monotonic() + seconds)
        except Exception as error:
            reason = public_message(error, f"working on dataset version {version_id}")
            version = await DatasetVersionRepository.get(guard, version_id)
            if version and version["is_checking"]:
                await DatasetVersionRepository.update(
                    guard, version_id, is_checking=False, files_checked_at=None
                )
            elif version and version["state"] == "freezing":
                await DatasetVersionRepository.update(
                    guard, version_id, state="failed", error=reason[:500]
                )
            return False
        finally:
            await DatasetVersionRepository.give_lock_back(guard, version_id)


async def unfinished(engine: AsyncEngine) -> list[UUID]:
    async with engine.connect() as connection:
        return await DatasetVersionRepository.unfinished(connection)
