"""Repository layer for the overview of a project: saved boards, private notes, and who worked when."""

from collections.abc import Collection, Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    ARRAY,
    ColumnElement,
    DateTime,
    Integer,
    Row,
    RowMapping,
    Subquery,
    Table,
    any_,
    delete,
    func,
    literal,
    or_,
    select,
    union_all,
)
from sqlalchemy.dialects.postgresql import distinct_on, insert
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.activity import annotation_work
from app.models.annotation import detections, image_tags, keypoints, segmentations
from app.models.export import saved_filters
from app.models.image import images
from app.models.job import jobs
from app.models.overview import project_boards, project_notes
from app.models.task import tasks
from app.models.user import users
from app.repositories.project_scope import project_jobs

_KINDS = (detections, segmentations, keypoints, image_tags)


def _is_imported(table: Table) -> ColumnElement[bool]:
    """As in `AnnotationActivityRepository.count_by_period`: it says so, or it is as old as its image, which only an import from CVAT can do."""
    return or_(table.c.source == "import", table.c.created_at == images.c.created_at)


def _moments(values: Sequence[datetime]) -> ColumnElement:
    return literal(list(values), ARRAY(DateTime(timezone=True)))


class BoardRepository:
    @staticmethod
    async def first(
        connection: AsyncConnection, project_id: int, user_id: UUID, role: str
    ) -> RowMapping | None:
        """The board of this user, else the one where everybody with this role starts."""
        stmt = (
            select(project_boards.c.panels, project_boards.c.user_id)
            .where(
                project_boards.c.project_id == project_id,
                or_(project_boards.c.user_id == user_id, project_boards.c.role == role),
            )
            .order_by(project_boards.c.user_id.is_(None))
            .limit(1)
        )
        return (await connection.execute(stmt)).mappings().first()

    @staticmethod
    async def _save(
        connection: AsyncConnection, constraint: str, rows: list[dict], **values
    ) -> None:
        """Two tabs can save the same board at once. The later one wins."""
        stmt = insert(project_boards).values([row | values for row in rows])
        await connection.execute(
            stmt.on_conflict_do_update(
                constraint=constraint,
                set_={
                    "panels": stmt.excluded.panels,
                    "updated_by": stmt.excluded.updated_by,
                    "updated_at": func.now(),
                },
            )
        )

    @staticmethod
    async def save_own(
        connection: AsyncConnection, project_id: int, user_id: UUID, panels: list[dict]
    ) -> None:
        await BoardRepository._save(
            connection,
            "uq_project_boards_user",
            [{"user_id": user_id}],
            project_id=project_id,
            panels=panels,
            updated_by=user_id,
        )

    @staticmethod
    async def save_for_roles(
        connection: AsyncConnection,
        project_id: int,
        roles: Collection[str],
        panels: list[dict],
        saved_by: UUID,
    ) -> None:
        await BoardRepository._save(
            connection,
            "uq_project_boards_role",
            # Always in the same order, so that two who save at once do not wait for each other for ever
            [{"role": role} for role in sorted(roles)],
            project_id=project_id,
            panels=panels,
            updated_by=saved_by,
        )

    @staticmethod
    async def delete_own(connection: AsyncConnection, project_id: int, user_id: UUID) -> None:
        await connection.execute(
            delete(project_boards).where(
                project_boards.c.project_id == project_id, project_boards.c.user_id == user_id
            )
        )

    @staticmethod
    async def count_filters(
        connection: AsyncConnection, project_id: int, filter_ids: Collection[UUID]
    ) -> int:
        """How many of these are saved filters of the project."""
        stmt = (
            select(func.count())
            .select_from(saved_filters)
            .where(saved_filters.c.project_id == project_id, saved_filters.c.id.in_(filter_ids))
        )
        return await connection.scalar(stmt) or 0


class NoteRepository:
    """Every query names the user, because nobody else may ever read a note."""

    @staticmethod
    async def read(connection: AsyncConnection, project_id: int, user_id: UUID) -> str | None:
        return await connection.scalar(
            select(project_notes.c.body).where(
                project_notes.c.project_id == project_id, project_notes.c.user_id == user_id
            )
        )

    @staticmethod
    async def save(connection: AsyncConnection, project_id: int, user_id: UUID, body: str) -> None:
        stmt = insert(project_notes).values(project_id=project_id, user_id=user_id, body=body)
        await connection.execute(
            stmt.on_conflict_do_update(
                index_elements=[project_notes.c.project_id, project_notes.c.user_id],
                set_={"body": stmt.excluded.body, "updated_at": func.now()},
            )
        )

    @staticmethod
    async def delete(connection: AsyncConnection, project_id: int, user_id: UUID) -> None:
        await connection.execute(
            delete(project_notes).where(
                project_notes.c.project_id == project_id, project_notes.c.user_id == user_id
            )
        )


