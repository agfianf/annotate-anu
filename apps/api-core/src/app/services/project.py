"""Projects and what hangs off them: labels, members and the activity log.

Role checks by project live in :mod:`app.dependencies.rbac`; the rules here are the rest.
"""

from datetime import datetime, timezone
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import Table
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.rbac import ROLE_HIERARCHY
from app.models.project import labels, project_members, projects
from app.repositories.activity import ProjectActivityRepository
from app.repositories.project import LabelRepository, ProjectMemberRepository, ProjectRepository
from app.repositories.tag_category import TagCategoryRepository
from app.repositories.user import UserAsyncRepository
from app.schemas.auth import UserBase, UserRole

PROJECT_CREATOR_ROLES = (UserRole.ADMIN, UserRole.MEMBER)
ACTIVITY_KEPT_PER_PROJECT = 365


def _not_found(what: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{what} not found")


def _bad_request(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)


def _unprocessable(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)


def require_values(table: Table, data: dict) -> None:
    """Refuse an explicit null for a column of `table` that cannot hold one."""
    for field, value in data.items():
        if value is None and field in table.c and not table.c[field].nullable:
            raise _unprocessable(f"{field}: cannot be null")


async def require_user(connection: AsyncConnection, user_id: UUID) -> None:
    """Refuse a request body that names a user who does not exist."""
    if not await UserAsyncRepository.get_by_id(connection, user_id):
        raise _bad_request("User not found")


def _require_known_role(role: str) -> None:
    if role not in ROLE_HIERARCHY:
        raise _unprocessable(f"role: must be one of {', '.join(ROLE_HIERARCHY)}")


class ProjectService:
    """Business rules for projects, labels, members and activity."""

    # ------------------------------------------------------------------ projects

    @staticmethod
    async def list_for_user(
        connection: AsyncConnection, user_id: UUID, include_archived: bool
    ) -> list[dict]:
        return await ProjectRepository.list_for_user(connection, user_id, include_archived)

    @staticmethod
    async def create(connection: AsyncConnection, data: dict, current_user: UserBase) -> dict:
        """Create a project with its creator as maintainer and the default tag category."""
        if current_user.role not in PROJECT_CREATOR_ROLES:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only admins and members can create projects",
            )
        try:
            project = await ProjectRepository.create(
                connection, {**data, "owner_id": current_user.id}
            )
            await ProjectMemberRepository.create(
                connection, project["id"], {"user_id": current_user.id, "role": "maintainer"}
            )
            await TagCategoryRepository.create(
                connection,
                project["id"],
                {
                    "id": uuid4(),
                    "name": "uncategorized",
                    "display_name": "Uncategorized",
                    "color": "#9CA3AF",
                    "sidebar_order": -1,  # Show first
                    "created_at": datetime.now(timezone.utc),
                },
            )
        except ValueError as e:
            raise _bad_request(str(e))
        return project

    @staticmethod
    async def describe(connection: AsyncConnection, project: dict) -> dict:
        """The project plus its labels, member and task counts and the caller's role."""
        project_id = project["id"]
        return {
            **{k: v for k, v in project.items() if not k.startswith("_")},
            "labels": await LabelRepository.list_for_project(connection, project_id),
            "member_count": await ProjectMemberRepository.get_member_count(connection, project_id),
            "task_count": await ProjectRepository.get_task_count(connection, project_id),
            "user_role": project.get("_user_role", "viewer"),
        }

    @staticmethod
    async def update(
        connection: AsyncConnection, project: dict, data: dict, current_user: UserBase
    ) -> dict:
        """Change a project. Archiving or unarchiving this way takes the same right as /archive."""
        require_values(projects, data)
        archived = data.get("is_archived", project["is_archived"])
        if archived != project["is_archived"] and current_user.role != UserRole.ADMIN:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN, detail="Admin access required"
            )
        return await ProjectRepository.update(connection, project["id"], data)

    @staticmethod
    async def require(connection: AsyncConnection, project_id: int) -> dict:
        project = await ProjectRepository.get_by_id(connection, project_id)
        if not project:
            raise _not_found("Project")
        return project

    @staticmethod
    async def set_archived(connection: AsyncConnection, project_id: int, archived: bool) -> dict:
        await ProjectService.require(connection, project_id)
        return await ProjectRepository.update(connection, project_id, {"is_archived": archived})

    @staticmethod
    async def delete(connection: AsyncConnection, project_id: int) -> None:
        """Delete an archived project and everything under it."""
        project = await ProjectService.require(connection, project_id)
        if not project["is_archived"]:
            raise _bad_request("Project must be archived before deletion")
        await ProjectRepository.delete(connection, project_id)

    # ------------------------------------------------------------------ labels

    @staticmethod
    async def list_labels(connection: AsyncConnection, project_id: int) -> list[dict]:
        return await LabelRepository.list_for_project(connection, project_id)

    @staticmethod
    async def create_label(connection: AsyncConnection, project_id: int, data: dict) -> dict:
        try:
            return await LabelRepository.create(connection, project_id, data)
        except ValueError as e:
            raise _bad_request(str(e))

    @staticmethod
    async def require_label(connection: AsyncConnection, project_id: int, label_id: UUID) -> dict:
        """A label of this project; one belonging to another project counts as missing."""
        label = await LabelRepository.get_by_id(connection, label_id)
        if not label or label["project_id"] != project_id:
            raise _not_found("Label")
        return label

    @staticmethod
    async def update_label(connection: AsyncConnection, label_id: UUID, data: dict) -> dict:
        require_values(labels, data)
        try:
            return await LabelRepository.update(connection, label_id, data)
        except ValueError as e:
            raise _bad_request(str(e))

    @staticmethod
    async def delete_label(connection: AsyncConnection, project_id: int, label_id: UUID) -> None:
        await ProjectService.require_label(connection, project_id, label_id)
        await LabelRepository.delete(connection, label_id)

    # ------------------------------------------------------------------ members

    @staticmethod
    async def list_members(connection: AsyncConnection, project_id: int) -> list[dict]:
        return await ProjectMemberRepository.list_with_users(connection, project_id)

    @staticmethod
    async def list_available_users(connection: AsyncConnection, project_id: int) -> list[dict]:
        return await UserAsyncRepository.list_active_outside_project(connection, project_id)

    @staticmethod
    async def add_member(connection: AsyncConnection, project_id: int, data: dict) -> dict:
        _require_known_role(data["role"])
        await require_user(connection, data["user_id"])
        try:
            return await ProjectMemberRepository.create(connection, project_id, data)
        except ValueError as e:
            raise _bad_request(str(e))

    @staticmethod
    async def require_member(connection: AsyncConnection, project_id: int, member_id: UUID) -> dict:
        """A membership of this project; one belonging to another project counts as missing."""
        member = await ProjectMemberRepository.get_by_id(connection, member_id)
        if not member or member["project_id"] != project_id:
            raise _not_found("Member")
        return member

    @staticmethod
    async def update_member(connection: AsyncConnection, member_id: UUID, data: dict) -> dict:
        require_values(project_members, data)
        if "role" in data:
            _require_known_role(data["role"])
        return await ProjectMemberRepository.update(connection, member_id, data)

    @staticmethod
    async def remove_member(connection: AsyncConnection, project_id: int, member_id: UUID) -> None:
        await ProjectService.require_member(connection, project_id, member_id)
        await ProjectMemberRepository.delete(connection, member_id)

    # ------------------------------------------------------------------ activity

    @staticmethod
    async def list_activity(
        connection: AsyncConnection, project_id: int, limit: int, offset: int
    ) -> tuple[list[dict], int]:
        """One page of activity, newest first, and the number of entries in all."""
        activities = await ProjectActivityRepository.list_for_project(
            connection, project_id, limit=limit, offset=offset
        )
        return activities, await ProjectActivityRepository.count_for_project(connection, project_id)

    @staticmethod
    async def log_activity(
        connection: AsyncConnection, project_id: int, actor: UserBase, data: dict
    ) -> dict:
        """Add an entry and drop the oldest ones beyond the per-project cap."""
        activity = await ProjectActivityRepository.create(
            connection,
            project_id,
            actor_id=actor.id,
            actor_name=actor.full_name or actor.username,
            data=data,
        )
        await ProjectActivityRepository.cleanup_old(
            connection, project_id, keep_count=ACTIVITY_KEPT_PER_PROJECT
        )
        return activity
