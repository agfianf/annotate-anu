"""Finds the boxes and polygons that nobody measured yet, and saves what their pixels measure."""

from collections.abc import Collection, Sequence
from uuid import UUID

from sqlalchemy import func, literal_column, select, union_all
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.image import images
from app.repositories.object_crop import with_shape
from app.repositories.project_scope import in_project
from app.repositories.shape_filters import HAS_PLACE, MEASURES, TABLES, Kind


def _is_waiting(kind: Kind):
    table, measures = TABLES[kind], MEASURES[kind]
    return ~select(measures.c.object_id).where(measures.c.object_id == table.c.id).exists()


class ObjectMeasuresRepository:
    @staticmethod
    async def waiting(connection: AsyncConnection, project_id: int) -> list[tuple[UUID, int]]:
        """The images with objects that were not measured, and how many of them each has."""
        each = union_all(
            *(
                select(images.c.shared_image_id.label("image"))
                .select_from(table.join(images, table.c.image_id == images.c.id))
                .where(_is_waiting(kind), HAS_PLACE[kind], in_project(project_id))
                for kind, table in TABLES.items()
            )
        ).subquery()
        stmt = select(each.c.image, func.count()).group_by(each.c.image).order_by(each.c.image)
        return [(image, count) for image, count in await connection.execute(stmt)]

    @staticmethod
    async def waiting_on(
        connection: AsyncConnection, project_id: int, image_ids: Collection[UUID]
    ) -> list[dict]:
        """The objects on these images that were not measured, with their shape, the file of their image, and the `version` of their row."""
        rows = []
        for kind, table in TABLES.items():
            stmt = (
                with_shape(kind, _is_waiting(kind))
                .add_columns(literal_column(f"{table.name}.xmin::text").label("version"))
                .where(images.c.shared_image_id.in_(image_ids), in_project(project_id))
            )
            rows += [dict(row) for row in (await connection.execute(stmt)).mappings()]
        return rows

    @staticmethod
    async def save(
        connection: AsyncConnection, kind: Kind, found: Sequence[tuple[dict, dict]]
    ) -> int:
        """Save the measures of objects from `waiting_on`. Returns how many were saved.

        An object that somebody changed meanwhile is left out, and so is one that is being changed: the numbers would be those of its old place. It is still waiting, so the next look finds it.
        """
        if not found:
            return 0
        table, measures = TABLES[kind], MEASURES[kind]
        version = literal_column(f"{table.name}.xmin::text")
        same = await connection.execute(
            select(table.c.id, version)
            .where(table.c.id.in_([row["id"] for row, _ in found]))
            .order_by(table.c.id)
            # Until the commit nobody can change them. Without waiting for a lock, this never stands in the way of somebody who annotates
            .with_for_update(read=True, skip_locked=True)
        )
        unchanged = {(id_, number) for id_, number in same}
        values = [
            {"object_id": row["id"], **numbers}
            for row, numbers in found
            if (row["id"], row["version"]) in unchanged
        ]
        # In parts, because a statement has at most 32,767 values
        for start in range(0, len(values), 1000):
            stmt = insert(measures).values(values[start : start + 1000])
            await connection.execute(stmt.on_conflict_do_nothing())
        return len(values)
