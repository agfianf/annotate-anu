"""Admin router for user management (admin only)."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel

from app.dependencies.auth import get_admin_user, get_signed_in_admin
from app.dependencies.database import TransactionConn
from app.helpers.response_api import JsonResponse
from app.schemas.auth import UserBase, UserResponse
from app.services.admin import AdminService

router = APIRouter(prefix="/api/v1/admin", tags=["Admin"])


# ============================================================================
# Schemas
# ============================================================================
class RoleUpdate(BaseModel):
    """Schema for updating user role."""

    role: str


class ActiveUpdate(BaseModel):
    """Schema for toggling user active status."""

    is_active: bool


class RecentActivityItem(BaseModel):
    """Schema for a recent activity item."""

    id: int
    type: str  # 'task' or 'job'
    name: str
    status: str
    updated_at: str


class UserActivityResponse(BaseModel):
    """Schema for user activity response."""

    assigned_tasks: int
    assigned_jobs: int
    completed_jobs: int
    completion_rate: int
    recent_items: list[RecentActivityItem]


# ============================================================================
# User Management
# ============================================================================
@router.get("/users", response_model=JsonResponse[list[UserResponse], None])
async def list_users(
    current_user: Annotated[UserBase, Depends(get_admin_user)],
    connection: TransactionConn,
):
    """List all users. Admin only.

    Returns
    -------
    JsonResponse[list[UserResponse], None]
        List of all users
    """
    accounts = await AdminService.list_users(connection)
    return JsonResponse(
        data=[UserResponse(**u) for u in accounts],
        message=f"Found {len(accounts)} user(s)",
        status_code=status.HTTP_200_OK,
    )


@router.patch("/users/{user_id}/role", response_model=JsonResponse[UserResponse, None])
async def update_user_role(
    user_id: UUID,
    payload: RoleUpdate,
    current_user: Annotated[UserBase, Depends(get_signed_in_admin)],
    connection: TransactionConn,
):
    """Update user role. Admin only. Needs a sign-in, not a personal access token.

    Parameters
    ----------
    user_id : UUID
        User ID to update
    payload : RoleUpdate
        New role

    Returns
    -------
    JsonResponse[UserResponse, None]
        Updated user
    """
    user = await AdminService.set_role(connection, user_id, payload.role, current_user)
    return JsonResponse(
        data=UserResponse(**user),
        message="User role updated",
        status_code=status.HTTP_200_OK,
    )


@router.patch("/users/{user_id}/active", response_model=JsonResponse[UserResponse, None])
async def toggle_user_active(
    user_id: UUID,
    payload: ActiveUpdate,
    current_user: Annotated[UserBase, Depends(get_signed_in_admin)],
    connection: TransactionConn,
):
    """Toggle user active status. Admin only. Needs a sign-in, not a personal access token.

    Parameters
    ----------
    user_id : UUID
        User ID to update
    payload : ActiveUpdate
        New active status

    Returns
    -------
    JsonResponse[UserResponse, None]
        Updated user
    """
    user = await AdminService.set_active(connection, user_id, payload.is_active, current_user)
    return JsonResponse(
        data=UserResponse(**user),
        message=f"User {'activated' if payload.is_active else 'deactivated'}",
        status_code=status.HTTP_200_OK,
    )


@router.delete("/users/{user_id}")
async def delete_user(
    user_id: UUID,
    current_user: Annotated[UserBase, Depends(get_admin_user)],
    connection: TransactionConn,
    delete_projects: bool = False,
):
    """Delete a user. Admin only.

    Parameters
    ----------
    user_id : UUID
        User ID to delete
    delete_projects : bool
        Required when the user owns projects, which are deleted with them; 409 without it

    Returns
    -------
    JsonResponse[dict, None]
        Success confirmation
    """
    await AdminService.delete_user(connection, user_id, current_user, delete_projects)
    return JsonResponse(
        data={"deleted": True},
        message="User deleted",
        status_code=status.HTTP_200_OK,
    )


@router.get("/users/{user_id}/activity", response_model=JsonResponse[UserActivityResponse, None])
async def get_user_activity(
    user_id: UUID,
    current_user: Annotated[UserBase, Depends(get_admin_user)],
    connection: TransactionConn,
):
    """Get user activity stats. Admin only.

    Parameters
    ----------
    user_id : UUID
        User ID to get activity for

    Returns
    -------
    JsonResponse[UserActivityResponse, None]
        User activity stats including assigned tasks, jobs, and completion rate
    """
    activity = await AdminService.user_activity(connection, user_id)
    return JsonResponse(
        data=UserActivityResponse(**activity),
        message="User activity retrieved",
        status_code=status.HTTP_200_OK,
    )
