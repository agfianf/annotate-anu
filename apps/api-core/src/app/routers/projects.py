"""Project router with CRUD operations."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel

from app.dependencies.auth import get_admin_user, get_current_active_user
from app.dependencies.database import TransactionConn
from app.dependencies.rbac import ProjectPermission
from app.helpers.response_api import JsonResponse
from app.schemas.activity import ActivityListMeta, ProjectActivityCreate, ProjectActivityResponse
from app.schemas.auth import UserBase
from app.schemas.project import (
    LabelCreate,
    LabelResponse,
    LabelUpdate,
    ProjectCreate,
    ProjectDetailResponse,
    ProjectMemberCreate,
    ProjectMemberResponse,
    ProjectMemberUpdate,
    ProjectResponse,
    ProjectUpdate,
)
from app.services.project import ProjectService

router = APIRouter(prefix="/api/v1/projects", tags=["Projects"])


# ============================================================================
# Project CRUD
# ============================================================================
@router.get("", response_model=JsonResponse[list[ProjectResponse], None])
async def list_projects(
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
    include_archived: bool = False,
):
    """List projects accessible to current user."""
    projects = await ProjectService.list_for_user(connection, current_user.id, include_archived)
    return JsonResponse(
        data=[ProjectResponse(**p) for p in projects],
        message=f"Found {len(projects)} project(s)",
        status_code=status.HTTP_200_OK,
    )


@router.post("", response_model=JsonResponse[ProjectResponse, None])
async def create_project(
    payload: ProjectCreate,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Create a new project."""
    project = await ProjectService.create(connection, payload.model_dump(), current_user)
    return JsonResponse(
        data=ProjectResponse(**project),
        message="Project created successfully",
        status_code=status.HTTP_201_CREATED,
    )


@router.get("/{project_id}", response_model=JsonResponse[ProjectDetailResponse, None])
async def get_project(
    project: Annotated[dict, Depends(ProjectPermission("viewer"))],
    connection: TransactionConn,
):
    """Get project details with labels and counts."""
    detail = await ProjectService.describe(connection, project)
    return JsonResponse(
        data=ProjectDetailResponse(**detail),
        message="Project retrieved successfully",
        status_code=status.HTTP_200_OK,
    )


