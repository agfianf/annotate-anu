"""Repository layer for who did what in a project: entries in `project_activity`, and work on annotations added up in `annotation_work`."""

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    ARRAY,
    ColumnElement,
    DateTime,
    Integer,
    RowMapping,
    String,
    Table,
    Uuid,
    and_,
    case,
    cast,
    delete,
    func,
    insert,
    literal,
    or_,
    select,
    tuple_,
    union_all,
)
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.activity import annotation_work, project_activity
from app.models.dataset_version import dataset_versions
from app.models.export import exports
from app.models.image_set import image_sets
from app.models.job import jobs
from app.models.project import labels, project_members
from app.models.task import tasks
from app.models.user import users
from app.repositories.project_scope import project_jobs

#: The name of whoever did what no person did, such as finishing an export
SYSTEM = "System"

_NAME = func.coalesce(func.nullif(users.c.full_name, ""), users.c.username)
_COUNTS = ("created", "changed", "deleted")
#: Stands for a deleted account, because nothing can be compared with NULL
_NOBODY = UUID(int=0)

#: Where to look whether what an entry is about is still there
_THINGS: dict[str, tuple[Table, tuple[ColumnElement[bool], ...]]] = {
    "task": (tasks, ()),
    "job": (jobs, ()),
    "label": (labels, ()),
    "set": (image_sets, ()),
    # The row of a deleted version stays, so that its number is not given again
    "version": (dataset_versions, (dataset_versions.c.state != "deleted",)),
    "member": (project_members, ()),
    "export": (exports, ()),
}


@dataclass(frozen=True)
class WorkPlace:
    """Work that was shown last, by a person in a job. Its day follows from its time."""

    job_id: int
    user_id: UUID | None


