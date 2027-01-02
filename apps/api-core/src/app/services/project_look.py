"""What needs a look in a project: annotations and images that are probably wrong.

A worker goes through the whole project, because that takes longer than an answer may. Whoever opens the overview starts it, when there is no look yet or when the annotations changed since.
"""

import asyncio
import logging
from collections.abc import Sequence
from datetime import timedelta
from typing import get_args
from uuid import UUID

import numpy as np
from sqlalchemy import Row
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from app.dependencies.rbac import has_role
from app.helpers.errors import public_message
from app.repositories.project_look import LookRepository, sort_in_memory
from app.schemas.image_set import MAX_SET_IMAGES
from app.schemas.project_look import (
    Look,
    LookedAt,
    LookImages,
    LookJob,
    LookKind,
    LookSample,
    LookShape,
)
from app.services.object_crop import corners_of

logger = logging.getLogger(__name__)

KINDS = get_args(LookKind)
SAMPLES = 5
#: As many as a temporary set can hold, so that all of them can be fixed together
MOST_IMAGES = MAX_SET_IMAGES

#: Two shapes of one label that share more than this of what they cover together are the same object
SAME_OBJECT = 0.85
#: Two boxes that are turned by more degrees than this from each other are not the same, also when the same upright box fits around both
SAME_TURN = 10

#: A look is not older than this while people annotate
LOOK_AGAIN_AFTER = timedelta(minutes=2)
#: So long after one that failed was asked for, whoever asks gets a new one. Sooner, a page that asks every few seconds would start one that fails after the other
TRY_AGAIN_AFTER = timedelta(seconds=30)
#: After so long without an end its worker is gone, or it never got one. A worker that is only busy does not look twice for it
DEAD_AFTER = timedelta(minutes=10)
#: Nobody waits longer than this for a queue that does not answer
QUEUE_SECONDS = 3


# ---------------------------------------------------------------- finding


def _bounds(shape: dict, width: int, height: int) -> list[float]:
    """Left, top, right and bottom of the upright box around a shape."""
    xs, ys = zip(*corners_of(shape, width, height))
    return [min(xs), min(ys), max(xs), max(ys)]


def surplus(
    boxes: np.ndarray, turns: np.ndarray, groups: np.ndarray
) -> list[tuple[int, int, float]]:
    """Which of these shapes lie on an earlier one of their group, as its place, the place of the earlier one, and how much they overlap. The shapes of a group follow each other.

    The first shape of a group stays and whatever lies on it goes, then the first of those that are left, and so on. So n equal shapes give n - 1, and very many of them take one round. `turns` has the degrees by which a box is turned, and NaN for an outline, which fits to any.
    """
    found, left = [], np.arange(len(boxes))
    sides = np.maximum(boxes[:, 2:] - boxes[:, :2], 0)
    areas = sides[:, 0] * sides[:, 1]
    while len(left):
        group = groups[left]
        is_first = np.r_[True, group[1:] != group[:-1]]
        first = left[is_first][np.cumsum(is_first) - 1][~is_first]
        left = left[~is_first]
        shared = np.minimum(boxes[left, 2:], boxes[first, 2:])
        shared -= np.maximum(boxes[left, :2], boxes[first, :2])
        shared = np.maximum(shared, 0).prod(axis=1)
        together = areas[left] + areas[first] - shared
        # A shape without any extent overlaps with nothing
        overlap = np.divide(shared, together, out=np.zeros_like(shared), where=together > 0)
        turned = np.abs(turns[left] - turns[first]) % 180
        is_same = (overlap > SAME_OBJECT) & ~(np.minimum(turned, 180 - turned) > SAME_TURN)
        found += zip(left[is_same].tolist(), first[is_same].tolist(), overlap[is_same].tolist())
        left = left[~is_same]
    return found


