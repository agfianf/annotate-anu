"""RBAC dependencies for project-level access control."""

from collections.abc import Collection
from typing import Annotated
from uuid import UUID

from fastapi import Depends, HTTPException, Path, Request, status
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.auth import get_current_active_user
from app.dependencies.database import get_async_conn
from app.repositories.project import ProjectMemberRepository, ProjectRepository
from app.schemas.auth import UserBase

# Single source of truth for project role ranking, shared by the permission dependencies
# below and by any query that has to express the same rule in SQL.
ROLE_HIERARCHY = {
    "owner": 4,
    "maintainer": 3,
    "annotator": 2,
    "viewer": 1,
}


def _known_role(role: str) -> str:
    """The role itself; an unknown name would rank below every role and let everybody in."""
    if role not in ROLE_HIERARCHY:
        raise ValueError(f"Unknown project role: {role}")
    return role


async def resolve_project_role(
    connection: AsyncConnection,
    project_id: int,
    current_user: UserBase,
) -> str | None:
    """Resolve a user's effective role on a project.

    Same rule as :class:`ProjectPermission`, without the dependency plumbing, for callers
    whose project id arrives in a request body instead of the path.

    Parameters
    ----------
    connection : AsyncConnection
        Database connection
    project_id : int
        Project to resolve the role against
    current_user : UserBase
        Current authenticated user

    Returns
    -------
    str | None
        Effective role name, or None when the project is missing or the user is unrelated
    """
    access = await resolve_project_access(connection, project_id, current_user)
    return access[0] if access else None


async def resolve_project_access(
    connection: AsyncConnection,
    project_id: int,
    current_user: UserBase,
) -> tuple[str, dict | None] | None:
    """A user's effective role on a project, with the membership row that may restrict it.

    The membership is None for admins and the project owner, whom ``allowed_task_ids`` and ``allowed_job_ids`` do not limit. Returns None when the project is missing or the user is unrelated.
    """
    return (await resolve_projects_access(connection, [project_id], current_user)).get(project_id)


async def resolve_projects_access(
    connection: AsyncConnection,
    project_ids: Collection[int],
    current_user: UserBase,
) -> dict[int, tuple[str, dict | None]]:
    """:func:`resolve_project_access` for several projects at once, leaving out those it returns None for."""
    # Existence is checked before the admin shortcut, the same order :class:`ProjectPermission`
    # uses. Short-circuiting on admin would report "owner" for a project id that does not
    # exist, and the caller would go on to write a row whose foreign key cannot resolve.
    found = await ProjectRepository.list_by_ids(connection, project_ids)
    access = {
        project["id"]: ("owner", None)
        for project in found
        if current_user.role == "admin" or project["owner_id"] == current_user.id
    }
    others = [project["id"] for project in found if project["id"] not in access]
    if others:
        for membership in await ProjectMemberRepository.list_for_user(
            connection, others, current_user.id
        ):
            access[membership["project_id"]] = (membership["role"], membership)
    return access


APPROVED_IS_CLOSED = "This job is approved. Ask a maintainer to return it before changing it"
LIMITED_ACCESS = "Your access to this project is limited to some tasks or jobs, so project-wide data is not available to you"


def has_role(role: str, required: str) -> bool:
    """Whether `role` ranks at least as high as `required`."""
    return ROLE_HIERARCHY.get(role, 0) >= ROLE_HIERARCHY[required]


def is_restricted(membership: dict | None) -> bool:
    """Whether a membership is limited to some of the project's tasks or jobs."""
    return bool(
        membership and (membership.get("allowed_task_ids") or membership.get("allowed_job_ids"))
    )


def allows_task(membership: dict | None, task_id: int) -> bool:
    allowed = (membership or {}).get("allowed_task_ids")
    return not allowed or task_id in allowed


def allows_job(membership: dict | None, task_id: int, job_id: int) -> bool:
    allowed = (membership or {}).get("allowed_job_ids")
    return allows_task(membership, task_id) and (not allowed or job_id in allowed)


