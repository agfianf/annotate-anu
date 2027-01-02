"""Tells quickly which approved images are surely still as they are in a version.

Comparing them all means putting every label into words again, which takes seconds on a large project. Nearly all of them were not touched since, and that can be seen from the times and the number of their labels.
"""

from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import Row, and_, case, delete, func, literal, or_, select, union_all
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.annotation import detections, image_tags, segmentations
from app.models.dataset_version import dataset_version_images
from app.repositories.dataset_version import _picked
from app.repositories.prediction import among

#: A change can be seen so long after the time it carries, at most
SLOW_SAVE = timedelta(minutes=1)


class VersionsNowRepository:
    """Works on the images of `DatasetVersionRepository.pick`, in the same transaction."""

    @staticmethod
    async def touched(
        connection: AsyncConnection, version_id: UUID, frozen_at: datetime | None
    ) -> list[Row]:
        """The picked images that are not surely the same as in the version, with their file, and whether they are `known` to it. Without a time none is sure."""
        # What `DatasetVersionRepository` puts into a version. When an outline is no list after all, the number differs and the image is compared
        parts = [
            (detections, detections.c.updated_at, literal(False), literal(True)),
            (
                segmentations,
                segmentations.c.updated_at,
                # A review of the quality gives another label without noting when
                segmentations.c.qc_original_label_id.is_not(None),
                segmentations.c.polygon.is_not(None),
            ),
            # Nothing says when a tag changed
            (image_tags, image_tags.c.created_at, literal(True), literal(True)),
        ]
        label = union_all(
            *(
                select(
                    table.c.image_id,
                    func.greatest(changed_at, table.c.created_at).label("at"),
                    is_unsure.label("is_unsure"),
                )
                .join(_picked, _picked.c.source_id == table.c.image_id)
                .where(is_counted)
                for table, changed_at, is_unsure, is_counted in parts
            )
        ).subquery()
        on_image = (
            select(
                label.c.image_id,
                func.count().label("labels"),
                func.max(label.c.at).label("at"),
                func.bool_or(label.c.is_unsure).label("is_unsure"),
            )
            .group_by(label.c.image_id)
            .subquery()
        )
        before = dataset_version_images.c
        is_same = and_(
            before.job_id == _picked.c.job_id,
            before.split == _picked.c.split,
            before.label_count == func.coalesce(on_image.c.labels, 0),
            or_(
                on_image.c.labels.is_(None),
                and_(~on_image.c.is_unsure, on_image.c.at < frozen_at - SLOW_SAVE),
            )
            if frozen_at
            else literal(False),
        )
        stmt = (
            select(
                _picked.c.image_id,
                _picked.c.file_path,
                before.image_id.is_not(None).label("known"),
            )
            .select_from(
                _picked.outerjoin(
                    dataset_version_images,
                    and_(before.version_id == version_id, before.image_id == _picked.c.image_id),
                ).outerjoin(on_image, on_image.c.image_id == _picked.c.source_id)
            )
            .where(case((is_same, False), else_=True))
        )
        return list(await connection.execute(stmt))

    @staticmethod
    async def keep(connection: AsyncConnection, image_ids: list[UUID]) -> None:
        """Leave only these picked images."""
        await connection.execute(delete(_picked).where(~among(_picked.c.image_id, image_ids)))

    @staticmethod
    async def count_images(connection: AsyncConnection, version_id: UUID) -> int:
        rows = dataset_version_images.c
        stmt = select(func.count()).where(rows.version_id == version_id)
        return (await connection.execute(stmt)).scalar_one()
