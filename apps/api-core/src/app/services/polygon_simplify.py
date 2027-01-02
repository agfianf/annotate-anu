"""Take the points out of many polygons that hardly change their outlines.

A whole project can have hundreds of thousands of polygons, so one request does a part of them and says where to go on. Each part is a transaction of its own: who stops in between has polygons that are either as before or done, and no image stays locked for long.
"""

import asyncio
from collections import Counter
from collections.abc import Iterable
from uuid import UUID

import cv2
import numpy as np
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.rbac import is_closed_to
from app.repositories.image import ImageRepository
from app.repositories.polygon_simplify import PolygonSimplifyRepository
from app.schemas.polygon_simplify import (
    PolygonScope,
    SimplifyExample,
    SimplifyLevel,
    SimplifyPart,
    SimplifyPreview,
    SimplifyPreviewRequest,
    SimplifyRequest,
    SimplifyRun,
    SimplifyUndone,
)
from app.services.history import Work, record_work

#: Polygons that a preview works out. More would not make its numbers better, only later
SAMPLE = 2000
EXAMPLES = 3
#: In one request, unless a single image has more
POLYGONS_A_PART = 2000
IMAGES_A_PART = 200
#: An outline that would gain or lose more than this share of its area stays as it is, such as that of something long and thin. `lib/simplify.ts` of the web app does the same.
MOST_AREA_CHANGE = 0.1
#: The web app works in pixels, so a position that was not touched comes back slightly off
ROUNDING_ERROR = 1e-5


def _area(points: np.ndarray) -> float:
    x, y = points.T
    return abs(float(x @ np.roll(y, -1) - y @ np.roll(x, -1))) / 2


def fewer_points(polygon: list, width: int, height: int, tolerance: float) -> list | None:
    """The outline with fewer of its own points, or None when it stays as it is. The tolerance is a share of the diagonal of its box, measured in pixels."""
    if len(polygon) <= 3 or any(len(point) != 2 for point in polygon):
        return None
    points = np.asarray(polygon, dtype=np.float64) * (width or 1, height or 1)
    points -= points.min(0)
    diagonal = float(np.hypot(*points.max(0)))
    if not np.isfinite(diagonal) or diagonal == 0:
        return None
    line = points.astype(np.float32)
    kept = cv2.approxPolyDP(line.reshape(-1, 1, 2), diagonal * tolerance, True).reshape(-1, 2)
    if not 3 <= len(kept) < len(polygon):
        return None
    area = _area(points)
    if abs(_area(kept.astype(np.float64)) - area) > MOST_AREA_CHANGE * area:
        return None
    # OpenCV answers with places, and the exact ones are those that were stored
    stored = {tuple(place): point for place, point in zip(line.tolist(), polygon)}
    return [stored[tuple(place)] for place in kept.tolist()]


def _simplified(rows: list[dict], tolerance: float) -> list[tuple[dict, list]]:
    found = []
    for row in rows:
        polygon = fewer_points(row["polygon"], row["width"], row["height"], tolerance)
        if polygon:
            found.append((row, polygon))
    return found


def _example(row: dict, tolerances: list[float]) -> SimplifyExample:
    size = np.array((row["width"] or 1, row["height"] or 1))
    before = np.asarray(row["polygon"], dtype=np.float64) * size
    corner, end = before.min(0), before.max(0)

    def drawn(polygon: list) -> list:
        return np.round(np.asarray(polygon) * size - corner, 1).tolist()

    return SimplifyExample(
        id=row["id"],
        label_id=row["label_id"],
        width=float(end[0] - corner[0]),
        height=float(end[1] - corner[1]),
        before=drawn(row["polygon"]),
        after=[
            drawn(fewer_points(row["polygon"], row["width"], row["height"], t) or row["polygon"])
            for t in tolerances
        ],
    )


def _look_at(
    rows: list[dict], tolerances: list[float]
) -> tuple[list[tuple[int, int]], list[SimplifyExample]]:
    """For each tolerance how many polygons change and how many points these lose, and the polygons that lose the most."""
    results = [_simplified(rows, tolerance) for tolerance in tolerances]
    levels = [
        (len(found), sum(len(row["polygon"]) - len(polygon) for row, polygon in found))
        for found in results
    ]
    most = sorted(results[-1], key=lambda pair: len(pair[1]) - len(pair[0]["polygon"]))
    return levels, [_example(row, tolerances) for row, _ in most[:EXAMPLES]]


def _is_same(one: list | None, other: list | None) -> bool:
    if not one or not other or len(one) != len(other):
        return False
    return all(abs(a - b) <= ROUNDING_ERROR for p, q in zip(one, other) for a, b in zip(p, q))


def _changed_in(images: dict[UUID, dict], image_ids: Iterable[UUID]) -> dict[int, Work]:
    """How many polygons changed in each job. There is one image for each polygon."""
    work: dict[int, Work] = {}
    for image_id in image_ids:
        work.setdefault(images[image_id]["job_id"], Counter())["changed"] += 1
    return work


def _may_change_approved(project: dict) -> bool:
    return not is_closed_to(project["_user_role"], "approved")


def _with_approved(project: dict, scope: PolygonScope) -> bool:
    return scope.include_approved and _may_change_approved(project)


