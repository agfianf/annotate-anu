"""How many objects a project has, of which label, how large, from where, and how they lie together on its images."""

from uuid import UUID

from sqlalchemy import (
    REAL,
    ColumnElement,
    Row,
    case,
    cast,
    func,
    literal_column,
    or_,
    select,
    union_all,
)
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.image import images
from app.models.project import labels
from app.repositories.prediction import LABEL_TABLES
from app.repositories.project_look import AREA, open_jobs

SOURCES = ("people", "model", "imported")


def _source(table) -> ColumnElement[str]:
    """Where an object came from: `imported` as in `AnnotationActivityRepository`, where one as old as its image came with it."""
    return case(
        (table.c.source.startswith("model:"), "model"),
        (or_(table.c.source == "import", table.c.created_at == images.c.created_at), "imported"),
        else_="people",
    )


def _objects(project_id: int, *columns_of):
    """The boxes and outlines of a project with what each of `columns_of` makes of the name of their table. A picture that is in two jobs has the objects of both, each on its own image."""
    own_labels = select(labels.c.id).where(labels.c.project_id == project_id)
    return union_all(
        *(
            select(table.c.image_id, table.c.label_id, *(of(name) for of in columns_of))
            .join(images, images.c.id == table.c.image_id)
            # Nothing keeps the shapes in a project to its own labels
            .where(images.c.job_id.in_(open_jobs(project_id)), table.c.label_id.in_(own_labels))
            for name, table in LABEL_TABLES.items()
        )
    ).subquery("object")


class ProjectObjectsRepository:
    @staticmethod
    async def by_label(connection: AsyncConnection, project_id: int) -> dict[UUID, Row]:
        """For each label in use how many objects of each source there are, the side of every one whose size is known, and the image that every one is on, as a number.

        The rest is worked out from these lists, because sorting and grouping the objects a few times here takes three times as long as reading them once.
        """
        row = _objects(
            project_id,
            lambda name: cast(func.sqrt(AREA[name]), REAL).label("side"),
            lambda name: _source(LABEL_TABLES[name]).label("source"),
        ).c
        stmt = select(
            row.label_id,
            *(func.count().filter(row.source == source).label(source) for source in SOURCES),
            func.array_agg(row.side).filter(row.side.is_not(None)).label("sides"),
            # 64 bits, so two images with the same number are as good as impossible
            func.array_agg(func.uuid_hash_extended(row.image_id, literal_column("0"))).label("on"),
        ).group_by(row.label_id)
        return {row.label_id: row for row in await connection.execute(stmt)}