class ProjectPermission:
    """Dependency for checking project permissions.

    Usage:
        @router.get("/projects/{project_id}")
        async def get_project(
            project: dict = Depends(ProjectPermission("viewer")),
        ):
            ...
    """

    def __init__(self, required_role: str = "viewer", whole_project: bool = False):
        """Initialize permission checker.

        Parameters
        ----------
        required_role : str
            Minimum required role: owner, maintainer, annotator, viewer
        whole_project : bool
            The route covers the whole project and cannot be narrowed to some tasks or jobs, so a member limited to some is refused
        """
        self.required_role = _known_role(required_role)
        self.role_hierarchy = ROLE_HIERARCHY
        self.whole_project = whole_project

    async def __call__(
        self,
        project_id: Annotated[int, Path(description="Project ID")],
        current_user: Annotated[UserBase, Depends(get_current_active_user)],
        connection: Annotated[AsyncConnection, Depends(get_async_conn)],
    ) -> dict:
        """Check if user has permission to access the project.

        Parameters
        ----------
        project_id : int
            Project to check access for
        current_user : UserBase
            Current authenticated user
        connection : AsyncConnection
            Database connection

        Returns
        -------
        dict
            Project data with permission info

        Raises
        ------
        HTTPException
            403 if user lacks required permission
            404 if project not found
        """
        # Get project
        project = await ProjectRepository.get_by_id(connection, project_id)
        if not project:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Project not found",
            )

        # Admin users have full access
        if current_user.role == "admin":
            project["_user_role"] = "owner"
            project["_user_id"] = current_user.id
            return project

        # Check if user is owner
        if project["owner_id"] == current_user.id:
            project["_user_role"] = "owner"
            project["_user_id"] = current_user.id
            return project

        # Check membership
        membership = await ProjectMemberRepository.get_by_project_and_user(
            connection, project_id, current_user.id
        )

        if not membership:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You don't have access to this project",
            )

        user_role = membership["role"]
        user_level = self.role_hierarchy.get(user_role, 0)
        required_level = self.role_hierarchy.get(self.required_role, 0)

        if user_level < required_level:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"This action requires at least '{self.required_role}' role",
            )

        if self.whole_project and is_restricted(membership):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=LIMITED_ACCESS,
            )

        project["_user_role"] = user_role
        project["_user_id"] = current_user.id
        project["_membership"] = membership
        return project


class TaskPermission:
    """Dependency for checking task-level permissions."""

    def __init__(self, required_role: str = "viewer"):
        self.required_role = _known_role(required_role)
        self.role_hierarchy = ROLE_HIERARCHY

    async def __call__(
        self,
        task_id: Annotated[int, Path(description="Task ID")],
        current_user: Annotated[UserBase, Depends(get_current_active_user)],
        connection: Annotated[AsyncConnection, Depends(get_async_conn)],
    ) -> dict:
        """Check if user has permission to access the task."""
        from app.repositories.job import JobRepository
        from app.repositories.task import TaskRepository

        # Get task
        task = await TaskRepository.get_by_id(connection, task_id)
        if not task:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Task not found",
            )

        # Get project
        project = await ProjectRepository.get_by_id(connection, task["project_id"])
        if not project:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Project not found",
            )

        # Admin users have full access
        if current_user.role == "admin":
            task["_user_role"] = "owner"
            task["_project"] = project
            return task

        # Check if user is project owner
        if project["owner_id"] == current_user.id:
            task["_user_role"] = "owner"
            task["_project"] = project
            return task

        # Check membership
        membership = await ProjectMemberRepository.get_by_project_and_user(
            connection, task["project_id"], current_user.id
        )

        if not membership:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You don't have access to this task",
            )

        # Check task-level restrictions
        if membership.get("allowed_task_ids"):
            if task_id not in membership["allowed_task_ids"]:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="You don't have access to this specific task",
                )

        user_role = membership["role"]
        user_level = self.role_hierarchy.get(user_role, 0)
        required_level = self.role_hierarchy.get(self.required_role, 0)

        if user_level < required_level:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"This action requires at least '{self.required_role}' role",
            )

        # A member limited to some jobs may look at the tasks those are in; changing a task would reach its other jobs too
        if membership.get("allowed_job_ids"):
            open_to = await JobRepository.tasks_of(connection, membership["allowed_job_ids"])
            if self.required_role != "viewer" or task_id not in open_to:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=LIMITED_ACCESS,
                )

        task["_user_role"] = user_role
        task["_project"] = project
        task["_membership"] = membership
        return task


