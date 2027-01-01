"""The polygons of a part of a project, and what they were before a run took points out of them.

The outline before is kept as an event (`annotation_events`), which is what that table is for. An event goes when its run is undone, or after `KEPT`.
"""

from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import (
    Select,
    cast,
    column,
    delete,
    func,
    insert,
    select,
    update,
    values,
)
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.annotation import segmentations
from app.models.history import annotation_events
from app.models.image import images
from app.models.job import jobs
from app.models.task import tasks
from app.repositories.annotation_write import with_box
from app.repositories.project_scope import in_project
from app.schemas.polygon_simplify import PolygonScope

EVENT = "simplify"
#: How long a run can be undone
KEPT = timedelta(days=30)

_run = annotation_events.c.metadata["run"].astext


def _polygons(project: dict, scope: PolygonScope | None, *columns, with_approved: bool) -> Select:
    """Polygons with a point to spare, in jobs that the caller may open."""
    stmt = (
        select(*columns)
        .select_from(
            segmentations.join(images, segmentations.c.image_id == images.c.id)
            .join(jobs, images.c.job_id == jobs.c.id)
            .join(tasks, jobs.c.task_id == tasks.c.id)
        )
        .where(
            in_project(project["id"], project.get("_membership")), segmentations.c.point_count > 3
        )
    )
    if scope is not None:
        for wanted, where in (
            (scope.task_ids, jobs.c.task_id),
            (scope.job_ids, jobs.c.id),
            (scope.job_image_ids, images.c.id),
        ):
            if wanted is not None:
                stmt = stmt.where(where.in_(wanted))
    return stmt if with_approved else stmt.where(jobs.c.status != "approved")


_OUTLINE = (
    segmentations.c.id,
    segmentations.c.image_id,
    segmentations.c.label_id,
    segmentations.c.polygon,
    segmentations.c.area,
    images.c.width,
    images.c.height,
    jobs.c.version.label("job_version"),
    tasks.c.version.label("task_version"),
)


