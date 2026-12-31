"""Repository layer for how many annotations were made when."""

from collections.abc import Collection, Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    ARRAY,
    DateTime,
    Integer,
    Row,
    and_,
    any_,
    func,
    literal,
    or_,
    select,
    union_all,
)
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.annotation import detections, image_tags, keypoints, segmentations
from app.models.image import images
from app.models.job import jobs
from app.models.task import tasks


class AnnotationActivityRepository:
    @staticmethod
    async def jobs_changed_since(
        connection: AsyncConnection, project_ids: Collection[int], since: datetime
    ) -> list[Row]:
        """The id, task, project and assignee of the jobs in these projects that can have annotations from after `since`, because every save changes its job. Jobs of archived tasks are left out."""
        stmt = (
            select(jobs.c.id, jobs.c.task_id, tasks.c.project_id, jobs.c.assignee_id)
            .join(tasks, tasks.c.id == jobs.c.task_id)
            .where(
                tasks.c.project_id.in_(project_ids),
                tasks.c.is_archived.is_(False),
                jobs.c.updated_at >= since,
            )
        )
        return list(await connection.execute(stmt))

    @staticmethod
    async def count_by_period(
        connection: AsyncConnection,
        job_ids: list[int],
        assigned_ids: list[int],
        edges: Sequence[datetime],
        user_id: UUID,
    ) -> list[Row]:
        """How many annotations in these jobs were made between one of the `edges` and the next, by this user (`mine`) and in all (`total`). A `period` counts from 1, comes once for each kind of annotation, and is missing where there are none.

        Annotations without an author count as this user's in the jobs of `assigned_ids`.

        Imported annotations are left out: those that say so in `source`, and those as old as their image. An import from CVAT writes both in one transaction, which gives them the same time, and nobody can annotate an image that fast.
        """
        starts = literal(list(edges[:-1]), ARRAY(DateTime(timezone=True)))
        is_assigned = images.c.job_id == any_(literal(assigned_ids, ARRAY(Integer)))
        parts = [
            select(
                func.width_bucket(table.c.created_at, starts).label("period"),
                func.count().label("total"),
                func.count()
                .filter(
                    or_(
                        table.c.created_by == user_id,
                        and_(table.c.created_by.is_(None), is_assigned),
                    )
                )
                .label("mine"),
            )
            .join(images, images.c.id == table.c.image_id)
            .where(
                images.c.job_id == any_(literal(job_ids, ARRAY(Integer))),
                table.c.created_at >= edges[0],
                table.c.created_at < edges[-1],
                table.c.created_at != images.c.created_at,
                table.c.source != "import",
            )
            .group_by("period")
            for table in (detections, segmentations, keypoints, image_tags)
        ]
        return list(await connection.execute(union_all(*parts)))