class JobPermission:
    """Dependency for checking job-level permissions."""

    def __init__(self, required_role: str = "viewer"):
        self.required_role = _known_role(required_role)
        self.role_hierarchy = ROLE_HIERARCHY

    async def __call__(
        self,
        job_id: Annotated[int, Path(description="Job ID")],
        current_user: Annotated[UserBase, Depends(get_current_active_user)],
        connection: Annotated[AsyncConnection, Depends(get_async_conn)],
    ) -> dict:
        """Check if user has permission to access the job."""
        from app.repositories.job import JobRepository
        from app.repositories.task import TaskRepository

        # Get job
        job = await JobRepository.get_by_id(connection, job_id)
        if not job:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Job not found",
            )

        # Get task
        task = await TaskRepository.get_by_id(connection, job["task_id"])
        if not task:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Task not found",
            )

        # Get project
        project = await ProjectRepository.get_by_id(connection, task["project_id"])
        if not project:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Project not found",
            )

        # Admin users have full access
        if current_user.role == "admin":
            job["_user_role"] = "owner"
            job["_task"] = task
            job["_project"] = project
            return job

        # Check if user is project owner
        if project["owner_id"] == current_user.id:
            job["_user_role"] = "owner"
            job["_task"] = task
            job["_project"] = project
            return job

        # Check membership
        membership = await ProjectMemberRepository.get_by_project_and_user(
            connection, task["project_id"], current_user.id
        )

        if not membership:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You don't have access to this job",
            )

        if membership.get("allowed_task_ids") and task["id"] not in membership["allowed_task_ids"]:
            raise HTTPException(403, "You don't have access to this task")

        # Check job-level restrictions
        if membership.get("allowed_job_ids"):
            if job_id not in membership["allowed_job_ids"]:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="You don't have access to this specific job",
                )

        user_role = membership["role"]
        user_level = self.role_hierarchy.get(user_role, 0)
        required_level = self.role_hierarchy.get(self.required_role, 0)

        if user_level < required_level:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"This action requires at least '{self.required_role}' role",
            )

        job["_user_role"] = user_role
        job["_task"] = task
        job["_project"] = project
        job["_membership"] = membership
        return job


def is_closed_to(role: str, job_status: str) -> bool:
    """Whether a job is approved and somebody with this role may not change its annotations any more: what was accepted must not change unseen."""
    return job_status == "approved" and not has_role(role, "maintainer")


def may_annotate(role: str, job_status: str) -> bool:
    """Whether somebody with this role may change the annotations of a job of the project, as far as it is open to them."""
    return has_role(role, "annotator") and not is_closed_to(role, job_status)


def require_open(job: dict) -> dict:
    """Refuse changes to the annotations of an approved job, except by those who may approve it."""
    if is_closed_to(job["_user_role"], job["status"]):
        raise HTTPException(status.HTTP_409_CONFLICT, APPROVED_IS_CLOSED)
    return job


class ImagePermission:
    """Resolve image access through its actual parent job."""

    def __init__(self, required_role: str = "viewer"):
        self.required_role = required_role

    async def __call__(
        self,
        image_id: UUID,
        current_user: Annotated[UserBase, Depends(get_current_active_user)],
        connection: Annotated[AsyncConnection, Depends(get_async_conn)],
    ) -> dict:
        from app.services.annotation import AnnotationService

        image = await AnnotationService.get_image(connection, image_id)
        job = await JobPermission(self.required_role)(image["job_id"], current_user, connection)
        image["_project_id"] = job["_project"]["id"]
        image["_job"] = job
        image["_user_id"] = current_user.id
        return image


async def annotation_image_permission(
    image_id: UUID,
    request: Request,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: Annotated[AsyncConnection, Depends(get_async_conn)],
) -> dict:
    """Require job permissions before accessing any image annotation endpoint."""
    required_role = "viewer" if request.method in {"GET", "HEAD"} else "annotator"
    image = await ImagePermission(required_role)(image_id, current_user, connection)
    if required_role != "viewer":
        require_open(image["_job"])
    return image
