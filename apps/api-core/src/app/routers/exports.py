"""Export router with CRUD operations for exports and saved filters."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from fastapi.responses import FileResponse

from app.dependencies.auth import get_current_active_user, only_reads
from app.dependencies.database import TransactionConn
from app.dependencies.rbac import ProjectPermission
from app.helpers.response_api import JsonResponse
from app.repositories.export import ExportRepository, SavedFilterRepository
from app.schemas.auth import UserBase
from app.schemas.export import (
    ClassificationOptionsResponse,
    ExportCreate,
    ExportListResponse,
    ExportPreview,
    ExportResponse,
    ExportSortBy,
    SavedFilterCreate,
    SavedFilterResponse,
    SavedFilterUpdate,
    SortOrder,
)
from app.services.dataset_version import DatasetVersionService
from app.services.export import ExportService
from app.services.saved_filter import SavedFilterService

router = APIRouter(prefix="/api/v1/projects", tags=["Exports"])


# ============================================================================
# Saved Filters CRUD
# ============================================================================
@router.get(
    "/{project_id}/saved-filters",
    response_model=JsonResponse[list[SavedFilterResponse], None],
)
async def list_saved_filters(
    project: Annotated[dict, Depends(ProjectPermission("viewer"))],
    connection: TransactionConn,
):
    """List all saved filters for a project."""
    filters = await SavedFilterRepository.list_for_project(connection, project["id"])
    return JsonResponse(
        data=[SavedFilterResponse(**f) for f in filters],
        message=f"Found {len(filters)} saved filter(s)",
        status_code=status.HTTP_200_OK,
    )


@router.post(
    "/{project_id}/saved-filters",
    response_model=JsonResponse[SavedFilterResponse, None],
)
async def create_saved_filter(
    project: Annotated[dict, Depends(ProjectPermission("annotator"))],
    payload: SavedFilterCreate,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Create a new saved filter."""
    filter_data = await SavedFilterService.create(
        connection, project["id"], payload, current_user.id
    )

    return JsonResponse(
        data=SavedFilterResponse(**filter_data),
        message="Saved filter created successfully",
        status_code=status.HTTP_201_CREATED,
    )


@router.get(
    "/{project_id}/saved-filters/{filter_id}",
    response_model=JsonResponse[SavedFilterResponse, None],
)
async def get_saved_filter(
    project: Annotated[dict, Depends(ProjectPermission("viewer"))],
    filter_id: UUID,
    connection: TransactionConn,
):
    """Get a saved filter by ID."""
    filter_data = await SavedFilterService.get(connection, project["id"], filter_id)
    return JsonResponse(
        data=SavedFilterResponse(**filter_data),
        message="Saved filter retrieved",
        status_code=status.HTTP_200_OK,
    )


@router.patch(
    "/{project_id}/saved-filters/{filter_id}",
    response_model=JsonResponse[SavedFilterResponse, None],
)
async def update_saved_filter(
    project: Annotated[dict, Depends(ProjectPermission("annotator"))],
    filter_id: UUID,
    payload: SavedFilterUpdate,
    connection: TransactionConn,
):
    """Update a saved filter."""
    updated = await SavedFilterService.update(connection, project["id"], filter_id, payload)

    return JsonResponse(
        data=SavedFilterResponse(**updated),
        message="Saved filter updated",
        status_code=status.HTTP_200_OK,
    )


@router.delete(
    "/{project_id}/saved-filters/{filter_id}",
    response_model=JsonResponse[None, None],
)
async def delete_saved_filter(
    project: Annotated[dict, Depends(ProjectPermission("maintainer"))],
    filter_id: UUID,
    connection: TransactionConn,
):
    """Delete a saved filter."""
    await SavedFilterService.delete(connection, project["id"], filter_id)

    return JsonResponse(
        data=None,
        message="Saved filter deleted",
        status_code=status.HTTP_200_OK,
    )