@router.patch("/{project_id}", response_model=JsonResponse[ProjectResponse, None])
async def update_project(
    payload: ProjectUpdate,
    project: Annotated[dict, Depends(ProjectPermission("maintainer"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Update a project. Requires maintainer role; changing is_archived requires admin."""
    update_data = payload.model_dump(exclude_unset=True)
    if not update_data:
        return JsonResponse(
            data=ProjectResponse(**{k: v for k, v in project.items() if not k.startswith("_")}),
            message="No changes",
            status_code=status.HTTP_200_OK,
        )

    updated = await ProjectService.update(connection, project, update_data, current_user)
    return JsonResponse(
        data=ProjectResponse(**updated),
        message="Project updated successfully",
        status_code=status.HTTP_200_OK,
    )


@router.post("/{project_id}/archive", response_model=JsonResponse[ProjectResponse, None])
async def archive_project(
    project_id: int,
    current_user: Annotated[UserBase, Depends(get_admin_user)],
    connection: TransactionConn,
):
    """Archive a project. Requires admin role."""
    updated = await ProjectService.set_archived(connection, project_id, True)
    return JsonResponse(
        data=ProjectResponse(**updated),
        message="Project archived successfully",
        status_code=status.HTTP_200_OK,
    )


@router.post("/{project_id}/unarchive", response_model=JsonResponse[ProjectResponse, None])
async def unarchive_project(
    project_id: int,
    current_user: Annotated[UserBase, Depends(get_admin_user)],
    connection: TransactionConn,
):
    """Unarchive a project. Requires admin role."""
    updated = await ProjectService.set_archived(connection, project_id, False)
    return JsonResponse(
        data=ProjectResponse(**updated),
        message="Project unarchived successfully",
        status_code=status.HTTP_200_OK,
    )


@router.delete("/{project_id}")
async def delete_project(
    project_id: int,
    current_user: Annotated[UserBase, Depends(get_admin_user)],
    connection: TransactionConn,
):
    """Delete a project. Requires admin role and archived status."""
    await ProjectService.delete(connection, project_id)
    return JsonResponse(
        data={"deleted": True},
        message="Project deleted successfully",
        status_code=status.HTTP_200_OK,
    )


# ============================================================================
# Labels
# ============================================================================
@router.get("/{project_id}/labels", response_model=JsonResponse[list[LabelResponse], None])
async def list_labels(
    project: Annotated[dict, Depends(ProjectPermission("viewer"))],
    connection: TransactionConn,
):
    """List all labels for a project."""
    labels = await ProjectService.list_labels(connection, project["id"])
    return JsonResponse(
        data=[LabelResponse(**lb) for lb in labels],
        message=f"Found {len(labels)} label(s)",
        status_code=status.HTTP_200_OK,
    )


@router.post("/{project_id}/labels", response_model=JsonResponse[LabelResponse, None])
async def create_label(
    payload: LabelCreate,
    project: Annotated[dict, Depends(ProjectPermission("maintainer"))],
    connection: TransactionConn,
):
    """Create a new label. Requires maintainer role."""
    label = await ProjectService.create_label(connection, project["id"], payload.model_dump())
    return JsonResponse(
        data=LabelResponse(**label),
        message="Label created successfully",
        status_code=status.HTTP_201_CREATED,
    )


@router.patch("/{project_id}/labels/{label_id}", response_model=JsonResponse[LabelResponse, None])
async def update_label(
    label_id: UUID,
    payload: LabelUpdate,
    project: Annotated[dict, Depends(ProjectPermission("maintainer", whole_project=True))],
    connection: TransactionConn,
):
    """Update a label, which every job uses. Requires maintainer role on the whole project."""
    label = await ProjectService.require_label(connection, project["id"], label_id)

    update_data = payload.model_dump(exclude_unset=True)
    if not update_data:
        return JsonResponse(
            data=LabelResponse(**label), message="No changes", status_code=status.HTTP_200_OK
        )

    updated = await ProjectService.update_label(connection, label_id, update_data)
    return JsonResponse(
        data=LabelResponse(**updated),
        message="Label updated successfully",
        status_code=status.HTTP_200_OK,
    )


@router.delete("/{project_id}/labels/{label_id}")
async def delete_label(
    label_id: UUID,
    project: Annotated[dict, Depends(ProjectPermission("maintainer", whole_project=True))],
    connection: TransactionConn,
):
    """Delete a label with its annotations in every job. Requires maintainer role on the whole project."""
    await ProjectService.delete_label(connection, project["id"], label_id)
    return JsonResponse(
        data={"deleted": True}, message="Label deleted", status_code=status.HTTP_200_OK
    )


# ============================================================================
# Members
# ============================================================================
@router.get("/{project_id}/members", response_model=JsonResponse[list[ProjectMemberResponse], None])
async def list_members(
    project: Annotated[dict, Depends(ProjectPermission("viewer"))],
    connection: TransactionConn,
):
    """List all members of a project with user info."""
    members = await ProjectService.list_members(connection, project["id"])
    return JsonResponse(
        data=[ProjectMemberResponse(**m) for m in members],
        message=f"Found {len(members)} member(s)",
        status_code=status.HTTP_200_OK,
    )


# Schema for available user (minimal info for dropdown)
class AvailableUser(BaseModel):
    id: str
    email: str
    username: str
    full_name: str | None


@router.get("/{project_id}/available-users", response_model=JsonResponse[list[AvailableUser], None])
async def list_available_users(
    project: Annotated[dict, Depends(ProjectPermission("maintainer"))],
    connection: TransactionConn,
):
    """List active users not already members of the project. Requires maintainer role."""
    accounts = await ProjectService.list_available_users(connection, project["id"])
    return JsonResponse(
        data=[AvailableUser(**{**u, "id": str(u["id"])}) for u in accounts],
        message=f"Found {len(accounts)} available user(s)",
        status_code=status.HTTP_200_OK,
    )


@router.post("/{project_id}/members", response_model=JsonResponse[ProjectMemberResponse, None])
async def add_member(
    payload: ProjectMemberCreate,
    project: Annotated[dict, Depends(ProjectPermission("owner"))],
    connection: TransactionConn,
):
    """Add a member to a project. Requires owner role."""
    member = await ProjectService.add_member(connection, project["id"], payload.model_dump())
    return JsonResponse(
        data=ProjectMemberResponse(**member),
        message="Member added successfully",
        status_code=status.HTTP_201_CREATED,
    )


@router.patch(
    "/{project_id}/members/{member_id}", response_model=JsonResponse[ProjectMemberResponse, None]
)
async def update_member(
    member_id: UUID,
    payload: ProjectMemberUpdate,
    project: Annotated[dict, Depends(ProjectPermission("owner"))],
    connection: TransactionConn,
):
    """Update a member's role. Requires owner role."""
    member = await ProjectService.require_member(connection, project["id"], member_id)

    update_data = payload.model_dump(exclude_unset=True)
    if not update_data:
        return JsonResponse(
            data=ProjectMemberResponse(**member),
            message="No changes",
            status_code=status.HTTP_200_OK,
        )

    updated = await ProjectService.update_member(connection, member_id, update_data)
    return JsonResponse(
        data=ProjectMemberResponse(**updated),
        message="Member updated successfully",
        status_code=status.HTTP_200_OK,
    )


@router.delete("/{project_id}/members/{member_id}")
async def remove_member(
    member_id: UUID,
    project: Annotated[dict, Depends(ProjectPermission("owner"))],
    connection: TransactionConn,
):
    """Remove a member from a project. Requires owner role."""
    await ProjectService.remove_member(connection, project["id"], member_id)
    return JsonResponse(
        data={"deleted": True}, message="Member removed", status_code=status.HTTP_200_OK
    )


# ============================================================================
# Activity / History
# ============================================================================
@router.get(
    "/{project_id}/activity",
    response_model=JsonResponse[list[ProjectActivityResponse], ActivityListMeta],
)
async def list_activity(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    limit: int = Query(default=100, le=365, ge=1, description="Max activities to return"),
    offset: int = Query(default=0, ge=0, description="Offset for pagination"),
):
    """List project activity/history. Returns up to 365 most recent entries."""
    activities, total = await ProjectService.list_activity(
        connection, project["id"], limit=limit, offset=offset
    )
    return JsonResponse(
        data=[ProjectActivityResponse(**a) for a in activities],
        message=f"Found {len(activities)} of {total} activity entries",
        status_code=status.HTTP_200_OK,
        meta=ActivityListMeta(total=total, limit=limit, offset=offset),
    )


@router.post("/{project_id}/activity", response_model=JsonResponse[ProjectActivityResponse, None])
async def create_activity(
    payload: ProjectActivityCreate,
    project: Annotated[dict, Depends(ProjectPermission("annotator"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Log a project activity entry. Used internally when tasks/jobs change."""
    activity = await ProjectService.log_activity(
        connection, project["id"], current_user, payload.model_dump()
    )
    return JsonResponse(
        data=ProjectActivityResponse(**activity),
        message="Activity logged successfully",
        status_code=status.HTTP_201_CREATED,
    )
