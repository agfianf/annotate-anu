"""Repository layer for the pictures that lists show of a project, task or job."""

from collections import defaultdict
from collections.abc import Collection

from sqlalchemy import ARRAY, Integer, Row, Select, case, func, literal, select, true
from sqlalchemy.dialects.postgresql import array
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.data_management import project_images, shared_images
from app.models.image import images
from app.models.project import projects
from app.repositories.project_image import IMAGE_ORDER_BY

#: What a preview shows of a picture in the shared pool
PICTURE = (
    shared_images.c.id,
    shared_images.c.filename,
    shared_images.c.file_path,
    shared_images.c.width,
    shared_images.c.height,
)


async def _by_owner(connection: AsyncConnection, stmt: Select) -> dict[int, list[Row]]:
    pictures = defaultdict(list)
    for row in await connection.execute(stmt):
        pictures[row.owner_id].append(row)
    return pictures


class PreviewRepository:
    """The first pictures of many projects, tasks or jobs at once, by the id they were asked for."""

    @staticmethod
    async def of_jobs(
        connection: AsyncConnection, owner_by_job: dict[int, int], limit: int
    ) -> dict[int, list[Row]]:
        """At most `limit` different pictures for each owner, from the jobs that count for it: annotated ones first, then by the order of the jobs and in the job.

        Job images that are not in the shared pool are left out. They have no id there, and nothing tells whether a file belongs to them.
        """
        if not owner_by_job:
            return {}
        job = (
            func.unnest(
                literal(list(owner_by_job), ARRAY(Integer)),
                literal(list(owner_by_job.values()), ARRAY(Integer)),
            )
            .table_valued("id", "owner_id", with_ordinality="position")
            .render_derived()
        )
        # The first ones of each job are enough to find the first ones of its owner. A picture that is there twice counts once, in the better of its places.
        place = func.min(
            array([case((images.c.is_annotated, 0), else_=1), images.c.sequence_number]),
            type_=ARRAY(Integer),
        )
        first = (
            select(images.c.shared_image_id, place.label("place"))
            .where(images.c.job_id == job.c.id, images.c.shared_image_id.is_not(None))
            .group_by(images.c.shared_image_id)
            .order_by(place)
            .limit(limit)
            .lateral()
        )
        place = func.min(array([first.c.place[1], job.c.position, first.c.place[2]]))
        ranked = (
            select(
                job.c.owner_id,
                first.c.shared_image_id,
                func.row_number()
                .over(partition_by=job.c.owner_id, order_by=place)
                .label("position"),
            )
            .select_from(job.join(first, true()))
            .group_by(job.c.owner_id, first.c.shared_image_id)
            .subquery()
        )
        stmt = (
            select(ranked.c.owner_id, *PICTURE)
            .join(shared_images, shared_images.c.id == ranked.c.shared_image_id)
            .where(ranked.c.position <= limit)
            .order_by(ranked.c.owner_id, ranked.c.position)
        )
        return await _by_owner(connection, stmt)

    @staticmethod
    async def of_pools(
        connection: AsyncConnection, project_ids: Collection[int], limit: int
    ) -> dict[int, list[Row]]:
        """The first `limit` pictures in the pool of each of these projects that is not archived, in gallery order."""
        if not project_ids:
            return {}
        first = (
            select(*PICTURE)
            .join(project_images, project_images.c.shared_image_id == shared_images.c.id)
            .where(project_images.c.project_id == projects.c.id)
            .order_by(*IMAGE_ORDER_BY)
            .limit(limit)
            .lateral()
        )
        stmt = (
            select(projects.c.id.label("owner_id"), *first.c)
            .select_from(projects.join(first, true()))
            .where(projects.c.id.in_(project_ids), projects.c.is_archived.is_(False))
            .order_by(projects.c.id, first.c.filename, first.c.id)
        )
        return await _by_owner(connection, stmt)