# ============================================================================
# Exports CRUD
# ============================================================================
@router.post(
    "/{project_id}/exports/preview",
    response_model=JsonResponse[ExportPreview, None],
)
@only_reads
async def preview_export(
    project: Annotated[dict, Depends(ProjectPermission("annotator", whole_project=True))],
    payload: ExportCreate,
    connection: TransactionConn,
):
    """Preview export counts without creating the export."""
    service = ExportService()
    preview = await service.preview_export(connection, project["id"], payload)

    return JsonResponse(
        data=preview,
        message="Export preview generated",
        status_code=status.HTTP_200_OK,
    )


# NOTE: This route MUST come before /{project_id}/exports/{export_id} to avoid
# "classification-options" being parsed as a UUID
@router.get(
    "/{project_id}/exports/classification-options",
    response_model=JsonResponse[ClassificationOptionsResponse, None],
)
async def get_classification_options(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
):
    """Get available classification options for export wizard."""
    options = await ExportService().classification_options(connection, project["id"])

    return JsonResponse(
        data=ClassificationOptionsResponse(**options),
        message="Classification options retrieved",
        status_code=status.HTTP_200_OK,
    )


@router.post(
    "/{project_id}/exports",
    response_model=JsonResponse[ExportResponse, None],
)
async def create_export(
    project: Annotated[dict, Depends(ProjectPermission("maintainer", whole_project=True))],
    payload: ExportCreate,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Create a new export job."""
    service = ExportService()
    export_data = await service.create_export(connection, project["id"], payload, current_user.id)

    return JsonResponse(
        data=ExportResponse(**export_data),
        message="Export job created and queued",
        status_code=status.HTTP_202_ACCEPTED,
    )


@router.get(
    "/{project_id}/exports",
    response_model=JsonResponse[ExportListResponse, None],
)
async def list_exports(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    status_filter: str | None = Query(default=None, alias="status"),
    export_mode: str | None = Query(default=None),
    sort_by: ExportSortBy = Query(default=ExportSortBy.CREATED_AT),
    sort_order: SortOrder = Query(default=SortOrder.DESC),
):
    """List export history for a project with optional filtering and sorting."""
    exports_list, total = await ExportRepository.list_for_project(
        connection,
        project["id"],
        page=page,
        page_size=page_size,
        status=status_filter,
        export_mode=export_mode,
        sort_by=sort_by.value,
        sort_order=sort_order.value,
    )

    return JsonResponse(
        data=ExportListResponse(
            exports=[ExportResponse(**e) for e in exports_list],
            total=total,
            page=page,
            page_size=page_size,
        ),
        message=f"Found {total} export(s)",
        status_code=status.HTTP_200_OK,
    )


@router.get(
    "/{project_id}/exports/{export_id}",
    response_model=JsonResponse[ExportResponse, None],
)
async def get_export(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    export_id: UUID,
    connection: TransactionConn,
):
    """Get an export by ID."""
    export_data = await ExportService().get_export(connection, project["id"], export_id)
    return JsonResponse(
        data=ExportResponse(**export_data),
        message="Export retrieved",
        status_code=status.HTTP_200_OK,
    )


@router.get("/{project_id}/exports/{export_id}/download")
async def download_export(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    export_id: UUID,
    connection: TransactionConn,
):
    """Download export artifact."""
    full_path = await ExportService().artifact_file(connection, project["id"], export_id)
    await DatasetVersionService.count_download(connection, export_id)

    return FileResponse(
        path=full_path,
        filename=full_path.name,
        media_type="application/zip",
    )


@router.delete(
    "/{project_id}/exports/{export_id}",
    response_model=JsonResponse[None, None],
)
async def delete_export(
    project: Annotated[dict, Depends(ProjectPermission("maintainer", whole_project=True))],
    export_id: UUID,
    connection: TransactionConn,
):
    """Delete an export and its artifact."""
    await ExportService().delete_export(connection, project["id"], export_id)

    return JsonResponse(
        data=None,
        message="Export deleted",
        status_code=status.HTTP_200_OK,
    )
