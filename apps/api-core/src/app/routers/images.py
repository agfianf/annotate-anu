"""Image router with CRUD and bulk operations."""

from typing import Annotated
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.auth import get_current_active_user
from app.dependencies.database import TransactionConn
from app.dependencies.rbac import ImagePermission, JobPermission
from app.helpers.kept_file import ASK_EACH_TIME, kept_by_browser
from app.helpers.response_api import JsonResponse
from app.repositories.image import ImageRepository
from app.schemas.auth import UserBase
from app.schemas.image import (
    ImageBulkCreate,
    ImageCreate,
    ImageListResponse,
    ImageResponse,
    ImageUpdate,
)
from app.services.history import Action, record
from app.services.image_file import require_key_in_share, require_relative_path, resolve_image_path
from app.services.thumbnail import ThumbnailService

router = APIRouter(prefix="/api/v1", tags=["Images"])


@router.get("/jobs/{job_id}/images", response_model=JsonResponse[ImageListResponse, None])
async def list_images(
    job: Annotated[dict, Depends(JobPermission("viewer"))],
    connection: TransactionConn,
    page: int = 1,
    page_size: int = 50,
    annotated_only: bool | None = None,
):
    """List images for a job with pagination."""
    if page < 1:
        page = 1
    # Clamp rather than reset, so an oversized request returns the max, not the default
    page_size = max(1, min(page_size, 200))

    images_list, total = await ImageRepository.list_for_job(
        connection, job["id"], page=page, page_size=page_size, annotated_only=annotated_only
    )

    response = ImageListResponse(
        images=[ImageResponse(**img) for img in images_list],
        total=total,
        page=page,
        page_size=page_size,
    )

    return JsonResponse(
        data=response,
        message=f"Found {total} image(s)",
        status_code=status.HTTP_200_OK,
    )


def _require_usable_paths(image: ImageCreate) -> None:
    require_relative_path(image.filename)
    require_key_in_share(image.s3_key)
    if image.thumbnail_s3_key:
        require_key_in_share(image.thumbnail_s3_key, "thumbnail_s3_key")


async def _record(
    connection: AsyncConnection, job: dict, user_id: UUID, action: Action, count: int
) -> None:
    await record(
        connection,
        job["_project"]["id"],
        user_id,
        "images",
        action,
        task=job["_task"],
        job=job,
        detail={"count": count},
    )


@router.post("/jobs/{job_id}/images", response_model=JsonResponse[ImageResponse, None])
async def create_image(
    payload: ImageCreate,
    job: Annotated[dict, Depends(JobPermission("maintainer"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Add an image to a job. Requires maintainer role."""
    _require_usable_paths(payload)
    image = await ImageRepository.create(connection, job["id"], payload.model_dump())
    await _record(connection, job, current_user.id, "added", 1)
    return JsonResponse(
        data=ImageResponse(**image),
        message="Image created successfully",
        status_code=status.HTTP_201_CREATED,
    )


@router.post("/jobs/{job_id}/images/bulk", response_model=JsonResponse[list[ImageResponse], None])
async def create_images_bulk(
    payload: ImageBulkCreate,
    job: Annotated[dict, Depends(JobPermission("maintainer"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Bulk add images to a job. Requires maintainer role."""
    for item in payload.images:
        _require_usable_paths(item)
    image_dicts = [img.model_dump() for img in payload.images]
    created = await ImageRepository.create_bulk(connection, job["id"], image_dicts)
    if created:
        await _record(connection, job, current_user.id, "added", len(created))
    return JsonResponse(
        data=[ImageResponse(**img) for img in created],
        message=f"Created {len(created)} image(s)",
        status_code=status.HTTP_201_CREATED,
    )


@router.get("/images/{image_id}", response_model=JsonResponse[ImageResponse, None])
async def get_image(
    image: Annotated[dict, Depends(ImagePermission("viewer"))],
    connection: TransactionConn,
):
    """Get image details."""

    return JsonResponse(
        data=ImageResponse(**image),
        message="Image retrieved successfully",
        status_code=status.HTTP_200_OK,
    )


@router.patch("/images/{image_id}", response_model=JsonResponse[ImageResponse, None])
async def update_image(
    image: Annotated[dict, Depends(ImagePermission("maintainer"))],
    payload: ImageUpdate,
    connection: TransactionConn,
):
    """Update image metadata."""

    update_data = payload.model_dump(exclude_unset=True)
    if not update_data:
        return JsonResponse(
            data=ImageResponse(**image), message="No changes", status_code=status.HTTP_200_OK
        )

    updated = await ImageRepository.update(connection, image["id"], update_data)
    return JsonResponse(
        data=ImageResponse(**updated),
        message="Image updated successfully",
        status_code=status.HTTP_200_OK,
    )


@router.delete("/images/{image_id}")
async def delete_image(
    image: Annotated[dict, Depends(ImagePermission("maintainer"))],
    connection: TransactionConn,
):
    """Delete an image."""

    if await ImageRepository.delete(connection, image["id"]):
        await _record(connection, image["_job"], image["_user_id"], "removed", 1)
    return JsonResponse(
        data={"deleted": True},
        message="Image deleted successfully",
        status_code=status.HTTP_200_OK,
    )


# ============================================================================
# Job Image Files
# ============================================================================


def get_thumbnail_service() -> ThumbnailService:
    """Get thumbnail service instance."""
    return ThumbnailService()


@router.get("/jobs/{job_id}/images/{image_id}/thumbnail")
async def get_job_image_thumbnail(
    job_id: int,
    request: Request,
    image: Annotated[dict, Depends(ImagePermission("viewer"))],
    connection: TransactionConn,
    thumb: Annotated[ThumbnailService, Depends(get_thumbnail_service)],
):
    """Get thumbnail for a job image (requires job access)."""
    # Verify image exists and belongs to the job
    if image["job_id"] != job_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found")

    try:
        thumbnail_path = await thumb.get_or_create_thumbnail(image["s3_key"])
        return kept_by_browser(request, thumbnail_path, "image/jpeg", cache_control=ASK_EACH_TIME)
    except FileNotFoundError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found")
    except RuntimeError:
        # The thumbnail service has logged why
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to generate thumbnail",
        )


@router.get("/jobs/{job_id}/images/{image_id}/file")
async def get_job_image_file(
    job_id: int,
    request: Request,
    image: Annotated[dict, Depends(ImagePermission("viewer"))],
    connection: TransactionConn,
):
    """Get full-size image file for a job image (requires job access).

    This endpoint serves the original image file for canvas rendering.
    Uses the s3_key which is a relative path from SHARE_ROOT.
    """
    import mimetypes

    # Verify image exists and belongs to the job
    if image["job_id"] != job_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found")

    # Construct full path from SHARE_ROOT and s3_key
    try:
        file_path = resolve_image_path(image["s3_key"])
    except FileNotFoundError as exc:
        raise HTTPException(404, "Image not found") from exc

    if not file_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=f"Image file not found: {image['s3_key']}"
        )

    # Determine MIME type from file extension
    mime_type, _ = mimetypes.guess_type(str(file_path))
    if not mime_type:
        mime_type = "application/octet-stream"

    return kept_by_browser(
        request,
        file_path,
        mime_type,
        {"Content-Disposition": f"inline; filename*=utf-8''{quote(image['filename'])}"},
        ASK_EACH_TIME,
    )
