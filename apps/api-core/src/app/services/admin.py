"""User management for administrators.

The routes are already admin-only; the rules here keep an admin from locking themself out.
"""

from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncConnection

from app.repositories.project import ProjectRepository
from app.repositories.user import UserAssignmentRepository, UserAsyncRepository
from app.schemas.auth import UserBase, UserRole

VALID_ROLES = (UserRole.ADMIN, UserRole.MEMBER, UserRole.ANNOTATOR)
DONE_JOB_STATUSES = ["completed", "approved"]


def _bad_request(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)


def _not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")


class AdminService:
    """Business rules for managing accounts."""

    @staticmethod
    async def list_users(connection: AsyncConnection) -> list[dict]:
        return await UserAsyncRepository.list_all(connection)

    @staticmethod
    async def set_role(
        connection: AsyncConnection, user_id: UUID, role: str, current_user: UserBase
    ) -> dict:
        if role not in VALID_ROLES:
            raise _bad_request(f"Invalid role. Must be one of: {', '.join(VALID_ROLES)}")
        if user_id == current_user.id and role != UserRole.ADMIN:
            raise _bad_request("Cannot remove your own admin role")

        user = await UserAsyncRepository.set_fields(connection, user_id, {"role": role})
        if not user:
            raise _not_found()
        return user

    @staticmethod
    async def set_active(
        connection: AsyncConnection, user_id: UUID, is_active: bool, current_user: UserBase
    ) -> dict:
        if user_id == current_user.id and not is_active:
            raise _bad_request("Cannot deactivate your own account")

        user = await UserAsyncRepository.set_fields(connection, user_id, {"is_active": is_active})
        if not user:
            raise _not_found()
        return user

    @staticmethod
    async def delete_user(
        connection: AsyncConnection,
        user_id: UUID,
        current_user: UserBase,
        delete_projects: bool = False,
    ) -> None:
        """Delete an account. The projects it owns go with it, so that needs `delete_projects`."""
        if user_id == current_user.id:
            raise _bad_request("Cannot delete your own account")
        if not delete_projects:
            owned = await ProjectRepository.list_owned_names(connection, user_id)
            if owned:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"This user owns {len(owned)} project(s): {', '.join(owned)}. Deleting the user would delete them and everything in them; repeat the request with delete_projects=true to do that.",
                )
        if not await UserAsyncRepository.delete(connection, user_id):
            raise _not_found()

    @staticmethod
    async def user_activity(connection: AsyncConnection, user_id: UUID) -> dict:
        """Assignment counts, completion rate (whole percent, rounded down) and latest items."""
        counts = await UserAssignmentRepository.counts(connection, user_id, DONE_JOB_STATUSES)
        assigned = counts["assigned_jobs"]
        rate = int((counts["completed_jobs"] / assigned) * 100) if assigned > 0 else 0
        recent = await UserAssignmentRepository.recent(connection, user_id)
        return {
            **counts,
            "completion_rate": rate,
            "recent_items": [
                {**item, "updated_at": item["updated_at"].isoformat() if item["updated_at"] else ""}
                for item in recent
            ],
        }