def _twice_in(groups: Sequence[Row]) -> list[dict]:
    """The findings in groups of shapes, each with those of one label on one image."""
    shapes = [
        (group, *shape)
        for group in groups
        for shape in zip(
            group.id, group.kind, group.rotation, group.x_min, group.y_min, group.x_max, group.y_max
        )
    ]
    boxes = np.array([shape[4:] for shape in shapes], dtype=float)
    turns = np.array(
        [np.nan if kind == "segmentations" else turn or 0.0 for _, _, kind, turn, *_ in shapes]
    )
    for place in np.flatnonzero(np.nan_to_num(turns)):
        group = shapes[place][0]
        corners = dict(zip(("x_min", "y_min", "x_max", "y_max"), boxes[place].tolist()))
        turned = {**corners, "polygon": None, "rotation": float(turns[place])}
        boxes[place] = _bounds(turned, group.width, group.height)
    numbers = np.repeat(np.arange(len(groups)), [len(group.id) for group in groups])
    found = []
    for place, first, share in surplus(boxes, turns, numbers):
        group, id_, kind, *_ = shapes[place]
        _, other_id, other_kind, *_ = shapes[first]
        found.append(
            {
                "image_id": group.image_id,
                "label_id": group.label_id,
                "object_kind": kind,
                "object_id": id_,
                "other_kind": other_kind,
                "other_id": other_id,
                "value": share,
            }
        )
    return found


async def _write(connection: AsyncConnection, project_id: int) -> None:
    await sort_in_memory(connection)
    twice = []
    async for groups in LookRepository.same_label(connection, project_id):
        twice += _twice_in(groups)
    await LookRepository.replace(connection, project_id, twice)
    await LookRepository.finish(connection, project_id)
    await connection.commit()


async def look_at(engine: AsyncEngine, project_id: int) -> bool:
    """Look at a whole project and replace its findings, in one transaction. False when somebody else does so, or when nobody waits for it any more."""
    async with engine.connect() as connection:
        if not await LookRepository.take_lock(connection, project_id):
            return False
        try:
            is_wanted = await LookRepository.start(connection, project_id)
            await connection.commit()
            if not is_wanted:
                return False
            try:
                try:
                    await _write(connection, project_id)
                except IntegrityError:
                    # Somebody deleted an image or a label meanwhile
                    await connection.rollback()
                    await _write(connection, project_id)
            except Exception as error:
                await connection.rollback()
                message = public_message(error, f"looking at project {project_id}")
                await LookRepository.fail(connection, project_id, message)
                await connection.commit()
                return False
            return True
        finally:
            await connection.rollback()
            await LookRepository.give_lock_back(connection, project_id)
            await connection.commit()


async def _queue(project_id: int) -> bool:
    """Hand a look that was asked for to a worker. False when the queue cannot be reached, which never takes long and never raises."""
    from app.tasks.project_look import look_at_project

    try:
        asking = asyncio.to_thread(
            look_at_project.apply_async, kwargs={"project_id": project_id}, retry=False
        )
        await asyncio.wait_for(asking, QUEUE_SECONDS)
    except Exception as error:
        logger.warning("Nobody looks at project %s: %r", project_id, error)
        return False
    return True


# ---------------------------------------------------------------- reading


def _is_open(run: dict) -> bool:
    """Whether a look was asked for that did not end yet."""
    return not run["error"] and (
        run["finished_at"] is None or run["finished_at"] < run["requested_at"]
    )


async def _is_due(connection: AsyncConnection, project_id: int, run: dict | None) -> bool:
    if run is None:
        return True
    if run["error"]:
        return run["now"] - run["requested_at"] > TRY_AGAIN_AFTER
    if _is_open(run):
        last_sign = max(run["requested_at"], run["started_at"] or run["requested_at"])
        return run["now"] - last_sign > DEAD_AFTER
    # What changed while it looked may have been too late for it
    return run["now"] - run["finished_at"] > LOOK_AGAIN_AFTER and await LookRepository.has_changed(
        connection, project_id, run["started_at"]
    )


