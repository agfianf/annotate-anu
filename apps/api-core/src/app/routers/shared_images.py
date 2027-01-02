"""Router for Shared Images (central image registry)."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.auth import get_current_active_user
from app.dependencies.database import TransactionConn
from app.helpers.response_api import JsonResponse
from app.repositories.project_image import ProjectImageRepository
from app.repositories.shared_image import SharedImageRepository
from app.schemas.auth import UserBase
from app.schemas.data_management import (
    JobAssociationInfo,
    SharedImageBulkRegister,
    SharedImageBulkRegisterResponse,
    SharedImageCreate,
    SharedImageResponse,
    TagResponse,
)
from app.services.filesystem import FileSystemService
from app.services.history import record
from app.services.project_image import thumbnail_url
from app.services.shared_image import IN_USE_ELSEWHERE, SharedImageService
from app.services.thumbnail import ThumbnailService

router = APIRouter(prefix="/api/v1/shared-images", tags=["Shared Images"])

# Initialize services
filesystem_service = FileSystemService()
thumbnail_service = ThumbnailService()


async def _enrich_with_tags_and_thumbnail(
    connection: AsyncConnection,
    image: dict,
    tags: list[dict] | None = None,
) -> SharedImageResponse:
    """Enrich shared image with tags (across all projects) and thumbnail URL.

    Pass ``tags`` (from ``SharedImageRepository.get_tags_bulk``) when enriching
    many images so the tags are fetched in one query instead of one per image.
    """
    if tags is None:
        tags = (await SharedImageRepository.get_tags_bulk(connection, [image["id"]], None)).get(
            image["id"], []
        )
    return SharedImageResponse(
        **image,
        thumbnail_url=thumbnail_url(image["file_path"]),
        tags=[TagResponse(**t) for t in tags],
    )


# ============================================================================
# List & Get
# ============================================================================
@router.get("", response_model=JsonResponse[list[SharedImageResponse], dict])
async def list_shared_images(
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    search: str | None = Query(default=None, max_length=255),
    tag_ids: list[UUID] | None = Query(default=None),
):
    """List all shared images with pagination and filtering."""
    images, total = await SharedImageRepository.list_all(
        connection,
        page=page,
        page_size=page_size,
        search=search,
        tag_ids=tag_ids,
    )

    tags_by_image = await SharedImageRepository.get_tags_bulk(
        connection, [img["id"] for img in images], None
    )
    enriched = []
    for img in images:
        enriched.append(
            await _enrich_with_tags_and_thumbnail(
                connection, img, tags=tags_by_image.get(img["id"], [])
            )
        )

    return JsonResponse(
        data=enriched,
        meta={"total": total, "page": page, "page_size": page_size},
        message=f"Found {total} shared image(s)",
        status_code=status.HTTP_200_OK,
    )


@router.get("/{image_id}", response_model=JsonResponse[SharedImageResponse, None])
async def get_shared_image(
    image_id: UUID,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Get shared image details."""
    image = await SharedImageRepository.get_by_id(connection, image_id)
    if not image:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Shared image not found",
        )

    enriched = await _enrich_with_tags_and_thumbnail(connection, image)
    return JsonResponse(
        data=enriched,
        message="Shared image retrieved",
        status_code=status.HTTP_200_OK,
    )


@router.get("/{image_id}/jobs", response_model=JsonResponse[list[JobAssociationInfo], None])
async def get_image_jobs(
    image_id: UUID,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Get the jobs that include this shared image, among those the caller may open."""
    image = await SharedImageRepository.get_by_id(connection, image_id)
    if not image:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Shared image not found",
        )

    jobs_info = await SharedImageService.jobs_visible_to(connection, image_id, current_user)

    return JsonResponse(
        data=[JobAssociationInfo(**job) for job in jobs_info],
        message=f"Found {len(jobs_info)} job(s) for this image",
        status_code=status.HTTP_200_OK,
    )


# ============================================================================
# Register Images
# ============================================================================
@router.post("/register", response_model=JsonResponse[SharedImageBulkRegisterResponse, None])
async def register_shared_images(
    payload: SharedImageBulkRegister,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """
    Register file paths as shared images.
    Files must exist in the file share directory.
    """
    registered = []
    already_existed = []
    failed = []

    known = set(await SharedImageRepository.exists_by_paths(connection, payload.file_paths))
    for file_path in payload.file_paths:
        if file_path in known:
            already_existed.append(file_path)
            continue

        # Validate file exists and get metadata
        try:
            absolute_path = filesystem_service.get_absolute_path(file_path)
            if not absolute_path.exists():
                failed.append(file_path)
                continue

            # Get image info
            image_info = await thumbnail_service.get_image_info(file_path)

            # Create shared image record
            image_data = SharedImageCreate(
                file_path=file_path,
                filename=absolute_path.name,
                width=image_info.get("width"),
                height=image_info.get("height"),
                file_size_bytes=image_info.get("size"),
                mime_type=image_info.get("mime_type"),
                metadata={"channels": image_info["channels"]},
            )
            data = image_data.model_dump()
            data["registered_by"] = current_user.id

            # In a savepoint: one failed insert would otherwise abort the transaction and quietly drop the images registered before it
            async with connection.begin_nested():
                image = await SharedImageRepository.create(connection, data)
            known.add(file_path)
            # Nothing can have tagged an image that did not exist until now
            registered.append(await _enrich_with_tags_and_thumbnail(connection, image, tags=[]))

        except Exception:
            failed.append(file_path)

    return JsonResponse(
        data=SharedImageBulkRegisterResponse(
            registered=registered,
            already_existed=already_existed,
            failed=failed,
            total_registered=len(registered),
            total_already_existed=len(already_existed),
            total_failed=len(failed),
        ),
        message=f"Registered {len(registered)} image(s)",
        status_code=status.HTTP_201_CREATED,
    )


@router.delete("/{image_id}", response_model=JsonResponse[None, None])
async def delete_shared_image(
    image_id: UUID,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Unregister a shared image (does not delete the file)."""
    image = await SharedImageRepository.get_by_id(connection, image_id)
    if not image:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Shared image not found",
        )
    if not await SharedImageService.may_remove(connection, current_user, image_id=image_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=IN_USE_ELSEWHERE,
        )

    # It leaves every pool it is in
    project_ids = await ProjectImageRepository.projects_with(connection, image_id)
    if await SharedImageRepository.delete(connection, image_id):
        for project_id in project_ids:
            await record(
                connection, project_id, current_user.id, "images", "removed", detail={"count": 1}
            )
    return JsonResponse(
        data=None,
        message="Shared image unregistered",
        status_code=status.HTTP_200_OK,
    )
