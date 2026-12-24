"""Who may start a batch classification, on what, and who may watch it."""

from uuid import UUID

from fastapi import HTTPException, status
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncConnection

from app.repositories.project_image import ProjectImageRepository
from app.repositories.tag import TagRepository
from app.schemas.auth import UserBase

#: Longer than a job can wait in the queue and then run; its progress is kept for an hour
STARTER_TTL = 24 * 3600


def _starter_key(job_id: str) -> str:
    return f"classification:starter:{job_id}"


def _refuse(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)


def _as_uuid(value, what: str) -> UUID:
    try:
        return UUID(value)
    except (TypeError, ValueError, AttributeError):
        raise _refuse(f"Invalid {what}: {value!r}") from None


def _mapped_tag_ids(config: dict) -> list[UUID]:
    """The existing tags the worker would put on images under this mapping."""
    chosen = config.get("uncategorized") or {}
    mapping = config.get("existingCategoryTagMapping") or {}
    if not isinstance(chosen, dict) or not isinstance(mapping, dict):
        raise _refuse("Invalid label_mapping_config")
    if not all(isinstance(entry, dict) for entry in chosen.values()):
        raise _refuse("Invalid label_mapping_config")
    named = [
        entry.get("existingTagId") for entry in chosen.values() if entry.get("action") == "existing"
    ]
    return [_as_uuid(value, "tag id") for value in [*named, *mapping.values()] if value]


class BatchClassificationService:
    """Checks made before a batch classification is queued, and on reading its progress."""

    @staticmethod
    async def require_within_project(
        connection: AsyncConnection,
        project_id: int,
        image_ids: list,
        label_mapping_config,
    ) -> None:
        """Refuse images outside the project's pool and mapped tags of another project.

        The worker writes whatever it is given, so this is the only place that keeps one project's job out of another.
        """
        ids = [_as_uuid(value, "image id") for value in image_ids]
        outside = await ProjectImageRepository.first_not_in_pool(connection, project_id, ids)
        if outside:
            raise _refuse(f"Image {outside} is not in this project")

        if label_mapping_config is None:
            return
        if not isinstance(label_mapping_config, dict):
            raise _refuse("Invalid label_mapping_config")
        tag_ids = _mapped_tag_ids(label_mapping_config)
        if tag_ids:
            own = await TagRepository.ids_in_project(connection, project_id, tag_ids)
            foreign = next((tag_id for tag_id in tag_ids if tag_id not in own), None)
            if foreign:
                raise _refuse(f"Tag {foreign} is not a tag of this project")

    @staticmethod
    async def remember_starter(redis: Redis, job_id: str, user: UserBase) -> None:
        await redis.set(_starter_key(job_id), str(user.id), ex=STARTER_TTL)

    @staticmethod
    async def require_starter(redis: Redis, job_id: str, user: UserBase) -> None:
        """A job is visible to whoever started it and to admins; to anyone else it does not exist."""
        if user.role == "admin":
            return
        if await redis.get(_starter_key(job_id)) != str(user.id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
