"""Finds the job images of a set: a list of images out of any tasks and jobs of one project."""

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import ColumnElement, Select, func, select, union_all
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.data_management import shared_images
from app.models.image import images
from app.models.job import jobs
from app.models.task import tasks
from app.repositories.prediction import among
from app.repositories.project_image import IMAGE_ORDER_BY
from app.repositories.project_scope import in_project, is_in_job_or_tasks
from app.repositories.shape_filters import TABLES, Kind, matching_objects
from app.schemas.image_filters import ImageFilterParams

#: As in the gallery, and then by job. An image that is not in the shared pool has no place there and comes last
SET_ORDER_BY = (*IMAGE_ORDER_BY, images.c.job_id, images.c.filename, images.c.id)


class ImageSetRepository:
    """Every method is one or two statements, however many images there are."""

    @staticmethod
    async def _page(
        connection: AsyncConnection, belongs: ColumnElement[bool], limit: int
    ) -> tuple[list[dict], int]:
        """The first job images for which `belongs` holds, and how many there are."""
        total = await connection.scalar(select(func.count()).select_from(images).where(belongs))
        stmt = (
            select(images)
            .select_from(
                images.outerjoin(shared_images, shared_images.c.id == images.c.shared_image_id)
            )
            .where(belongs)
            .order_by(*SET_ORDER_BY)
            .limit(limit)
        )
        rows = (await connection.execute(stmt)).mappings() if total else []
        return [dict(row) for row in rows], total or 0

    @staticmethod
    async def of_filters(
        connection: AsyncConnection,
        project_id: int,
        filters: ImageFilterParams,
        found: Select,
        limit: int,
    ) -> tuple[list[dict], int]:
        """The job images of the shared images in `found`, in the job or the tasks the filters name. When the filters ask something of an object, only those that hold one that meets it."""
        belongs = images.c.shared_image_id.in_(found)
        if matches := matching_objects(project_id, filters):
            holding = union_all(
                *(match.with_only_columns(images.c.id) for match in matches.values())
            ).subquery()
            # The matches are already of the job or the tasks
            belongs = belongs & images.c.id.in_(select(holding.c.id))
        else:
            belongs = belongs & is_in_job_or_tasks(project_id, filters)
        return await ImageSetRepository._page(connection, belongs, limit)

    @staticmethod
    async def of_ids(
        connection: AsyncConnection, project_id: int, job_image_ids: Sequence[UUID], limit: int
    ) -> tuple[list[dict], int]:
        """Those of these job images that are in the project."""
        belongs = among(images.c.id, job_image_ids) & in_project(project_id)
        return await ImageSetRepository._page(connection, belongs, limit)

    @staticmethod
    async def matches(
        connection: AsyncConnection,
        project_id: int,
        filters: ImageFilterParams,
        job_image_ids: Sequence[UUID],
    ) -> list[tuple[UUID, UUID]]:
        """The objects on these job images that meet the filters, each with its job image."""
        wanted = [
            match.where(among(images.c.id, job_image_ids))
            for match in matching_objects(project_id, filters).values()
        ]
        if not wanted or not job_image_ids:
            return []
        found = union_all(*wanted).subquery()
        stmt = select(found.c.job_image, found.c.id).order_by(found.c.id)
        return [tuple(row) for row in await connection.execute(stmt)]

    @staticmethod
    async def places_of_objects(
        connection: AsyncConnection, project_id: int, ids: dict[Kind, Sequence[UUID]]
    ) -> list[tuple[UUID, UUID]]:
        """Those of these boxes and polygons that are in the project, each with its job image."""
        found = union_all(
            *(
                select(images.c.id.label("job_image"), table.c.id)
                .select_from(table.join(images, table.c.image_id == images.c.id))
                .where(among(table.c.id, ids.get(kind, ())), in_project(project_id))
                for kind, table in TABLES.items()
            )
        ).subquery()
        stmt = select(found.c.job_image, found.c.id).order_by(found.c.id)
        return [tuple(row) for row in await connection.execute(stmt)]

    @staticmethod
    async def count_without_job(connection: AsyncConnection, project_id: int, found: Select) -> int:
        """How many of these shared images are in no job of the project."""
        every = found.subquery()
        placed = (
            select(images.c.id)
            .where(images.c.shared_image_id == every.c.id, in_project(project_id))
            .correlate(every)
        )
        stmt = select(func.count()).select_from(every).where(~placed.exists())
        return await connection.scalar(stmt) or 0

    @staticmethod
    async def jobs_of(connection: AsyncConnection, job_ids: set[int]) -> list[dict]:
        stmt = (
            select(
                jobs.c.id,
                jobs.c.sequence_number,
                jobs.c.status,
                jobs.c.is_archived,
                jobs.c.task_id,
                tasks.c.name.label("task_name"),
            )
            .select_from(jobs.join(tasks, jobs.c.task_id == tasks.c.id))
            .where(jobs.c.id.in_(job_ids))
            .order_by(tasks.c.id, jobs.c.sequence_number, jobs.c.id)
        )
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]
