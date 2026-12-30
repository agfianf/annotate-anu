"""The jobs that wait for one person, for the home page."""

from sqlalchemy import and_, case, func
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.rbac import is_restricted, resolve_projects_access
from app.models.job import jobs
from app.models.project import projects
from app.repositories.job import JobRepository
from app.repositories.project import ProjectRepository
from app.schemas.auth import UserBase
from app.schemas.job import JobResponse, MyWork, WorkItem, WorkPlace
from app.services.job_status import ASSIGNED, COMPLETED, IN_PROGRESS, OPEN_STATUSES, REVIEW

#: Jobs of each kind in one answer. Nobody works through more from the home page
MOST_JOBS = 100

_is_begun = jobs.c.status == IN_PROGRESS
#: Of the open jobs, returned work comes first, then what was begun, the job worked on last before the others, then what was handed out. The web app orders the jobs of one task the same way (`my-work.ts`)
MOST_URGENT = (
    case(
        (func.coalesce(jobs.c.rejection_reason, "") != "", 0),
        (_is_begun, 1),
        (jobs.c.status == ASSIGNED, 2),
        else_=3,
    ),
    case((_is_begun, jobs.c.updated_at)).desc().nulls_last(),
)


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
    limited = {
        id_: membership for id_, (_, membership) in access.items() if is_restricted(membership)
    }
    open_projects = access.keys() - limited.keys()
    mine = and_(jobs.c.assignee_id == user.id, jobs.c.status.in_(OPEN_STATUSES))
    finished = and_(projects.c.owner_id == user.id, jobs.c.status.in_((COMPLETED, REVIEW)))
    # One more than is sent tells whether there are more
    own = await JobRepository.list_work(
        connection, open_projects, limited, mine, MOST_URGENT, MOST_JOBS + 1
    )
    to_review = await JobRepository.list_work(
        connection, open_projects, limited, finished, (), MOST_JOBS + 1
    )
    return MyWork(
        next=[_item(job) for job in own[:MOST_JOBS]],
        to_review=[_item(job) for job in to_review[:MOST_JOBS]],
        has_more_next=len(own) > MOST_JOBS,
        has_more_to_review=len(to_review) > MOST_JOBS,
    )
