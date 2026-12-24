"""Repository layer for Task data access."""

from collections import defaultdict
from collections.abc import Collection
from datetime import datetime, timezone

from sqlalchemy import (
    RowMapping,
    Select,
    case,
    delete,
    func,
    insert,
    or_,
    select,
    true,
    update,
)
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.job import jobs
from app.models.task import tasks
from app.models.user import users

#: What a task takes over from its jobs, worked out on reading so that it cannot fall behind them.
_of_jobs = (
    select(
        func.count().label("count"),
        func.sum(jobs.c.total_images).label("total_images"),
        func.sum(jobs.c.annotated_images).label("annotated_images"),
        func.bool_and(jobs.c.status == "approved").label("all_approved"),
        func.bool_and(jobs.c.status.in_(["completed", "review", "approved"])).label("all_done"),
        func.bool_or(jobs.c.status.not_in(["pending", "assigned"])).label("any_started"),
        func.max(jobs.c.updated_at).label("updated_at"),
    )
    .where(jobs.c.task_id == tasks.c.id)
    .lateral("of_jobs")
)
#: Nothing in the app sets a task's status, but the API can: a status set that way is kept.
_status = case(
    (or_(tasks.c.status != "pending", _of_jobs.c.count == 0), tasks.c.status),
    (_of_jobs.c.all_approved, "approved"),
    (_of_jobs.c.all_done, "completed"),
    (_of_jobs.c.any_started, "in_progress"),
    else_=tasks.c.status,
)
_DERIVED = ("status", "total_images", "annotated_images", "updated_at")


def _with_progress() -> Select:
    return select(
        *(column for column in tasks.c if column.name not in _DERIVED),
        _status.label("status"),
        func.coalesce(_of_jobs.c.total_images, tasks.c.total_images).label("total_images"),
        func.coalesce(_of_jobs.c.annotated_images, tasks.c.annotated_images).label(
            "annotated_images"
        ),
        # Every save of annotations changes their job, but not the task. `greatest` passes over a missing value
        func.greatest(tasks.c.updated_at, _of_jobs.c.updated_at).label("updated_at"),
    ).select_from(tasks.join(_of_jobs, true()))


_PERSON = (users.c.id, users.c.email, users.c.username, users.c.full_name)


class TaskRepository:
    """Async repository for task operations."""

    @staticmethod
    async def get_by_id(connection: AsyncConnection, task_id: int) -> dict | None:
        """Get task by ID, with the progress of its jobs."""
        result = await connection.execute(_with_progress().where(tasks.c.id == task_id))
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def list_for_project(
        connection: AsyncConnection,
        project_id: int,
        status: str | None = None,
        include_archived: bool = False,
    ) -> list[dict]:
        """List a project's tasks with the progress of their jobs and the people working on them."""
        stmt = _with_progress().where(tasks.c.project_id == project_id)
        if not include_archived:
            stmt = stmt.where(tasks.c.is_archived.is_(False))
        if status:
            stmt = stmt.where(_status == status)
        found = [
            dict(row)
            for row in (
                await connection.execute(stmt.order_by(tasks.c.created_at.desc()))
            ).mappings()
        ]

        people_of = await TaskRepository._job_assignees(connection, project_id)
        wanted = {task["assignee_id"] for task in found} - {None}
        people = await connection.execute(select(*_PERSON).where(users.c.id.in_(wanted)))
        by_id = {person["id"]: dict(person) for person in people.mappings()}
        for task in found:
            task["assignee"] = by_id.get(task["assignee_id"])
            task["job_assignees"] = people_of[task["id"]]
        return found

    @staticmethod
    async def list_progress(
        connection: AsyncConnection, project_ids: Collection[int]
    ) -> list[RowMapping]:
        """Id, project, image counts and last change of every task of these projects that is not archived, counted as in `list_for_project`."""
        progress = (
            _with_progress()
            .where(tasks.c.project_id.in_(project_ids), tasks.c.is_archived.is_(False))
            .subquery()
        )
        stmt = select(
            progress.c.id,
            progress.c.project_id,
            progress.c.total_images,
            progress.c.annotated_images,
            progress.c.updated_at,
        )
        return list((await connection.execute(stmt)).mappings())

    @staticmethod
    async def _job_assignees(
        connection: AsyncConnection, project_id: int
    ) -> defaultdict[int, list[dict]]:
        """Who the jobs of each of the project's tasks are assigned to, everyone once."""
        stmt = (
            select(jobs.c.task_id, *_PERSON)
            .distinct()
            .select_from(jobs.join(tasks).join(users, jobs.c.assignee_id == users.c.id))
            .where(tasks.c.project_id == project_id)
            .order_by(jobs.c.task_id, users.c.username)
        )
        people_of = defaultdict(list)
        for row in (await connection.execute(stmt)).mappings():
            person = dict(row)
            people_of[person.pop("task_id")].append(person)
        return people_of

    @staticmethod
    async def create(connection: AsyncConnection, project_id: int, data: dict) -> dict:
        """Create a new task."""
        data["project_id"] = project_id
        stmt = insert(tasks).values(**data).returning(tasks)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping)

    @staticmethod
    async def update(connection: AsyncConnection, task_id: int, data: dict) -> dict | None:
        """Update a task."""
        data["updated_at"] = datetime.now(timezone.utc)
        await connection.execute(update(tasks).where(tasks.c.id == task_id).values(**data))
        return await TaskRepository.get_by_id(connection, task_id)

    @staticmethod
    async def delete(connection: AsyncConnection, task_id: int) -> bool:
        """Delete a task (cascade deletes jobs)."""
        stmt = delete(tasks).where(tasks.c.id == task_id)
        result = await connection.execute(stmt)
        return result.rowcount > 0

    @staticmethod
    async def get_job_count(connection: AsyncConnection, task_id: int) -> int:
        """Get count of jobs in task."""
        stmt = select(func.count()).select_from(jobs).where(jobs.c.task_id == task_id)
        result = await connection.execute(stmt)
        return result.scalar() or 0
