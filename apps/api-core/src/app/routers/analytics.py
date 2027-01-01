"""Analytics router for dataset statistics and insights.

Every panel here describes the same image set the gallery is showing. The filters arrive as the canonical `ImageFilterParams` contract — the whole contract, not a subset of it — and each aggregate is computed in SQL over `ProjectImageRepository.filtered_image_ids_subquery`. Handlers used to declare a smaller filter set by hand and then materialise up to 10 000 matching images to count them in Python; a project larger than that got numbers describing its first 10 000 matches, labelled as the whole filtered set.

Three reading rules the panels commit to, so a number can be trusted:

The three boards of Explore (`/analytics/boards/…`) have rules of their own, see `repositories/explore_board.py`.

- **Counts are exact.** No handler caps how many images it aggregates over.
- **Facet counts mean "current results".** A tag count, a histogram bucket, a quality bucket counts matching images after every active filter, including one on the facet's own field. Every panel total therefore equals the gallery's matching count.
- **Only plotted points are sampled**, never a count. The scatter plot and the heatmap's dots are systematic samples whose size and total the response states; the statistics beside them are exact.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Query, status

from app.dependencies.database import TransactionConn
from app.dependencies.image_filters import ImageFilters
from app.dependencies.rbac import ProjectPermission
from app.helpers.response_api import JsonResponse
from app.repositories.analytics import AnalyticsRepository
from app.schemas.analytics import (
    AnnotationAnalysisResponse,
    AnnotationCoverageResponse,
    ClassBalanceResponse,
    DimensionInsightsResponse,
    EnhancedDatasetStatsResponse,
    ImageQualityResponse,
    ProcessQualityResponse,
    SpatialHeatmapResponse,
)
from app.schemas.data_management import DatasetStatsResponse
from app.schemas.explore_board import (
    AnnotationBoard,
    BoardValuesRequest,
    ImageBoard,
    ImageValues,
    ObjectBoard,
    ObjectMeasuring,
)
from app.services import analytics_service, explore_board
from app.services.image_quality_service import ImageQualityService
from app.services.object_measures import ObjectMeasuringService
from app.services.quality_job import QualityJobService
from app.tasks.image_channels import look_into_files_soon

router = APIRouter(prefix="/api/v1/projects", tags=["Analytics"])


# ============================================================================
# Filtered analytics panels
# ============================================================================
@router.get(
    "/{project_id}/analytics/dataset-stats", response_model=JsonResponse[DatasetStatsResponse, None]
)
async def get_dataset_stats(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    filters: ImageFilters,
):
    """Tag distribution, dimension and aspect-ratio histograms, and file size stats.

    Every number covers the whole filtered set, counted in SQL. Filters are the gallery's own contract, so this panel and the gallery's matching count always agree.
    """
    project_id = project["id"]
    total = await AnalyticsRepository.count_images(connection, project_id, filters)
    response_data = await analytics_service.dataset_stats(connection, project_id, filters)

    return JsonResponse(
        data=response_data,
        message=f"Dataset statistics computed from {total} filtered images",
        status_code=status.HTTP_200_OK,
    )


@router.get(
    "/{project_id}/analytics/annotation-coverage",
    response_model=JsonResponse[AnnotationCoverageResponse, None],
)
async def get_annotation_coverage(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    filters: ImageFilters,
):
    """Percentage annotated, object density distribution, and object totals."""
    project_id = project["id"]
    coverage = await analytics_service.annotation_coverage(connection, project_id, filters)

    return JsonResponse(
        data=AnnotationCoverageResponse(**coverage),
        message=f"Annotation coverage computed from {coverage['total_images']} images",
        status_code=status.HTTP_200_OK,
    )


@router.get(
    "/{project_id}/analytics/class-balance", response_model=JsonResponse[ClassBalanceResponse, None]
)
async def get_class_balance(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    filters: ImageFilters,
    category_id: UUID | None = Query(default=None, description="Filter by tag category"),
):
    """Class distribution, imbalance score, and recommendations over the matching images."""
    project_id = project["id"]
    total = await AnalyticsRepository.count_images(connection, project_id, filters)
    balance_data = await analytics_service.class_balance(
        connection, project_id, filters, category_id
    )

    return JsonResponse(
        data=ClassBalanceResponse(**balance_data),
        message=f"Class balance computed from {total} images",
        status_code=status.HTTP_200_OK,
    )


@router.get(
    "/{project_id}/analytics/spatial-heatmap",
    response_model=JsonResponse[SpatialHeatmapResponse, None],
)
async def get_spatial_heatmap(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    filters: ImageFilters,
):
    """Where annotations cluster on the matching images."""
    project_id = project["id"]
    total = await AnalyticsRepository.count_images(connection, project_id, filters)
    heatmap_data = await analytics_service.spatial_heatmap(
        connection, project_id, filters, grid_size=10
    )

    sampled = heatmap_data["annotation_points_sample_size"]
    plotted = (
        f"{sampled} of {heatmap_data['total_annotations']} annotation centres plotted"
        if sampled < heatmap_data["total_annotations"]
        else f"{heatmap_data['total_annotations']} annotation centres plotted"
    )
    return JsonResponse(
        data=SpatialHeatmapResponse(**heatmap_data),
        message=f"Spatial heatmap computed from {total} images; {plotted}",
        status_code=status.HTTP_200_OK,
    )


@router.get(
    "/{project_id}/analytics/image-quality", response_model=JsonResponse[ImageQualityResponse, None]
)
async def get_image_quality(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    filters: ImageFilters,
):
    """Quality score distribution, issue breakdown, and flagged images for the matching set.

    `corrupted` stays zero: the quality pipeline records no such issue, so reporting anything else would be inventing a number.
    """
    project_id = project["id"]
    total = await AnalyticsRepository.count_images(connection, project_id, filters)
    response_data = await analytics_service.image_quality(connection, project_id, filters, total)

    return JsonResponse(
        data=response_data,
        message=f"Image quality computed from {total} images",
        status_code=status.HTTP_200_OK,
    )


@router.get(
    "/{project_id}/analytics/dimension-insights",
    response_model=JsonResponse[DimensionInsightsResponse, None],
)
async def get_dimension_insights(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    filters: ImageFilters,
):
    """Median dimensions, aspect ratio distribution, scatter sample, and resize recommendation."""
    project_id = project["id"]
    total = await AnalyticsRepository.count_images(connection, project_id, filters)
    summary = await AnalyticsRepository.dimension_summary(connection, project_id, filters)
    insights_data = await analytics_service.dimension_insights(
        connection, project_id, filters, summary
    )

    plotted = (
        f"scatter plot shows {insights_data['scatter_sample_size']} of "
        f"{insights_data['scatter_total']} measured images, every "
        f"{max(1, insights_data['scatter_total'] // analytics_service.MAX_PLOTTED_POINTS)}th in gallery order"
    )
    return JsonResponse(
        data=DimensionInsightsResponse(**insights_data),
        message=f"Dimension insights computed from {total} images; {plotted}",
        status_code=status.HTTP_200_OK,
    )


# ============================================================================
# CONSOLIDATED ENDPOINTS
# ============================================================================


@router.get(
    "/{project_id}/analytics/enhanced-dataset-stats",
    response_model=JsonResponse[EnhancedDatasetStatsResponse, None],
)
async def get_enhanced_dataset_stats(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    filters: ImageFilters,
    category_id: UUID | None = Query(default=None, description="Filter class balance by category"),
):
    """Dataset stats, dimension insights, class balance, and image quality in one response.

    `total_images` is the exact number of matching images, not the number of rows a handler managed to fetch.
    """
    project_id = project["id"]
    total = await AnalyticsRepository.count_images(connection, project_id, filters)
    response_data = await analytics_service.enhanced_dataset_stats(
        connection, project_id, filters, total, category_id
    )

    return JsonResponse(
        data=response_data,
        message=f"Enhanced dataset stats computed from {total} images",
        status_code=status.HTTP_200_OK,
    )


@router.get(
    "/{project_id}/analytics/annotation-analysis",
    response_model=JsonResponse[AnnotationAnalysisResponse, None],
)
async def get_annotation_analysis(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    filters: ImageFilters,
    grid_size: int = Query(default=10, ge=5, le=20, description="Grid size for heatmap"),
):
    """Annotation coverage and spatial heatmap in one response."""
    project_id = project["id"]
    response_data = await analytics_service.annotation_analysis(
        connection, project_id, filters, grid_size
    )

    return JsonResponse(
        data=response_data,
        message=f"Annotation analysis computed from {response_data.total_images} images",
        status_code=status.HTTP_200_OK,
    )


# ============================================================================
# The boards of Explore
# ============================================================================
@router.get("/{project_id}/analytics/boards/images", response_model=JsonResponse[ImageBoard, None])
async def get_image_board(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    filters: ImageFilters,
    background: BackgroundTasks,
    pixels: Annotated[
        bool, Query(description="Also the red, green and blue of all pixels, which takes longer")
    ] = False,
):
    """Statistics of the images: color, light, sharpness, size, file format, channels, problems and tags.

    Every chart follows all filters but its own, and each of its bars counts the images that the gallery finds with the filter it stands for.
    """
    board = await explore_board.image_board(connection, project["id"], filters, pixels)
    if board.channels_waiting:
        background.add_task(look_into_files_soon, project["id"])
    return JsonResponse(
        data=board,
        message=f"Statistics of {board.total} images",
        status_code=status.HTTP_200_OK,
    )


@router.get(
    "/{project_id}/analytics/boards/annotations",
    response_model=JsonResponse[AnnotationBoard, None],
)
async def get_annotation_board(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    filters: ImageFilters,
):
    """Statistics of boxes and polygons: where they are, how large, which shape and which labels.

    Every chart follows all filters but its own. Its bars count boxes or polygons, and beside that the images the gallery finds with the filter they stand for.
    """
    board = await explore_board.annotation_board(connection, project["id"], filters)
    return JsonResponse(
        data=board,
        message=f"Statistics of {board.boxes} boxes and {board.polygons} polygons",
        status_code=status.HTTP_200_OK,
    )


@router.get(
    "/{project_id}/analytics/boards/objects", response_model=JsonResponse[ObjectBoard, None]
)
async def get_object_board(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    filters: ImageFilters,
    pixels: Annotated[
        bool, Query(description="Also the red, green and blue of all pixels, which takes longer")
    ] = False,
):
    """Statistics of the pixels inside boxes and polygons: color, light, contrast and sharpness of each object by itself.

    Every chart follows all filters but its own. Its bars count objects, and beside that the images the gallery finds with the filter they stand for. Objects that were not measured yet are only in `check` and in the chart of sizes; `POST …/analytics/object-measures` measures them.
    """
    board = await explore_board.object_board(connection, project["id"], filters, pixels)
    return JsonResponse(
        data=board,
        message=f"Statistics of {board.check.objects} objects",
        status_code=status.HTTP_200_OK,
    )


@router.post(
    "/{project_id}/analytics/object-measures", response_model=JsonResponse[ObjectMeasuring, None]
)
async def start_measuring_objects(
    project: Annotated[dict, Depends(ProjectPermission("annotator", whole_project=True))],
    connection: TransactionConn,
):
    """Measure the pixels of all boxes and polygons that were not measured since they got their shape. It happens in the background; starting it twice does no harm."""
    data = await ObjectMeasuringService.start(connection, project["id"])
    return JsonResponse(
        data=data, message=f"{data.total} objects to measure", status_code=status.HTTP_200_OK
    )


@router.get(
    "/{project_id}/analytics/object-measures", response_model=JsonResponse[ObjectMeasuring, None]
)
async def get_measuring_of_objects(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
):
    """How far the measuring of the objects is. The numbers change about once a second."""
    data = await ObjectMeasuringService.progress(project["id"])
    return JsonResponse(data=data, message=data.status, status_code=status.HTTP_200_OK)


@router.delete("/{project_id}/analytics/object-measures", response_model=JsonResponse[None, None])
async def stop_measuring_objects(
    project: Annotated[dict, Depends(ProjectPermission("annotator", whole_project=True))],
):
    """Stop it. What was measured is kept."""
    await ObjectMeasuringService.stop(project["id"])
    return JsonResponse(data=None, message="Stopped", status_code=status.HTTP_200_OK)


@router.post(
    "/{project_id}/analytics/boards/values",
    response_model=JsonResponse[dict[UUID, ImageValues], None],
)
async def get_board_values(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
    payload: BoardValuesRequest,
):
    """Where single images stand in the charts. Images of other projects are left out."""
    found = await explore_board.image_values(connection, project["id"], payload.image_ids)
    return JsonResponse(data=found, message=f"{len(found)} images", status_code=status.HTTP_200_OK)


# ============================================================================
# QUALITY COMPUTATION ENDPOINTS
# ============================================================================


@router.post("/{project_id}/analytics/sync-quality", response_model=JsonResponse[dict, None])
async def sync_quality_metrics(
    project: Annotated[dict, Depends(ProjectPermission("annotator", whole_project=True))],
    connection: TransactionConn,
):
    """
    Sync quality metrics by finding all images without metrics and creating pending records.

    This endpoint discovers images that don't have quality metrics records yet
    and creates 'pending' entries for them, so they can be processed.
    """
    result = await QualityJobService.sync(connection, project["id"])

    return JsonResponse(
        data=result,
        message=f"Synced {result['synced']} images for quality processing",
        status_code=status.HTTP_200_OK,
    )


@router.post(
    "/{project_id}/analytics/compute-quality",
    response_model=JsonResponse[ProcessQualityResponse, None],
)
async def process_quality_metrics(
    project: Annotated[dict, Depends(ProjectPermission("annotator", whole_project=True))],
    connection: TransactionConn,
    batch_size: int = Query(default=50, ge=1, le=200, description="Number of images to process"),
):
    """
    Manually trigger quality metrics computation for pending images.

    This endpoint processes a batch of images that don't yet have quality metrics.
    Call repeatedly to process all images in batches.

    DEPRECATED: Use start-quality-job for background processing with progress tracking.
    """
    project_id = project["id"]

    results = await ImageQualityService.process_pending_for_project(
        connection, project_id, batch_size=batch_size
    )

    return JsonResponse(
        data=ProcessQualityResponse(**results),
        message=f"Processed {results['processed']} images, {results['remaining']} remaining",
        status_code=status.HTTP_200_OK,
    )


# ============================================================================
# QUALITY JOB ENDPOINTS (Background Processing with Progress Tracking)
# ============================================================================


@router.post("/{project_id}/analytics/start-quality-job")
async def start_quality_job(
    project: Annotated[dict, Depends(ProjectPermission("annotator", whole_project=True))],
    connection: TransactionConn,
    batch_size: int = Query(default=50, ge=1, le=200, description="Batch size for processing"),
):
    """
    Start a background quality metrics processing job.

    This endpoint:
    1. Checks if there's already an active job for this project
    2. Counts total images that need processing
    3. Creates a quality_job record
    4. Dispatches a Celery task for background processing
    5. Returns the job_id for progress tracking

    Use GET /quality-progress to monitor progress.
    """
    data, message = await QualityJobService.start(connection, project["id"], batch_size)
    return JsonResponse(data=data, message=message, status_code=status.HTTP_200_OK)


@router.get("/{project_id}/analytics/quality-progress")
async def get_quality_progress(
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
    connection: TransactionConn,
):
    """
    Get real-time quality processing progress.

    A job that somebody started has its progress in the database, the check after an upload in Redis. `is_stalled` says that an active job has shown no sign of life for a minute; starting a job then replaces it.

    Poll this endpoint every second while processing is active.
    """
    data, message = await QualityJobService.progress(connection, project["id"])
    return JsonResponse(data=data, message=message, status_code=status.HTTP_200_OK)


@router.post("/{project_id}/analytics/cancel-quality-job")
async def cancel_quality_job(
    project: Annotated[dict, Depends(ProjectPermission("annotator", whole_project=True))],
    connection: TransactionConn,
):
    """
    Cancel an active quality processing job.

    This endpoint:
    1. Finds the active job for this project
    2. Revokes the Celery task
    3. Updates job status to 'cancelled'
    4. Lets a worker that is at it save what it measured and end by itself
    """
    data = await QualityJobService.cancel(connection, project["id"])
    return JsonResponse(
        data=data,
        message="Job cancelled" if data.cancelled else "No active job",
        status_code=status.HTTP_200_OK if data.cancelled else status.HTTP_404_NOT_FOUND,
    )