class WorkRepository:
    @staticmethod
    async def list_jobs(
        connection: AsyncConnection, project_id: int, membership: dict | None
    ) -> list[RowMapping]:
        """The jobs of the project that are not archived, with a `membership` only those that this member may open, each with the name of its assignee."""
        stmt = (
            select(jobs, users.c.username, users.c.full_name)
            .outerjoin(users, users.c.id == jobs.c.assignee_id)
            .where(
                jobs.c.id.in_(project_jobs(project_id, membership)),
                jobs.c.is_archived.is_(False),
            )
            .order_by(jobs.c.sequence_number, jobs.c.id)
        )
        return list((await connection.execute(stmt)).mappings())

    @staticmethod
    def _last_by(column: ColumnElement, project_id: int) -> Subquery:
        """The newest work in the project for each value of this column."""
        return (
            select(annotation_work.c.user_id, annotation_work.c.job_id, annotation_work.c.last_at)
            .ext(distinct_on(column))
            .where(annotation_work.c.project_id == project_id, column.is_not(None))
            .order_by(column, annotation_work.c.last_at.desc())
            .subquery()
        )

    @staticmethod
    async def last_by_job(connection: AsyncConnection, project_id: int) -> dict[int, RowMapping]:
        """When somebody last saved annotations in each job, and who. Without a user when that account was deleted."""
        last = WorkRepository._last_by(annotation_work.c.job_id, project_id)
        stmt = select(last, users.c.username, users.c.full_name).outerjoin(
            users, users.c.id == last.c.user_id
        )
        return {row["job_id"]: row for row in (await connection.execute(stmt)).mappings()}

    @staticmethod
    async def last_by_person(
        connection: AsyncConnection, project_id: int
    ) -> dict[UUID, RowMapping]:
        """When each person last saved annotations in the project, and in which job."""
        last = WorkRepository._last_by(annotation_work.c.user_id, project_id)
        stmt = select(last, jobs.c.task_id, tasks.c.name.label("task_name")).select_from(
            last.join(jobs, jobs.c.id == last.c.job_id).join(tasks, tasks.c.id == jobs.c.task_id)
        )
        return {row["user_id"]: row for row in (await connection.execute(stmt)).mappings()}

    @staticmethod
    async def count_by_person(
        connection: AsyncConnection, job_ids: list[int], edges: Sequence[datetime]
    ) -> list[Row]:
        """How many annotations each person made in these jobs between one of the `edges` and the next. A `period` counts from 1, comes once for each kind of annotation, and is missing where there are none.

        Imported ones are left out, and those a model made without anybody accepting them. The others without an author are older than the column, and come with `created_by` as null: somebody made them, and nobody knows who.
        """
        parts = [
            select(
                func.width_bucket(table.c.created_at, _moments(edges[:-1])).label("period"),
                table.c.created_by,
                func.count().label("objects"),
            )
            .join(images, images.c.id == table.c.image_id)
            .where(
                images.c.job_id == any_(literal(job_ids, ARRAY(Integer))),
                table.c.created_at >= edges[0],
                table.c.created_at < edges[-1],
                ~_is_imported(table),
                or_(table.c.created_by.is_not(None), ~table.c.source.startswith("model:")),
            )
            .group_by("period", table.c.created_by)
            for table in _KINDS
        ]
        return list(await connection.execute(union_all(*parts)))

    @staticmethod
    async def count_by_first_annotation(
        connection: AsyncConnection, project_id: int, starts: Sequence[datetime]
    ) -> list[Row]:
        """How many images of the project were annotated since which of the `starts`, going by the oldest annotation that is still on them, and how many of these were not imported (`by_people`).

        `period` is 0 before the first start, and null for images without annotations. Images of archived tasks are left out, those of archived jobs are not, as in the counts of tasks.
        """
        counted = project_jobs(project_id).where(tasks.c.is_archived.is_(False))
        # Each kind is counted down to one row an image before they meet, which is quicker than all annotations at once
        kinds = union_all(
            *(
                select(
                    table.c.image_id,
                    func.min(table.c.created_at).label("first"),
                    func.min(table.c.created_at).filter(~_is_imported(table)).label("by_people"),
                )
                .join(images, images.c.id == table.c.image_id)
                .where(images.c.job_id.in_(counted))
                .group_by(table.c.image_id)
                for table in _KINDS
            )
        ).subquery()
        firsts = (
            select(
                images.c.id,
                func.min(kinds.c.first).label("first"),
                func.min(kinds.c.by_people).label("by_people"),
            )
            .outerjoin(kinds, kinds.c.image_id == images.c.id)
            .where(images.c.job_id.in_(counted))
            .group_by(images.c.id)
            .subquery()
        )
        period = func.width_bucket(firsts.c.first, _moments(starts)).label("period")
        stmt = select(
            period,
            func.count().label("images"),
            func.count().filter(firsts.c.first == firsts.c.by_people).label("by_people"),
        ).group_by(period)
        return list(await connection.execute(stmt))