def _seen_by(project: dict) -> tuple[dict | None, UUID | None]:
    """The limits of what somebody gets: their membership, and for an annotator only the jobs assigned to them."""
    role = project["_user_role"]
    is_annotator = has_role(role, "annotator") and not has_role(role, "maintainer")
    return project.get("_membership"), project["_user_id"] if is_annotator else None


def _shape_ids(finding: dict) -> list[UUID]:
    return [finding[name] for name in ("object_id", "other_id") if finding[name]]


def _shape(shape: dict, width: int, height: int) -> LookShape:
    left, top, right, bottom = _bounds(shape, width, height)
    return LookShape(
        box=(left, top, right - left, bottom - top),
        label_id=shape["label_id"],
        label_name=shape["name"],
        color=shape["color"],
    )


class LookService:
    @staticmethod
    async def refresh(connection: AsyncConnection, project_id: int) -> dict:
        """The last look at a project. It asks for a new one when it is time for that, and commits."""
        run = await LookRepository.run(connection, project_id)
        if not await _is_due(connection, project_id, run):
            return run
        is_asked = await LookRepository.request(connection, project_id, run)
        # A worker can be there before this request is over
        await connection.commit()
        if is_asked and not await _queue(project_id):
            await LookRepository.fail(connection, project_id, "The job queue is unavailable")
            await connection.commit()
        return await LookRepository.run(connection, project_id)

    @staticmethod
    async def read(connection: AsyncConnection, project: dict, run: dict) -> Look:
        found = {kind: LookedAt(kind=kind, objects=0, images=0, samples=[]) for kind in KINDS}
        if run["finished_at"]:
            await sort_in_memory(connection)
            rows = await LookRepository.worst(
                connection, project["id"], run["finished_at"], *_seen_by(project), SAMPLES
            )
            findings = await LookRepository.described(connection, [row.id for row in rows])
            ids = [id_ for finding in findings.values() for id_ in _shape_ids(finding)]
            shapes = await LookRepository.shapes(connection, ids)
            for row in rows:
                kind = found[row.kind]
                kind.objects, kind.images = row.objects, row.images
                finding = findings.get(row.id)
                # A look that ended or somebody who deleted a shape can come between two statements
                if not finding or any(id_ not in shapes for id_ in _shape_ids(finding)):
                    continue
                kind.samples.append(
                    LookSample(
                        image_id=finding["image_id"],
                        shared_image_id=finding["shared_image_id"],
                        width=finding["width"],
                        height=finding["height"],
                        job=LookJob(
                            id=finding["job_id"],
                            number=finding["job_id"],
                            task_id=finding["task_id"],
                            task_name=finding["task_name"],
                        ),
                        shapes=[
                            _shape(shapes[id_], finding["width"], finding["height"])
                            for id_ in _shape_ids(finding)
                        ],
                        value=finding["value"],
                        detail=finding["detail"],
                    )
                )
        if run["error"]:
            state = "failed"
        elif _is_open(run):
            state = "running" if run["finished_at"] or run["started_at"] else "never"
        else:
            state = "ready"
        return Look(state=state, looked_at=run["finished_at"], kinds=list(found.values()))

    @staticmethod
    async def images(
        connection: AsyncConnection, project: dict, kind: LookKind, *, only_approved: bool = False
    ) -> LookImages:
        run = await LookRepository.run(connection, project["id"])
        rows = []
        if run and run["finished_at"]:
            rows = await LookRepository.images_of(
                connection,
                project["id"],
                run["finished_at"],
                *_seen_by(project),
                kind,
                MOST_IMAGES,
                only_approved=only_approved,
            )
        return LookImages(
            job_image_ids=[row.image_id for row in rows],
            # A picture that is in two jobs is there once
            shared_image_ids=list(dict.fromkeys(row[1] for row in rows if row[1])),
            matches={row.image_id: row.object_ids for row in rows if row.object_ids},
        )
