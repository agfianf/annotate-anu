"""Rules about shared images, which belong to no project by themselves."""

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.rbac import (
    allows_job,
    has_role,
    is_restricted,
    resolve_project_access,
)
from app.repositories.shared_image import SharedImageRepository
from app.schemas.auth import UserBase

IN_USE_ELSEWHERE = "Used by a project you do not maintain"


class SharedImageService:
    """What a caller may learn about a shared image."""

    @staticmethod
    async def jobs_visible_to(
        connection: AsyncConnection, image_id: UUID, user: UserBase
    ) -> list[dict]:
        """The jobs that include this image, among those the caller may open."""
        jobs = await SharedImageRepository.get_associated_jobs(connection, image_id)
        access = {
            project_id: await resolve_project_access(connection, project_id, user)
            for project_id in {job["project_id"] for job in jobs}
        }
        return [
            job
            for job in jobs
            if (granted := access[job["project_id"]])
            and allows_job(granted[1], job["task_id"], job["job_id"])
        ]

    @staticmethod
    async def may_remove(
        connection: AsyncConnection,
        user: UserBase,
        *,
        image_id: UUID | None = None,
        path: str | None = None,
    ) -> bool:
        """Whether the caller may take this image, or everything at this share path, away for everybody.

        Doing so removes it from every project that uses it, with its tags there, so the caller has to maintain all of them. What no project uses belongs to nobody and is free to remove.
        """
        if user.role == "admin":
            return True
        for project_id in await SharedImageRepository.projects_using(
            connection, image_id=image_id, path=path
        ):
            access = await resolve_project_access(connection, project_id, user)
            if not access or not has_role(access[0], "maintainer") or is_restricted(access[1]):
                return False
        return True
