"""The jobs that wait for one person, for the home page."""

from sqlalchemy import and_
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.rbac import resolve_projects_access
from app.models.job import jobs
from app.models.project import projects
from app.repositories.job import JobRepository
from app.repositories.project import ProjectRepository
from app.schemas.auth import UserBase
from app.schemas.job import JobResponse, MyWork, WorkItem, WorkPlace
from app.services.job_status import COMPLETED, OPEN_STATUSES, REVIEW

#: Jobs of each kind in one answer. Nobody works through more from the home page
MOST_JOBS = 100


def _item(job: dict) -> WorkItem:
    return WorkItem(
        job=JobResponse(**job),
        task=WorkPlace(id=job["task_id"], name=job["task_name"]),
        project=WorkPlace(id=job["project_id"], name=job["project_name"]),
    )


async def list_my_work(connection: AsyncConnection, user: UserBase) -> MyWork:
    """What the user has to annotate, and what waits for a decision in the projects they own.

    It covers the projects in the user's own list, for an admin too, and a member limited to some tasks or jobs gets only those.
    """
    listed = await ProjectRepository.list_for_user(connection, user.id)
    access = await resolve_projects_access(connection, [p["id"] for p in listed], user)
    memberships = {project_id: membership for project_id, (_, membership) in access.items()}
    mine = and_(jobs.c.assignee_id == user.id, jobs.c.status.in_(OPEN_STATUSES))
    finished = and_(projects.c.owner_id == user.id, jobs.c.status.in_((COMPLETED, REVIEW)))
    # One more than is sent tells whether there are more
    own = await JobRepository.list_work(connection, memberships, mine, MOST_JOBS + 1)
    to_review = await JobRepository.list_work(connection, memberships, finished, MOST_JOBS + 1)
    return MyWork(
        next=[_item(job) for job in own[:MOST_JOBS]],
        to_review=[_item(job) for job in to_review[:MOST_JOBS]],
        has_more_next=len(own) > MOST_JOBS,
        has_more_to_review=len(to_review) > MOST_JOBS,
    )
