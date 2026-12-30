"""Repository layer for Job data access."""

from collections.abc import Collection, Mapping
from datetime import datetime, timezone
from typing import Literal
from uuid import UUID

from sqlalchemy import (
    ColumnElement,
    Row,
    RowMapping,
    and_,
    case,
    delete,
    func,
    insert,
    or_,
    select,
    update,
)
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.image import images
from app.models.job import jobs
from app.models.project import projects
from app.models.task import tasks
from app.models.user import users
from app.repositories.project_scope import project_jobs


class JobRepository:
    """Async repository for job operations."""

    @staticmethod
    async def get_by_id(connection: AsyncConnection, job_id: int) -> dict | None:
        """Get job by ID."""
        stmt = select(jobs).where(jobs.c.id == job_id)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def list_for_task(
        connection: AsyncConnection,
        task_id: int,
        status: str | None = None,
        include_archived: bool = False,
    ) -> list[dict]:
        """List all jobs for a task."""
        stmt = (
            select(jobs, users.c.email, users.c.username, users.c.full_name)
            .outerjoin(users, jobs.c.assignee_id == users.c.id)
            .where(jobs.c.task_id == task_id)
        )

        if not include_archived:
            stmt = stmt.where(jobs.c.is_archived == False)  # noqa: E712

        if status:
            stmt = stmt.where(jobs.c.status == status)

        stmt = stmt.order_by(jobs.c.sequence_number)
        result = await connection.execute(stmt)

        job_list = []
        for row in result.fetchall():
            row_dict = dict(row._mapping)
            # manually construct nested user object
            if row_dict.get("assignee_id"):
                row_dict["assignee"] = {
                    "id": row_dict["assignee_id"],
                    "email": row_dict["email"],
                    "username": row_dict["username"],
                    "full_name": row_dict["full_name"],
                }
            job_list.append(row_dict)

        return job_list

    @staticmethod
    async def create(connection: AsyncConnection, task_id: int, data: dict) -> dict:
        """Create a new job."""
        data["task_id"] = task_id
        stmt = insert(jobs).values(**data).returning(jobs)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping)

    @staticmethod
    async def tasks_of(connection: AsyncConnection, job_ids: list[int]) -> set[int]:
        """The tasks these jobs belong to."""
        return set((await JobRepository.task_by_job(connection, job_ids)).values())

    @staticmethod
    async def task_by_job(connection: AsyncConnection, job_ids: Collection[int]) -> dict[int, int]:
        """The task of each of these jobs."""
        stmt = select(jobs.c.id, jobs.c.task_id).where(jobs.c.id.in_(job_ids))
        return {row.id: row.task_id for row in await connection.execute(stmt)}

    @staticmethod
    async def list_within(
        connection: AsyncConnection,
        kind: Literal["projects", "tasks", "jobs"],
        ids: Collection[int],
    ) -> list[Row]:
        """The jobs in these projects or tasks, or these jobs themselves, in order, each with its task, its project and as `owner_id` the id that was asked for.

        What is archived is left out with everything in it, as in the lists. What it is in does not count: the tasks of an archived project are listed too.
        """
        owner_id, listed = {
            "projects": (tasks.c.project_id, (projects, tasks, jobs)),
            "tasks": (tasks.c.id, (tasks, jobs)),
            "jobs": (jobs.c.id, (jobs,)),
        }[kind]
        stmt = (
            select(owner_id.label("owner_id"), jobs.c.id, jobs.c.task_id, tasks.c.project_id)
            .select_from(jobs.join(tasks).join(projects))
            .where(owner_id.in_(ids), *(table.c.is_archived.is_(False) for table in listed))
            .order_by(jobs.c.task_id, jobs.c.sequence_number)
        )
        return list((await connection.execute(stmt)).fetchall())

    @staticmethod
    async def list_assigned(
        connection: AsyncConnection,
        project_id: int,
        membership: dict | None,
        statuses: Collection[str],
        limit: int,
    ) -> list[RowMapping]:
        """The jobs of the project with one of these statuses that are assigned to somebody, at most `limit` a person, those that were begun first. Each has the person's `job_count`, `images_in_all` and `annotated_in_all`, which cover the ones beyond the limit too.

        Archived jobs and tasks are left out, and with a `membership` the jobs this member may not open.
        """
        of_person = {"partition_by": jobs.c.assignee_id}
        begun = case((jobs.c.status.in_(["pending", "assigned"]), 1), else_=0)
        order = (begun, jobs.c.task_id, jobs.c.sequence_number, jobs.c.id)
        ranked = (
            select(
                jobs.c.assignee_id,
                jobs.c.id,
                jobs.c.task_id,
                tasks.c.name.label("task_name"),
                jobs.c.sequence_number,
                jobs.c.status,
                jobs.c.total_images,
                jobs.c.annotated_images,
                func.count().over(**of_person).label("job_count"),
                func.sum(jobs.c.total_images).over(**of_person).label("images_in_all"),
                func.sum(jobs.c.annotated_images).over(**of_person).label("annotated_in_all"),
                func.row_number().over(**of_person, order_by=order).label("position"),
            )
            .select_from(jobs.join(tasks))
            .where(
                jobs.c.id.in_(project_jobs(project_id, membership)),
                jobs.c.assignee_id.is_not(None),
                jobs.c.status.in_(statuses),
                jobs.c.is_archived.is_(False),
                tasks.c.is_archived.is_(False),
            )
            .subquery()
        )
        stmt = (
            select(ranked)
            .where(ranked.c.position <= limit)
            .order_by(ranked.c.assignee_id, ranked.c.position)
        )
        return list((await connection.execute(stmt)).mappings())

    @staticmethod
    async def list_work(
        connection: AsyncConnection,
        memberships: Mapping[int, dict | None],
        condition: ColumnElement[bool],
        limit: int,
    ) -> list[dict]:
        """The jobs with images that meet the condition in these projects, as far as the memberships allow them, each with its assignee, `task_name`, `project_id` and `project_name`.

        Returned work comes first, then what was begun, the job worked on last before the others, then what was handed out. Jobs alike in this follow the lists: the newest project and task first.
        """
        limited = {
            project_id: membership
            for project_id, membership in memberships.items()
            if membership and (membership["allowed_task_ids"] or membership["allowed_job_ids"])
        }
        is_returned = and_(
            func.coalesce(jobs.c.rejection_reason, "") != "",
            jobs.c.status.not_in(["completed", "review"]),
        )
        is_begun = jobs.c.status == "in_progress"
        urgency = case((is_returned, 0), (is_begun, 1), (jobs.c.status == "assigned", 2), else_=3)
        stmt = (
            select(
                jobs,
                users.c.email,
                users.c.username,
                users.c.full_name,
                tasks.c.name.label("task_name"),
                tasks.c.project_id,
                projects.c.name.label("project_name"),
            )
            .select_from(
                jobs.join(tasks).join(projects).outerjoin(users, jobs.c.assignee_id == users.c.id)
            )
            .where(
                or_(
                    tasks.c.project_id.in_(memberships.keys() - limited.keys()),
                    *(
                        jobs.c.id.in_(project_jobs(project_id, membership))
                        for project_id, membership in limited.items()
                    ),
                ),
                condition,
                jobs.c.is_archived.is_(False),
                tasks.c.is_archived.is_(False),
                tasks.c.status != "approved",
                jobs.c.total_images > 0,
            )
            .order_by(
                urgency,
                case((is_begun, jobs.c.updated_at)).desc().nulls_last(),
                projects.c.created_at.desc(),
                tasks.c.created_at.desc(),
                jobs.c.sequence_number,
                jobs.c.id,
            )
            .limit(limit)
        )
        found = []
        for row in (await connection.execute(stmt)).mappings():
            job = dict(row)
            if job["assignee_id"]:
                job["assignee"] = {
                    "id": job["assignee_id"],
                    "email": job["email"],
                    "username": job["username"],
                    "full_name": job["full_name"],
                }
            found.append(job)
        return found

    @staticmethod
    async def create_bulk(connection: AsyncConnection, rows: list[dict]) -> list[dict]:
        """Create several jobs at once and return them in the same order."""
        stmt = insert(jobs).returning(jobs, sort_by_parameter_order=True)
        return [dict(row) for row in (await connection.execute(stmt, rows)).mappings().all()]

    @staticmethod
    async def update(connection: AsyncConnection, job_id: int, data: dict) -> dict | None:
        """Update a job."""
        data["updated_at"] = datetime.now(timezone.utc)
        stmt = update(jobs).where(jobs.c.id == job_id).values(**data).returning(jobs)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def delete(connection: AsyncConnection, job_id: int) -> bool:
        """Delete a job."""
        stmt = delete(jobs).where(jobs.c.id == job_id)
        result = await connection.execute(stmt)
        return result.rowcount > 0

    @staticmethod
    async def get_image_count(connection: AsyncConnection, job_id: int) -> int:
        """Get count of images in job."""
        stmt = select(func.count()).select_from(images).where(images.c.job_id == job_id)
        result = await connection.execute(stmt)
        return result.scalar() or 0

    @staticmethod
    async def start_work(connection: AsyncConnection, job_id: int) -> dict | None:
        """Mark job as started. Returned work began when it was first started, and keeps the reviewer's reason until it is accepted."""
        data = {
            "status": "in_progress",
            "started_at": func.coalesce(jobs.c.started_at, datetime.now(timezone.utc)),
            "updated_at": datetime.now(timezone.utc),
        }
        stmt = update(jobs).where(jobs.c.id == job_id).values(**data).returning(jobs)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def complete_work(connection: AsyncConnection, job_id: int) -> dict | None:
        """Mark job as completed."""
        data = {
            "status": "completed",
            "completed_at": datetime.now(timezone.utc),
            "updated_at": datetime.now(timezone.utc),
        }
        stmt = update(jobs).where(jobs.c.id == job_id).values(**data).returning(jobs)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def approve(
        connection: AsyncConnection,
        job_id: int,
        approved_by: UUID,
        is_approved: bool,
        rejection_reason: str | None = None,
    ) -> dict | None:
        """Approve or reject a job."""
        data = {
            "is_approved": is_approved,
            "approved_by": approved_by,
            "approved_at": datetime.now(timezone.utc),
            "status": "approved" if is_approved else "rejected",
            "rejection_reason": rejection_reason if not is_approved else None,
            "updated_at": datetime.now(timezone.utc),
        }
        stmt = update(jobs).where(jobs.c.id == job_id).values(**data).returning(jobs)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def assign(
        connection: AsyncConnection,
        job_id: int,
        assignee_id: UUID,
    ) -> dict | None:
        """Assign a job to a user. Updates status to 'assigned' if pending."""
        # Get current job to check status
        current = await JobRepository.get_by_id(connection, job_id)
        if not current:
            return None

        data = {
            "assignee_id": assignee_id,
            "updated_at": datetime.now(timezone.utc),
        }

        # Only change status to assigned if currently pending
        if current["status"] == "pending":
            data["status"] = "assigned"

        stmt = update(jobs).where(jobs.c.id == job_id).values(**data).returning(jobs)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def unassign(connection: AsyncConnection, job_id: int) -> dict | None:
        """Remove assignment from a job. Reverts status to 'pending' if 'assigned'."""
        current = await JobRepository.get_by_id(connection, job_id)
        if not current:
            return None

        data = {
            "assignee_id": None,
            "updated_at": datetime.now(timezone.utc),
        }

        # Only revert status if currently assigned (not in_progress or further)
        if current["status"] == "assigned":
            data["status"] = "pending"

        stmt = update(jobs).where(jobs.c.id == job_id).values(**data).returning(jobs)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def refresh_annotation_counts(connection: AsyncConnection, job_id: int) -> None:
        """Refresh the cached annotated_images count from actual image data.

        This recalculates the count of images with is_annotated=True
        and updates the job's annotated_images field.
        """
        # Count images with is_annotated=True for this job
        count_stmt = (
            select(func.count())
            .select_from(images)
            .where(images.c.job_id == job_id, images.c.is_annotated == True)  # noqa: E712
        )
        annotated_count = (await connection.execute(count_stmt)).scalar() or 0

        # Update job's cached count
        update_stmt = (
            update(jobs)
            .where(jobs.c.id == job_id)
            .values(
                annotated_images=annotated_count,
                updated_at=datetime.now(timezone.utc),
            )
        )
        await connection.execute(update_stmt)
