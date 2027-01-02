"""Router for Project Images (project image pool)."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request, status
from fastapi.responses import StreamingResponse
from pydantic import StringConstraints

from app.dependencies.auth import get_current_active_user, only_reads
from app.dependencies.database import TransactionConn
from app.dependencies.image_filters import ImageFilters
from app.dependencies.rbac import ProjectPermission
from app.helpers.kept_file import FOR_A_DAY
from app.helpers.response_api import JsonResponse
from app.models.data_management import shared_image_tags
from app.repositories.project_image import ProjectImageRepository
from app.schemas.auth import UserBase
from app.schemas.data_management import (
    AddTagsRequest,
    AddTagsResponse,
    BulkTagPreviewResponse,
    BulkTagResponse,
    PoolImageName,
    ProjectImageAdd,
    ProjectImageRemove,
    ProjectPoolListResponse,
    ProjectPoolResponse,
    SharedImageResponse,
    TagResponse,
)
from app.schemas.image_filters import (
    BulkReviewRequest,
    BulkReviewResponse,
    BulkTagPreviewScopedRequest,
    BulkTagScopedRequest,
    ExplorePageResponse,
)
from app.schemas.object_crop import ExploreObjectsResponse
from app.services import object_crop, project_image
from app.services.table_statistics import analyze_after_large_write

router = APIRouter(prefix="/api/v1/projects", tags=["Project Images"])


# ============================================================================
# Project Image Pool
# ============================================================================
@router.get("/{project_id}/images", response_model=JsonResponse[ProjectPoolListResponse, None])
async def list_project_images(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    search: str | None = Query(default=None, max_length=255),
    tag_ids: list[UUID] | None = Query(default=None),
):
    """List images in project pool with pagination and filtering."""
    project_id = project["id"]

    images, total = await project_image.list_pool(
        connection, project_id, page, page_size, search, tag_ids
    )

    return JsonResponse(
        data=ProjectPoolListResponse(
            project_id=project_id,
            images=images,
            total=total,
            page=page,
            page_size=page_size,
        ),
        message=f"Found {total} image(s) in project pool",
        status_code=status.HTTP_200_OK,
    )


@router.post("/{project_id}/images", response_model=JsonResponse[ProjectPoolResponse, None])
async def add_images_to_pool(
    payload: ProjectImageAdd,
    project: Annotated[dict, Depends(ProjectPermission("maintainer", whole_project=True))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Add images to project pool and trigger quality metrics computation.

    This endpoint:
    1. Adds images to the project pool
    2. Creates pending quality metrics records
    3. Dispatches a Celery task for background quality processing
    """
    project_id = project["id"]

    images_added, total = await project_image.add_to_pool(
        connection, project_id, payload.shared_image_ids, current_user.id
    )

    return JsonResponse(
        data=ProjectPoolResponse(
            project_id=project_id,
            total_images=total,
            images_added=images_added,
        ),
        message=f"Added {images_added} image(s) to project pool",
        status_code=status.HTTP_200_OK,
    )


@router.delete("/{project_id}/images", response_model=JsonResponse[ProjectPoolResponse, None])
async def remove_images_from_pool(
    payload: ProjectImageRemove,
    project: Annotated[dict, Depends(ProjectPermission("maintainer", whole_project=True))],
    connection: TransactionConn,
):
    """Remove images from project pool."""
    project_id = project["id"]

    images_removed, total = await project_image.remove_from_pool(
        connection, project_id, payload.shared_image_ids, project["_user_id"]
    )

    return JsonResponse(
        data=ProjectPoolResponse(
            project_id=project_id,
            total_images=total,
            images_removed=images_removed,
        ),
        message=f"Removed {images_removed} image(s) from project pool",
        status_code=status.HTTP_200_OK,
    )


@router.get(
    "/{project_id}/images/available", response_model=JsonResponse[list[SharedImageResponse], None]
)
async def get_available_images(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    exclude_task_ids: list[int] | None = Query(default=None),
):
    """Get images in pool that are not yet assigned to specified tasks."""
    images = await project_image.list_available(connection, project["id"], exclude_task_ids)

    return JsonResponse(
        data=images,
        message=f"Found {len(images)} available image(s)",
        status_code=status.HTTP_200_OK,
    )


