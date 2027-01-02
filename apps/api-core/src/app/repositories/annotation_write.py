"""Scoped, batched annotation writes and status queries."""

from datetime import datetime, timezone
from itertools import groupby
from uuid import UUID

from sqlalchemy import cast, column, delete, insert, or_, select, update, values
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.annotation import detections, image_tags, keypoints, segmentations
from app.models.image import images
from app.models.project import labels

TABLES = {
    "tags": image_tags,
    "detections": detections,
    "segmentations": segmentations,
    "keypoints": keypoints,
}


#: Attribute naming one attempt to create an annotation. A client whose answer got lost sends the same create again with the same key, and gets the row stored the first time instead of a second one. The front-end ID cannot serve for this: older data has several annotations sharing one.
CREATE_KEY = "createKey"


def with_box(kind: str, values: dict) -> dict:
    """The values to store, with the box around an outline whenever its polygon is written.

    Box exports, the Explore overlay, the position heatmap and QC crops read the box instead of the polygon, so an outline without one is missing from all of them.
    """
    if kind != "segmentations" or "polygon" not in values:
        return values
    points = [point for point in values["polygon"] or [] if len(point) >= 2]
    xs, ys = [point[0] for point in points], [point[1] for point in points]
    return {
        **values,
        "bbox_x_min": min(xs, default=None),
        "bbox_y_min": min(ys, default=None),
        "bbox_x_max": max(xs, default=None),
        "bbox_y_max": max(ys, default=None),
    }


class AnnotationWriteRepository:
    @staticmethod
    async def labels_in_project(connection, project_id: int, label_ids: set[UUID]) -> set[UUID]:
        if not label_ids:
            return set()
        result = await connection.execute(
            select(labels.c.id).where(labels.c.project_id == project_id, labels.c.id.in_(label_ids))
        )
        return set(result.scalars())

    @staticmethod
    async def create_many(connection, kind: str, image_id: UUID, items: list[dict]) -> list[dict]:
        table = TABLES[kind]
        created = []
        items = [with_box(kind, item) for item in items]
        # Consecutive groups preserve input order and omitted-column defaults.
        for _, group in groupby(items, key=lambda item: tuple(sorted(item))):
            rows = list(group)
            for start in range(0, len(rows), 500):
                stmt = (
                    insert(table)
                    .values([{**item, "image_id": image_id} for item in rows[start : start + 500]])
                    .returning(table)
                )
                result = await connection.execute(stmt)
                created.extend(dict(row) for row in result.mappings())
        return created

    @staticmethod
    async def ids_by_create_key(
        connection, kind: str, image_id: UUID, keys: set[str]
    ) -> dict[str, UUID]:
        """The rows of this image that were stored with one of these keys, see :data:`CREATE_KEY`."""
        table = TABLES[kind]
        if not keys or "attributes" not in table.c:
            return {}
        key = table.c.attributes[CREATE_KEY].astext
        stmt = select(key, table.c.id).where(table.c.image_id == image_id, key.in_(keys))
        return {row[0]: row[1] for row in await connection.execute(stmt)}

    @staticmethod
    async def update_many(
        connection, kind: str, image_id: UUID, changes: dict[UUID, dict]
    ) -> tuple[list[dict], int]:
        """Write these values to the annotations with these IDs, in one statement for all that change the same columns. Returns the rows found on the image, in no particular order, and how many of them were different before: a save that is sent again changes nothing."""
        table = TABLES[kind]
        old = table.alias("old")
        now = {"updated_at": datetime.now(timezone.utc)} if "updated_at" in table.c else {}
        alike: dict[tuple[str, ...], list[tuple]] = {}
        for item_id, data in changes.items():
            data = with_box(kind, data)
            names = tuple(sorted(data))
            alike.setdefault(names, []).append((item_id, *(data[name] for name in names)))
        updated, different = [], 0
        for names, rows in alike.items():
            # A statement takes at most 32,767 parameters
            for start in range(0, len(rows), 500):
                new = values(
                    *(column(name, table.c[name].type) for name in ("id", *names)), name="new"
                ).data(rows[start : start + 500])
                # A column that is NULL in every row counts as text without the cast
                written = {name: cast(new.c[name], table.c[name].type) for name in names}
                is_different = or_(
                    *(old.c[name].is_distinct_from(value) for name, value in written.items())
                )
                result = await connection.execute(
                    update(table)
                    .where(
                        table.c.id == new.c.id, table.c.image_id == image_id, old.c.id == table.c.id
                    )
                    .values(written | now)
                    .returning(table, is_different.label("is_different"))
                )
                for row in map(dict, result.mappings()):
                    different += row.pop("is_different")
                    updated.append(row)
        return updated, different

    @staticmethod
    async def delete_many(connection, kind: str, image_id: UUID, ids: list[UUID]) -> int:
        table = TABLES[kind]
        count = 0
        for start in range(0, len(ids), 10000):
            result = await connection.execute(
                delete(table).where(
                    table.c.image_id == image_id, table.c.id.in_(ids[start : start + 10000])
                )
            )
            count += result.rowcount
        return count

    @staticmethod
    async def refresh_image_status(connection: AsyncConnection, image_ids: list[UUID]) -> None:
        has_annotations = or_(
            *[
                select(table.c.id).where(table.c.image_id == images.c.id).exists()
                for table in TABLES.values()
            ]
        )
        for start in range(0, len(image_ids), 10000):
            await connection.execute(
                update(images)
                .where(images.c.id.in_(image_ids[start : start + 10000]))
                .values(is_annotated=has_annotations)
            )
