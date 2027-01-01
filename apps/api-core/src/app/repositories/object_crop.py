"""Reads single boxes and polygons with what is needed to cut them out of their image."""

from collections.abc import Collection
from uuid import UUID

from sqlalchemy import ColumnElement, Select, cast, func, literal, or_, select, true, union_all
from sqlalchemy.dialects.postgresql import JSONPATH
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.annotation import detections, segmentations
from app.models.data_management import shared_images
from app.models.image import images
from app.models.project import labels
from app.repositories.project_image import ProjectImageRepository
from app.repositories.project_scope import in_project
from app.repositories.shape_filters import TABLES, Kind, kinds_needed, shapes
from app.schemas.image_filters import ImageFilterParams

#: The advisory lock of the worker that cuts objects ahead of time
WORK_LOCK = 7_301_231

_box, _polygon = detections.c, segmentations.c
_CORNERS = ("x_min", "y_min", "x_max", "y_max")
_SHAPE = {
    "box": [*(_box[name] for name in _CORNERS), _box.rotation, literal(None).label("polygon")],
    "polygon": [
        *(_polygon[f"bbox_{name}"].label(name) for name in _CORNERS),
        literal(None).label("rotation"),
        _polygon.polygon,
    ],
}

#: A mask can be stored without an outline, and then nothing says where it is. The outline is looked into only when there is no box.
_HAS_PLACE = {
    "box": true(),
    "polygon": or_(
        _polygon.bbox_x_min.isnot(None),
        # The second number of a point, also when the outline is wrapped in a list of its own
        func.jsonb_path_exists(
            _polygon.polygon, cast('$[*][1] ? (@.type() == "number")', JSONPATH)
        ),
    ),
}


def _with_shape(kind: Kind, condition: ColumnElement[bool]) -> Select:
    """Objects of one kind, with their shape and the file and the size of their image."""
    table = TABLES[kind]
    return (
        select(
            literal(kind).label("kind"),
            table.c.id,
            table.c.label_id,
            table.c.confidence,
            labels.c.name.label("label_name"),
            labels.c.color.label("label_color"),
            images.c.id.label("job_image_id"),
            shared_images.c.id.label("image_id"),
            shared_images.c.filename,
            shared_images.c.file_path,
            shared_images.c.width.label("image_width"),
            shared_images.c.height.label("image_height"),
            *_SHAPE[kind],
        )
        .select_from(
            table.join(images, table.c.image_id == images.c.id)
            .join(shared_images, shared_images.c.id == images.c.shared_image_id)
            .outerjoin(labels, labels.c.id == table.c.label_id)
        )
        .where(condition, _HAS_PLACE[kind])
    )


def _matching(project_id: int, filters: ImageFilterParams):
    """The objects that Explore lists: those the filters ask for, on the images the gallery finds.

    A filter about boxes alone, such as their size, lists no polygons, and one about polygons no boxes. Without `labels`, the labels that have to appear together are the ones of interest.
    """
    if filters.labels_together and not filters.labels:
        together = [str(label) for label in filters.labels_together]
        wanted = filters.model_copy(update={"labels": together})
    else:
        wanted = filters
    found = ProjectImageRepository.filtered_image_ids_subquery(project_id, filters).cte("found")
    return union_all(
        *(
            shapes(
                kind,
                project_id,
                wanted,
                shared_images.c.filename,
                literal(kind).label("kind"),
                TABLES[kind].c.id,
            ).where(images.c.shared_image_id.in_(select(found.c.id)), _HAS_PLACE[kind])
            for kind in kinds_needed(filters) or TABLES
        )
    ).subquery("objects")


class ObjectCropRepository:
    @staticmethod
    async def page(
        connection: AsyncConnection,
        project_id: int,
        filters: ImageFilterParams,
        page: int,
        page_size: int,
    ) -> tuple[list[dict], int, int]:
        """One page of objects, how many there are, and on how many images."""
        objects = _matching(project_id, filters).c
        total, image_total = (
            await connection.execute(select(func.count(), func.count(objects.image.distinct())))
        ).one()
        # Without the shapes, which are most of the data: they are read for the page alone
        chosen = await connection.execute(
            select(objects.kind, objects.id)
            # As in the gallery, and then by something that no edit changes
            .order_by(objects.filename, objects.image, objects.kind, objects.id)
            .limit(page_size)
            .offset((page - 1) * page_size)
        )
        order = [(kind, id_) for kind, id_ in chosen]
        rows = await ObjectCropRepository.by_id(connection, project_id, order)
        return [rows[key] for key in order if key in rows], total, image_total

    @staticmethod
    async def by_id(
        connection: AsyncConnection, project_id: int, keys: Collection[tuple[Kind, UUID]]
    ) -> dict[tuple[Kind, UUID], dict]:
        """Objects of this project by kind and id. One of another project is left out, like one that does not exist."""
        rows = {}
        for kind, table in TABLES.items():
            if ids := [id_ for of_kind, id_ in keys if of_kind == kind]:
                stmt = _with_shape(kind, table.c.id.in_(ids)).where(in_project(project_id))
                for row in (await connection.execute(stmt)).mappings():
                    rows[kind, row["id"]] = dict(row)
        return rows

    @staticmethod
    async def of_job(
        connection: AsyncConnection, job_id: int, after: UUID | None, limit: int
    ) -> tuple[list[dict], UUID | None]:
        """The objects on the next images of a job, and the last of these images; None when there are no more."""
        stmt = select(images.c.id).where(images.c.job_id == job_id)
        if after:
            stmt = stmt.where(images.c.id > after)
        stmt = stmt.order_by(images.c.id).limit(limit)
        ids = list((await connection.execute(stmt)).scalars())
        if not ids:
            return [], None
        rows = []
        for kind, table in TABLES.items():
            found = await connection.execute(_with_shape(kind, table.c.image_id.in_(ids)))
            rows += [dict(row) for row in found.mappings()]
        return rows, ids[-1]

    @staticmethod
    async def take_lock(connection: AsyncConnection) -> bool:
        return (await connection.execute(select(func.pg_try_advisory_lock(WORK_LOCK)))).scalar_one()

    @staticmethod
    async def give_lock_back(connection: AsyncConnection) -> None:
        await connection.execute(select(func.pg_advisory_unlock(WORK_LOCK)))