@router.get("/{project_id}/images/names", response_model=JsonResponse[list[PoolImageName], None])
async def get_pool_image_names(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
):
    """Every image in the pool with only its id, filename and thumbnail, for an image picker."""
    images = await project_image.list_names(connection, project["id"])
    return JsonResponse(
        data=images,
        message=f"Found {len(images)} image(s)",
        status_code=status.HTTP_200_OK,
    )


@router.get("/{project_id}/images/directories", response_model=JsonResponse[list[str], None])
async def get_pool_directories(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
):
    """Every directory that holds a pool image, directly or further down, for the path filter."""
    directories = await ProjectImageRepository.list_directories(connection, project["id"])
    return JsonResponse(
        data=directories,
        message=f"Found {len(directories)} directory(ies)",
        status_code=status.HTTP_200_OK,
    )


# ============================================================================
# Explore - Advanced Filtering
# ============================================================================
@router.get("/{project_id}/explore", response_model=JsonResponse[ExplorePageResponse, None])
async def explore_project_images(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    filters: ImageFilters,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    # Annotation overlay options
    include_bboxes: bool = Query(default=True, description="Include bboxes in annotation_summary"),
    include_polygons: bool = Query(
        default=True, description="Include polygon data for segmentations"
    ),
    include_bbox: bool | None = Query(
        default=None, description="Alias for include_bboxes; wins when both are sent"
    ),
    include_polygon: bool | None = Query(
        default=None, description="Alias for include_polygons; wins when both are sent"
    ),
    max_bboxes_per_image: int = Query(
        default=100, ge=1, le=500, description="Max bboxes per image"
    ),
    max_polygons_per_image: int = Query(
        default=50, ge=1, le=200, description="Max polygons per image"
    ),
):
    """
    Explore images with combined filtering.
    Supports filtering by tags, task/job hierarchy (multi-task), annotation status, search, and metadata.

    Annotation counts are always returned. Geometry is only fetched when asked for: with
    ``include_bboxes``/``include_polygons`` off (or their ``include_bbox``/``include_polygon``
    aliases), each summary carries its exact counts and no shapes, so hiding overlays makes the
    response smaller. Geometry that is returned is capped per image; an image that hits a cap is
    marked with ``bboxes_truncated``/``polygons_truncated`` rather than silently showing fewer
    shapes than it has.

    With a filter about objects, such as ``labels`` or ``box_size_min``, every shape says with
    ``is_match`` whether it meets that filter, and ``match_count`` says how many do. Those come
    first, and the caps do not apply to them up to 200 boxes and 100 polygons per image.

    Args:
        task_ids: Filter by multiple task IDs (OR logic - images in ANY of the selected tasks)
        include_bboxes: Include bbox previews for annotation overlay in gallery
        max_bboxes_per_image: Maximum number of bboxes to return per image
    """
    page_data = await project_image.explore(
        connection,
        project["id"],
        filters,
        page=page,
        page_size=page_size,
        include_bboxes=include_bboxes if include_bbox is None else include_bbox,
        include_polygons=include_polygons if include_polygon is None else include_polygon,
        max_bboxes_per_image=max_bboxes_per_image,
        max_polygons_per_image=max_polygons_per_image,
    )

    return JsonResponse(
        data=page_data,
        message=f"Found {page_data.total} image(s)",
        status_code=status.HTTP_200_OK,
    )


@router.get(
    "/{project_id}/explore/objects", response_model=JsonResponse[ExploreObjectsResponse, None]
)
async def explore_project_objects(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    filters: ImageFilters,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=200, ge=1, le=500),
):
    """The boxes and polygons on the images that `/explore` finds with the same filters, one by one.

    Filters about objects narrow the list as well: with `labels` only objects with one of these labels, and with `box_size_min` only boxes of that size.
    """
    found = await object_crop.list_objects(connection, project["id"], filters, page, page_size)
    return JsonResponse(
        data=found, message=f"Found {found.total} object(s)", status_code=status.HTTP_200_OK
    )


CropKey = Annotated[
    str,
    StringConstraints(
        pattern=r"^(box|polygon):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}:[0-9a-f]{12}$"
    ),
]