class HistoryRepository:
    # ------------------------------------------------------------------ writing

    @staticmethod
    async def before(connection: AsyncConnection, table: Table, row_id: int | UUID) -> dict | None:
        """The row as it is before a change. Nobody else can change it until this transaction ends, so of two people who do the same at once only one changes something."""
        stmt = select(table).where(table.c.id == row_id).with_for_update(key_share=True)
        row = (await connection.execute(stmt)).mappings().first()
        return dict(row) if row else None

    @staticmethod
    async def name_of(connection: AsyncConnection, user_id: UUID | None) -> str | None:
        if user_id is None:
            return None
        return await connection.scalar(select(_NAME).where(users.c.id == user_id))

    @staticmethod
    async def add(connection: AsyncConnection, actor_id: UUID | None, **values) -> None:
        actor = select(_NAME).where(users.c.id == actor_id).scalar_subquery()
        await connection.execute(
            insert(project_activity).values(
                **values,
                actor_id=actor_id,
                actor_name=SYSTEM if actor_id is None else actor,
                # `now()` is when the transaction began, which several entries would share
                created_at=func.clock_timestamp(),
            )
        )

    @staticmethod
    async def forget_old(connection: AsyncConnection, project_id: int, kept: int) -> None:
        """Delete the entries of a project beyond the newest ones. It reads the index up to the oldest one to keep, and passes over what somebody else is deleting right now."""
        of_project = project_activity.c.project_id == project_id
        oldest_kept = (
            select(project_activity.c.created_at)
            .where(of_project)
            .order_by(project_activity.c.created_at.desc())
            .offset(kept - 1)
            .limit(1)
            .scalar_subquery()
        )
        old = (
            select(project_activity.c.id)
            .where(of_project, project_activity.c.created_at < oldest_kept)
            .with_for_update(skip_locked=True)
        )
        await connection.execute(delete(project_activity).where(project_activity.c.id.in_(old)))

    @staticmethod
    async def add_work(connection: AsyncConnection, rows: list[dict]) -> None:
        """Add to the work of a person in some jobs. The rows have to be in the order of their jobs, so that two requests of one person cannot wait for each other for good."""
        stmt = pg_insert(annotation_work).values(rows)
        new = stmt.excluded
        await connection.execute(
            stmt.on_conflict_do_update(
                constraint="uq_annotation_work_period",
                set_={name: annotation_work.c[name] + new[name] for name in _COUNTS}
                | {"last_at": func.greatest(annotation_work.c.last_at, new.last_at)},
            )
        )

    # ------------------------------------------------------------------ reading

    @staticmethod
    def _open_to(membership: dict | None) -> list[ColumnElement[bool]]:
        """The SQL form of `rbac.allows_task` and `rbac.allows_job` for entries about tasks and jobs, deleted ones too. Whoever is limited to some jobs also gets what is about the tasks these are in."""
        limits, conditions = membership or {}, []
        if allowed_tasks := limits.get("allowed_task_ids"):
            conditions.append(project_activity.c.task_id.in_(allowed_tasks))
        if allowed_jobs := limits.get("allowed_job_ids"):
            around = select(jobs.c.task_id).where(jobs.c.id.in_(allowed_jobs))
            conditions.append(
                or_(
                    project_activity.c.job_id.in_(allowed_jobs),
                    and_(
                        project_activity.c.job_id.is_(None), project_activity.c.task_id.in_(around)
                    ),
                )
            )
        return conditions

    @staticmethod
    async def entries(
        connection: AsyncConnection,
        project_id: int,
        entities: Collection[str],
        membership: dict | None,
        person_id: UUID | None,
        before: tuple[datetime, UUID | None] | None,
        limit: int,
    ) -> list[RowMapping]:
        """The newest entries about these entities, with the name of who did it as `actor`. With a person only what they did, and what anybody did with the jobs they have now. `before` is the last one shown, or only its time when work on annotations was shown last, which comes after the entries of the same moment."""
        entry = project_activity.c
        stmt = (
            select(project_activity, _NAME.label("actor"))
            .outerjoin(users, users.c.id == entry.actor_id)
            .where(
                entry.project_id == project_id,
                entry.entity_type.in_(entities),
                # Before tasks and jobs could be named, anybody could write anything about them
                or_(entry.entity_type.not_in(("task", "job")), entry.task_id.is_not(None)),
                *HistoryRepository._open_to(membership),
            )
            .order_by(entry.created_at.desc(), entry.id.desc())
            .limit(limit)
        )
        if person_id is not None:
            own_jobs = select(jobs.c.id).where(jobs.c.assignee_id == person_id)
            stmt = stmt.where(or_(entry.actor_id == person_id, entry.job_id.in_(own_jobs)))
        if before is not None:
            at, entry_id = before
            stmt = stmt.where(
                entry.created_at < at
                if entry_id is None
                else tuple_(entry.created_at, entry.id)
                < tuple_(literal(at, DateTime(timezone=True)), literal(entry_id, Uuid))
            )
        return list((await connection.execute(stmt)).mappings())

    @staticmethod
    async def work_began(connection: AsyncConnection, project_id: int) -> datetime | None:
        """The first period with work on annotations."""
        stmt = select(func.min(annotation_work.c.period)).where(
            annotation_work.c.project_id == project_id
        )
        return await connection.scalar(stmt)

    @staticmethod
    async def work(
        connection: AsyncConnection,
        project_id: int,
        edges: Sequence[datetime],
        membership: dict | None,
        person_id: UUID | None,
        before: tuple[datetime, WorkPlace | None] | None,
        as_of: datetime,
        period: datetime,
        limit: int,
    ) -> list[RowMapping]:
        """Work on annotations by person, job and day, the latest first. Only from the first of the `edges` to the last; `day` counts from 1 and is between one of them and the next. `before` is as in `entries`.

        Somebody may go on working while somebody else reads. That moves the work to the top, where it would be missed by who is further down already. So the pages after the first have it where it was at `as_of`, when the first one was read: `place`. Only within the `period` of that moment this is not known, as its row holds the last save and not the one before. Work that was saved there since has its place at the beginning of the period, or where it was before, when the reader is past that. The caller leaves out what was shown already.
        """
        work = annotation_work.c
        day = func.width_bucket(work.period, literal(list(edges), ARRAY(DateTime(timezone=True))))
        was_there = work.last_at <= as_of
        days = (
            select(
                work.job_id,
                work.user_id,
                func.coalesce(work.user_id, literal(_NOBODY, Uuid)).label("person"),
                day.label("day"),
                func.max(work.last_at).label("at"),
                *(func.sum(work[name]).label(name) for name in _COUNTS),
                func.max(work.last_at).filter(was_there).label("was_at"),
                func.bool_or(~was_there).label("went_on"),
            )
            .where(work.project_id == project_id, work.period >= edges[0], work.period < edges[-1])
            .group_by(work.job_id, work.user_id, day)
        )
        if membership:
            days = days.where(work.job_id.in_(project_jobs(project_id, membership)))
        if person_id is not None:
            days = days.where(work.user_id == person_id)
        if before is not None:
            days = days.where(work.period <= as_of)
        found = days.subquery()

        def is_next(at: ColumnElement) -> ColumnElement[bool]:
            last_at, last = before
            last_at = literal(last_at, DateTime(timezone=True))
            if last is None:
                return at <= last_at
            return tuple_(at, found.c.job_id, found.c.person) < tuple_(
                last_at,
                literal(last.job_id, Integer),
                literal(last.user_id or _NOBODY, Uuid),
            )

        place = found.c.at
        if before is not None:
            began = literal(period, DateTime(timezone=True))
            place = case((and_(found.c.went_on, is_next(began)), began), else_=found.c.was_at)
        placed = select(found, place.label("place")).order_by(
            place.desc(), found.c.job_id.desc(), found.c.person.desc()
        )
        if before is not None:
            placed = placed.where(is_next(place))
        placed = placed.limit(limit).subquery()
        stmt = (
            select(
                placed,
                jobs.c.task_id,
                tasks.c.name.label("task_name"),
                _NAME.label("actor"),
            )
            .select_from(
                placed.join(jobs, jobs.c.id == placed.c.job_id)
                .join(tasks, tasks.c.id == jobs.c.task_id)
                .outerjoin(users, users.c.id == placed.c.user_id)
            )
            .order_by(
                placed.c.place.desc(),
                placed.c.job_id.desc(),
                placed.c.person.desc(),
            )
        )
        return list((await connection.execute(stmt)).mappings())

    @staticmethod
    async def still_there(
        connection: AsyncConnection, things: dict[str, set[int | UUID]]
    ) -> set[tuple[str, str]]:
        """Those of these things, by what they are, that were not deleted. One query for all kinds."""
        parts = [
            select(literal(kind).label("kind"), cast(table.c.id, String).label("id")).where(
                table.c.id.in_(things[kind]), *conditions
            )
            for kind, (table, conditions) in _THINGS.items()
            if things.get(kind)
        ]
        if not parts:
            return set()
        return {(row.kind, row.id) for row in await connection.execute(union_all(*parts))}
