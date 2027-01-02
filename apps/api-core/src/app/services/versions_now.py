"""How far the approved images are from the newest version of the dataset."""

import asyncio
from os.path import isfile, join

from sqlalchemy.ext.asyncio import AsyncConnection

from app.config import settings
from app.repositories.dataset_version import DatasetVersionRepository
from app.repositories.project_look import LookRepository
from app.repositories.versions_now import VersionsNowRepository
from app.schemas.project_look import SinceVersion, VersionsNow
from app.services.dataset_version import NO_VERSION

#: What the preview of a new version starts with
RULES = {"which": "approved", "scope": None, "duplicates": "last"}


def _with_file(rows: list) -> list:
    """A version leaves out images whose file is missing. Blocking."""
    return [row for row in rows if isfile(join(settings.SHARE_ROOT, row.file_path))]


async def _since(connection: AsyncConnection, project_id: int, newest: dict) -> SinceVersion:
    """The counts of `DatasetVersionService.preview_changes`. Only the images that somebody may have touched are compared label by label."""
    picked = await DatasetVersionRepository.pick(connection, project_id, RULES)
    # A version with a part of the labels holds other things than are looked at here
    is_whole = newest["number"] is not None and not newest["rules"].get("label_ids")
    touched = await VersionsNowRepository.touched(
        connection, newest["id"], newest["frozen_at"] if is_whole else None
    )
    there = await asyncio.to_thread(_with_file, touched)
    known = [row.image_id for row in there if row.known]
    same = picked - len(touched)
    changed = 0
    if known:
        await VersionsNowRepository.keep(connection, known)
        difference = await DatasetVersionRepository.compare_picked(connection, newest["id"], None)
        changed = (await DatasetVersionRepository.group_counts(connection, difference))["changed"]
    return SinceVersion(
        new=len(there) - len(known),
        changed=changed,
        gone=await VersionsNowRepository.count_images(connection, newest["id"]) - same - len(known),
        same=same + len(known) - changed,
    )


async def versions_now(connection: AsyncConnection, project_id: int) -> VersionsNow:
    newest = await DatasetVersionRepository.newest(connection, project_id) or NO_VERSION
    since = await _since(connection, project_id, newest)
    run = await LookRepository.run(connection, project_id)
    twice = None
    if run and run["finished_at"]:
        twice = await LookRepository.count_twice_approved(
            connection, project_id, run["finished_at"]
        )
    return VersionsNow(since=since, newest=newest["number"], drawn_twice=twice)