class PolygonSimplifyService:
    """`project` is what `ProjectPermission` returned, so it knows the role of the caller and the tasks and jobs they are limited to."""

    @staticmethod
    async def preview(
        connection: AsyncConnection, project: dict, request: SimplifyPreviewRequest
    ) -> SimplifyPreview:
        """What the tolerances would do. Changes nothing."""
        repository, approved = PolygonSimplifyRepository, _with_approved(project, request)
        counted = await repository.count(connection, project, request, approved)
        rows = await repository.sample(connection, project, request, approved, SAMPLE)
        last_run = await repository.last_run(connection, project["id"], project["_user_id"])
        approved_jobs = await repository.approved_jobs(connection, project, request)
        levels, examples = (
            await asyncio.to_thread(_look_at, rows, request.tolerances)
            if rows
            else ([(0, 0)] * len(request.tolerances), [])
        )
        looked_at = sum(len(row["polygon"]) for row in rows) or 1
        return SimplifyPreview(
            **counted,
            levels=[
                SimplifyLevel(
                    tolerance=tolerance,
                    polygons=round(polygons * counted["polygons"] / (len(rows) or 1)),
                    points=counted["points"] - round(lost * counted["points"] / looked_at),
                )
                for tolerance, (polygons, lost) in zip(request.tolerances, levels)
            ],
            is_estimate=len(rows) < counted["polygons"],
            approved_jobs=approved_jobs,
            may_include_approved=_may_change_approved(project),
            examples=examples,
            last_run=SimplifyRun(**last_run) if last_run else None,
        )

    @staticmethod
    async def simplify(
        connection: AsyncConnection, project: dict, request: SimplifyRequest
    ) -> SimplifyPart:
        """Do the next part. What the polygons were is kept, so that the run can be undone.

        A suggestion that was accepted stays accepted as it was: fewer points do not say that the model was wrong.
        """
        repository, approved = PolygonSimplifyRepository, _with_approved(project, request)
        user_id, run_id = project["_user_id"], request.run_id
        if request.after is None:
            await repository.forget_old(connection)
        found = await repository.next_images(
            connection, project, request, approved, request.after, IMAGES_A_PART + 1
        )
        part, polygons = [], 0
        for image_id, count in found[:IMAGES_A_PART]:
            if part and polygons + count > POLYGONS_A_PART:
                break
            part.append(image_id)
            polygons += count
        # Held until this part is saved, so that somebody who saves the same image waits. Read again after that
        images = await ImageRepository.lock_many(connection, part)
        rows = await repository.on_images(connection, project, part, approved) if part else []
        # A part is sent again when its answer got lost. What it did must not count as what the polygons were, and belongs in the answer that arrives
        next_after = part[-1] if len(part) < len(found) else None
        done = await repository.done_by(
            connection, project["id"], run_id, user_id, request.after, next_after
        )
        done_ids = {event["target_id"] for event in done}
        changes = await asyncio.to_thread(
            _simplified, [row for row in rows if row["id"] not in done_ids], request.tolerance
        )
        if changes:
            await repository.remember(connection, project["id"], run_id, user_id, changes)
            # The stored area is that of the old outline
            await repository.write(
                connection,
                [{"id": row["id"], "polygon": new, "area": None} for row, new in changes],
            )
            work = _changed_in(images, (row["image_id"] for row, _ in changes))
            await record_work(connection, project["id"], user_id, work)
        return SimplifyPart(
            image_ids=list(
                dict.fromkeys(row["image_id"] for row in [*done, *(row for row, _ in changes)])
            ),
            polygons=len(done) + len(changes),
            seen=len(rows),
            points_before=sum(event["before"] for event in done)
            + sum(len(row["polygon"]) for row, _ in changes),
            points_after=sum(event["after"] for event in done)
            + sum(len(polygon) for _, polygon in changes),
            next=next_after,
        )

    @staticmethod
    async def undo(connection: AsyncConnection, project: dict, run_id: UUID) -> SimplifyUndone:
        """Give the polygons of a run of this user their points back, except those that somebody has changed since. Does a part, like `simplify`."""
        repository, user_id = PolygonSimplifyRepository, project["_user_id"]
        part = await repository.images_of_run(
            connection,
            project,
            run_id,
            user_id,
            _may_change_approved(project),
            IMAGES_A_PART + 1,
        )
        is_done, part = len(part) <= IMAGES_A_PART, part[:IMAGES_A_PART]
        left = 0
        if is_done and not _may_change_approved(project):
            left = await repository.count_approved(connection, project, run_id, user_id)
        if not part:
            return SimplifyUndone(
                image_ids=[], restored=0, changed_since=0, left_approved=left, is_done=True
            )
        images = await ImageRepository.lock_many(connection, part)
        events = await repository.take_events(connection, project["id"], run_id, user_id, part)
        now = await repository.outlines(connection, part)
        same = [e for e in events if _is_same(now.get(e["target_id"]), e["new_state"]["polygon"])]
        await repository.write(
            connection, [{"id": e["target_id"], **e["previous_state"]} for e in same]
        )
        work = _changed_in(images, (event["image_id"] for event in same))
        await record_work(connection, project["id"], user_id, work)
        return SimplifyUndone(
            image_ids=list(dict.fromkeys(event["image_id"] for event in same)),
            restored=len(same),
            changed_since=len(events) - len(same),
            left_approved=left,
            is_done=is_done,
        )