@router.get("/{project_id}/explore/crops")
async def get_object_crops(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    background: BackgroundTasks,
    object: Annotated[list[CropKey], Query(min_length=1, max_length=60)],
):
    """Pictures of several objects in one answer, each named `<kind>:<id>:<crop>` with the values of `/explore/objects`.

    The answer is a row of `<place in object><bytes><JPEG>`, both numbers 32 bits with the big end first, in the order in which the pictures are ready. An object has 0 bytes when its picture cannot be made, when it was moved or deleted since it was listed, and when it is not in this project.
    """
    pack = await object_crop.find_pack(connection, project["id"], object)
    background.add_task(object_crop.clean_up)
    return StreamingResponse(
        object_crop.send_pack(pack),
        media_type="application/octet-stream",
        headers={
            "Cache-Control": FOR_A_DAY if pack.is_ready else "no-store",
            # Already JPEG. Without this the gzip middleware would press it again and hold the first pictures back
            "Content-Encoding": "identity",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/{project_id}/explore/sidebar", response_model=JsonResponse[dict, None])
async def get_sidebar_aggregations(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    filters: ImageFilters,
    attribute_filters: str | None = Query(default=None),  # JSON encoded
    sidebar_mode: str = Query(default="best"),  # "all", "fast", "best"
):
    """
    Get sidebar aggregations for FiftyOne-style filtering.
    Returns tag and label counts, categorical attribute aggregations, numeric stats, and size distribution.

    Every panel describes the same image set as the gallery beside it — the "current results" rule `AnalyticsRepository` states: a facet counts matching images *after* all active filters, including a filter on the facet's own field. `filters` is the whole `ImageFilterParams` contract, resolved through `ProjectImageRepository.build_filtered_query`; it used to accept `tag_ids` alone, so every other filter the client sent was dropped on the floor, and the tag facet and the size distribution stayed project-wide even once it did not.

    The filtered set is carried into the aggregates as a **statement**, never as a list of ids: a search matching 150 000 images must not put 150 000 UUIDs into Python and then back into every aggregate as an `IN` list, once per keystroke.

    Only the counts move with the filter; the rows do not. Every tag the project defines is still listed, at zero when nothing in the results carries it, so the client can still offer it as a filter to add.
    """
    response_data = await project_image.sidebar(connection, project["id"], filters)

    return JsonResponse(
        data=response_data.model_dump(),
        message="Sidebar aggregations",
        status_code=status.HTTP_200_OK,
    )


# ============================================================================
# Image Tagging (Project-Scoped)
# ============================================================================
@router.post(
    "/{project_id}/images/{image_id}/tags", response_model=JsonResponse[AddTagsResponse, None]
)
async def add_tags_to_image(
    image_id: UUID,
    payload: AddTagsRequest,
    project: Annotated[dict, Depends(ProjectPermission("annotator", whole_project=True))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """
    Add tags to an image in this project.

    Enforces the 1-tag-per-label rule: only one tag from each non-uncategorized
    label can exist on an image at a time. Adding a new tag from a label will
    automatically replace the existing tag (auto-replacement).

    Uncategorized tags are exempt from this rule and can have multiple tags.
    """
    tags, replaced_tags = await project_image.add_tags(
        connection, project["id"], image_id, payload.tag_ids, current_user.id
    )

    message = "Tags added"
    if replaced_tags:
        message = (
            f"Added tags (replaced {len(replaced_tags)} existing tag(s) due to 1-per-label rule)"
        )

    return JsonResponse(
        data=AddTagsResponse(
            tags=[TagResponse(**t) for t in tags],
            replaced_tags=replaced_tags,
        ),
        message=message,
        status_code=status.HTTP_200_OK,
    )


@router.delete(
    "/{project_id}/images/{image_id}/tags/{tag_id}",
    response_model=JsonResponse[list[TagResponse], None],
)
async def remove_tag_from_image(
    image_id: UUID,
    tag_id: UUID,
    project: Annotated[dict, Depends(ProjectPermission("annotator", whole_project=True))],
    connection: TransactionConn,
):
    """Remove a tag from an image in this project."""
    tags = await project_image.remove_tag(connection, project["id"], image_id, tag_id)
    return JsonResponse(
        data=[TagResponse(**t) for t in tags],
        message="Tag removed",
        status_code=status.HTTP_200_OK,
    )


@router.post(
    "/{project_id}/images/bulk-tag/preview",
    response_model=JsonResponse[BulkTagPreviewResponse, None],
)
@only_reads
async def preview_bulk_tag(
    payload: BulkTagPreviewScopedRequest,
    project: Annotated[dict, Depends(ProjectPermission("annotator", whole_project=True))],
    connection: TransactionConn,
):
    """
    Preview a bulk tag operation to show how many tags would be replaced.

    Use this endpoint before bulk_tag_images to show the user a confirmation
    dialog when tags from the same label would be replaced.

    Targets are named either by ``shared_image_ids`` or by ``scope``; a scope is resolved at
    request time, so a preview and the operation that follows it can differ if the project
    changes in between.
    """
    preview = await project_image.preview_bulk_tag(connection, project["id"], payload)

    return JsonResponse(
        data=BulkTagPreviewResponse(
            total_images=preview["total_images"],
            total_tags_to_add=preview["total_tags_to_add"],
            tags_to_replace=preview["tags_to_replace"],
            conflicts_by_label=preview["conflicts_by_label"],
        ),
        message="Bulk tag preview",
        status_code=status.HTTP_200_OK,
    )


@router.post("/{project_id}/images/bulk-tag", response_model=JsonResponse[BulkTagResponse, None])
async def bulk_tag_images(
    payload: BulkTagScopedRequest,
    request: Request,
    background: BackgroundTasks,
    project: Annotated[dict, Depends(ProjectPermission("annotator", whole_project=True))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """
    Add tags to multiple images in this project.

    Name the targets either with an explicit ``shared_image_ids`` list or with a ``scope``
    (a filter set plus ``excluded_image_ids``) to act on every image the filters match without
    sending the ids. **A scope's membership is resolved at action time**, not when the user made
    the selection: the server runs the filter as this request arrives, so images that started
    matching in the meantime are tagged and images that stopped matching are not. Show the same
    rule in the UI.

    Enforces the 1-tag-per-label rule: only one tag from each non-uncategorized
    label can exist on an image at a time. Adding a new tag from a label will
    automatically replace the existing tag.

    Use the preview endpoint first to show a confirmation dialog to the user
    when replacements would occur.
    """
    result = await project_image.bulk_tag(connection, project["id"], payload, current_user.id)
    analyze_after_large_write(background, request, result["tags_added"], shared_image_tags)

    message = f"Added {result['tags_added']} tag(s) to {result['images_affected']} image(s)"
    if result["tags_replaced"] > 0:
        message += f" (replaced {result['tags_replaced']} existing tag(s))"

    return JsonResponse(
        data=BulkTagResponse(
            tags_added=result["tags_added"],
            tags_replaced=result["tags_replaced"],
            images_affected=result["images_affected"],
            conflicts_by_label=result["conflicts_by_label"],
        ),
        message=message,
        status_code=status.HTTP_200_OK,
    )


@router.delete("/{project_id}/images/bulk-tag", response_model=JsonResponse[BulkTagResponse, None])
async def bulk_untag_images(
    payload: BulkTagScopedRequest,
    project: Annotated[dict, Depends(ProjectPermission("annotator", whole_project=True))],
    connection: TransactionConn,
):
    """Remove tags from multiple images in this project.

    Targets are named either with an explicit ``shared_image_ids`` list or with a ``scope``
    (a filter set plus ``excluded_image_ids``). **A scope's membership is resolved at action
    time**: the filter runs as this request arrives, not when the user made the selection.
    """
    tags_removed, image_count = await project_image.bulk_untag(connection, project["id"], payload)

    return JsonResponse(
        data=BulkTagResponse(
            tags_removed=tags_removed,
            images_affected=image_count,
        ),
        message=f"Removed {tags_removed} tag(s) from {image_count} image(s)",
        status_code=status.HTTP_200_OK,
    )


# ============================================================================
# Review
# ============================================================================
@router.put("/{project_id}/images/review", response_model=JsonResponse[BulkReviewResponse, None])
async def review_images(
    payload: BulkReviewRequest,
    project: Annotated[dict, Depends(ProjectPermission("annotator", whole_project=True))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Say of one or many images that they are good or need a fix, or take that back.

    Targets are named either with an explicit ``shared_image_ids`` list or with a ``scope`` (a filter set plus ``excluded_image_ids``), whose membership is resolved at action time. An image that has the verdict already keeps who gave it, and when.
    """
    covered, changed = await project_image.bulk_review(
        connection, project["id"], payload, current_user.id
    )
    return JsonResponse(
        data=BulkReviewResponse(images_affected=covered, images_changed=changed),
        message=f"Reviewed {covered} image(s)",
        status_code=status.HTTP_200_OK,
    )
