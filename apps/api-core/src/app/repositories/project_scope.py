"""Which job images belong to a project.

A picture of the shared pool can be in several projects. Its annotations hang off job images (``images`` rows), and those belong to job → task → project. A query that goes from a shared image to its annotations, splits or annotated status through ``images.shared_image_id`` therefore also finds what every other project did with the same picture, unless it asks for `in_project` as well.
"""

from collections.abc import Sequence

from sqlalchemy import ColumnElement, Select, and_, select

from app.models.image import images
from app.models.job import jobs
from app.models.task import tasks
from app.schemas.image_filters import ImageFilterParams


def project_jobs(project_id: int, membership: dict | None = None) -> Select:
    """The ids of the project's jobs, with a `membership` only of those that this member may open."""
    query = (
        select(jobs.c.id)
        .join(tasks, jobs.c.task_id == tasks.c.id)
        .where(tasks.c.project_id == project_id)
        # Some callers join jobs and tasks themselves; the subquery must still read its own
        .correlate(None)
    )
    # The SQL form of `rbac.allows_job`
    limits = membership or {}
    if allowed_tasks := limits.get("allowed_task_ids"):
        query = query.where(tasks.c.id.in_(allowed_tasks))
    if allowed_jobs := limits.get("allowed_job_ids"):
        query = query.where(jobs.c.id.in_(allowed_jobs))
    return query


def in_project(project_id: int, membership: dict | None = None) -> ColumnElement[bool]:
    """SQL predicate: this job image (``images`` row) is in a job of the project, and with a `membership` in one that this member may open.

    The ``IS TRUE`` changes no result, but it keeps Postgres from turning the subquery into a join. The project's job ids are then collected once into a hash table and every job image is looked up in it, on top of the plan the query would have without this rule. As a join, Postgres guesses the number of jobs from the average project, and for a large one that made it start from the jobs and read every image of the project to find the hundred on a page.
    """
    return images.c.job_id.in_(project_jobs(project_id, membership)).is_(True)


def in_project_tasks(project_id: int, task_ids: Sequence[int]) -> ColumnElement[bool]:
    """SQL predicate: this job image is in a job of one of these tasks, as far as they are the project's.

    A join here, unlike `in_project`: a few named tasks are few jobs, and starting from those is the quick way.
    """
    return images.c.job_id.in_(project_jobs(project_id).where(tasks.c.id.in_(task_ids)))


def is_in_job_or_tasks(project_id: int, filters: ImageFilterParams) -> ColumnElement[bool]:
    """SQL predicate: this job image is in the job or the tasks the filters name, as far as they are the project's, or without those in the project."""
    if filters.job_id is not None:
        return and_(images.c.job_id == filters.job_id, in_project(project_id))
    if filters.task_ids:
        # Looked up per job image, as in `in_project`: these queries find their images by label or by picture, and joined with the jobs as well they made Postgres compare every image with every job
        return in_project_tasks(project_id, filters.task_ids).is_(True)
    return in_project(project_id)


def in_job_or_tasks(query: Select, project_id: int, filters: ImageFilterParams) -> Select:
    """Narrow a query over job images to those of `is_in_job_or_tasks`."""
    return query.where(is_in_job_or_tasks(project_id, filters))