class PolygonSimplifyRepository:
    @staticmethod
    async def count(
        connection: AsyncConnection, project: dict, scope: PolygonScope, with_approved: bool
    ) -> dict:
        stmt = _polygons(
            project,
            scope,
            func.count().label("polygons"),
            func.coalesce(func.sum(segmentations.c.point_count), 0).label("points"),
            func.count(images.c.id.distinct()).label("images"),
            with_approved=with_approved,
        )
        return dict((await connection.execute(stmt)).mappings().one())

    @staticmethod
    async def approved_jobs(connection: AsyncConnection, project: dict, scope: PolygonScope) -> int:
        stmt = _polygons(project, scope, func.count(jobs.c.id.distinct()), with_approved=True)
        return await connection.scalar(stmt.where(jobs.c.status == "approved"))

    @staticmethod
    async def sample(
        connection: AsyncConnection,
        project: dict,
        scope: PolygonScope,
        with_approved: bool,
        limit: int,
    ) -> list[dict]:
        """The first by id. Ids are random, so these stand for all."""
        stmt = _polygons(project, scope, *_OUTLINE, with_approved=with_approved)
        stmt = stmt.order_by(segmentations.c.id).limit(limit)
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def next_images(
        connection: AsyncConnection,
        project: dict,
        scope: PolygonScope,
        with_approved: bool,
        after: UUID | None,
        limit: int,
    ) -> list[tuple[UUID, int]]:
        """Images in the order of their ids, with the number of their polygons."""
        stmt = _polygons(project, scope, images.c.id, func.count(), with_approved=with_approved)
        if after is not None:
            stmt = stmt.where(images.c.id > after)
        stmt = stmt.group_by(images.c.id).order_by(images.c.id).limit(limit)
        return [(row[0], row[1]) for row in await connection.execute(stmt)]

    @staticmethod
    async def on_images(
        connection: AsyncConnection, project: dict, image_ids: list[UUID], with_approved: bool
    ) -> list[dict]:
        stmt = _polygons(project, None, *_OUTLINE, with_approved=with_approved)
        stmt = stmt.where(images.c.id.in_(image_ids))
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def write(connection: AsyncConnection, outlines: list[dict]) -> None:
        """Give polygons (`id`, `polygon`, `area`) another outline."""
        names = ("polygon", "area", "bbox_x_min", "bbox_y_min", "bbox_x_max", "bbox_y_max")
        now = datetime.now(timezone.utc)
        for start in range(0, len(outlines), 500):
            rows = [
                (row["id"], *(row[name] for name in names))
                for row in (
                    with_box("segmentations", outline) for outline in outlines[start : start + 500]
                )
            ]
            new = values(
                *(column(name, segmentations.c[name].type) for name in ("id", *names)), name="new"
            ).data(rows)
            await connection.execute(
                update(segmentations)
                .where(segmentations.c.id == new.c.id)
                # A column that is NULL in every row counts as text without the cast
                .values(
                    {name: cast(new.c[name], segmentations.c[name].type) for name in names}
                    | {"updated_at": now}
                )
            )

    @staticmethod
    async def remember(
        connection: AsyncConnection,
        project_id: int,
        run_id: UUID,
        user_id: UUID,
        changes: list[tuple[dict, list]],
    ) -> None:
        """Keep what these polygons were. Each comes with its new outline."""
        for start in range(0, len(changes), 500):
            await connection.execute(
                insert(annotation_events),
                [
                    {
                        "target_type": "segmentation",
                        "target_id": row["id"],
                        "image_id": row["image_id"],
                        "event_type": EVENT,
                        "previous_state": {"polygon": row["polygon"], "area": row["area"]},
                        "new_state": {"polygon": polygon},
                        "actor_id": user_id,
                        "job_version": row["job_version"],
                        "task_version": row["task_version"],
                        "metadata": {"run": str(run_id), "project": project_id},
                    }
                    for row, polygon in changes[start : start + 500]
                ],
            )

    @staticmethod
    async def done_by(
        connection: AsyncConnection,
        project_id: int,
        run_id: UUID,
        user_id: UUID,
        after: UUID | None,
        last: UUID | None,
    ) -> list[dict]:
        """What the run has changed already on the images after `after`, up to and with `last`: the polygons with their image and their numbers of points.

        By their ids, because an image whose polygons are all triangles by now is not among those with points to spare.
        """
        stmt = select(
            annotation_events.c.target_id,
            annotation_events.c.image_id,
            func.jsonb_array_length(annotation_events.c.previous_state["polygon"]).label("before"),
            func.jsonb_array_length(annotation_events.c.new_state["polygon"]).label("after"),
        ).where(
            *PolygonSimplifyRepository._events(project_id, user_id),
            _run == str(run_id),
        )
        if after is not None:
            stmt = stmt.where(annotation_events.c.image_id > after)
        if last is not None:
            stmt = stmt.where(annotation_events.c.image_id <= last)
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    def _events(project_id: int, user_id: UUID):
        return (
            annotation_events.c.event_type == EVENT,
            annotation_events.c.actor_id == user_id,
            annotation_events.c.metadata["project"].astext == str(project_id),
        )

    @staticmethod
    async def last_run(connection: AsyncConnection, project_id: int, user_id: UUID) -> dict | None:
        started = func.min(annotation_events.c.created_at)
        stmt = (
            select(
                _run.label("run_id"), started.label("created_at"), func.count().label("polygons")
            )
            .where(
                *PolygonSimplifyRepository._events(project_id, user_id),
                annotation_events.c.created_at > datetime.now(timezone.utc) - KEPT,
            )
            .group_by(_run)
            .order_by(started.desc())
            .limit(1)
        )
        row = (await connection.execute(stmt)).mappings().first()
        return dict(row) if row else None

    @staticmethod
    async def forget_old(connection: AsyncConnection) -> None:
        await connection.execute(
            delete(annotation_events).where(
                annotation_events.c.event_type == EVENT,
                annotation_events.c.created_at < datetime.now(timezone.utc) - KEPT,
            )
        )

    @staticmethod
    async def images_of_run(
        connection: AsyncConnection,
        project: dict,
        run_id: UUID,
        user_id: UUID,
        with_approved: bool,
        limit: int,
    ) -> list[UUID]:
        stmt = (
            select(annotation_events.c.image_id)
            .distinct()
            .select_from(
                annotation_events.join(images, annotation_events.c.image_id == images.c.id).join(
                    jobs, images.c.job_id == jobs.c.id
                )
            )
            .where(
                *PolygonSimplifyRepository._events(project["id"], user_id),
                _run == str(run_id),
                in_project(project["id"], project.get("_membership")),
            )
            .order_by(annotation_events.c.image_id)
            .limit(limit)
        )
        if not with_approved:
            stmt = stmt.where(jobs.c.status != "approved")
        return list((await connection.execute(stmt)).scalars())

    @staticmethod
    async def count_approved(
        connection: AsyncConnection, project: dict, run_id: UUID, user_id: UUID
    ) -> int:
        """Polygons of the run that are in approved jobs now."""
        stmt = (
            select(func.count())
            .select_from(
                annotation_events.join(images, annotation_events.c.image_id == images.c.id).join(
                    jobs, images.c.job_id == jobs.c.id
                )
            )
            .where(
                *PolygonSimplifyRepository._events(project["id"], user_id),
                _run == str(run_id),
                in_project(project["id"], project.get("_membership")),
                jobs.c.status == "approved",
            )
        )
        return await connection.scalar(stmt)

    @staticmethod
    async def take_events(
        connection: AsyncConnection,
        project_id: int,
        run_id: UUID,
        user_id: UUID,
        image_ids: list[UUID],
    ) -> list[dict]:
        """What the run changed on these images, which is forgotten with this."""
        stmt = (
            delete(annotation_events)
            .where(
                *PolygonSimplifyRepository._events(project_id, user_id),
                _run == str(run_id),
                annotation_events.c.image_id.in_(image_ids),
            )
            .returning(
                annotation_events.c.target_id,
                annotation_events.c.image_id,
                annotation_events.c.previous_state,
                annotation_events.c.new_state,
            )
        )
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def outlines(
        connection: AsyncConnection, image_ids: list[UUID]
    ) -> dict[UUID, list | None]:
        stmt = select(segmentations.c.id, segmentations.c.polygon).where(
            segmentations.c.image_id.in_(image_ids)
        )
        return {row[0]: row[1] for row in await connection.execute(stmt)}
