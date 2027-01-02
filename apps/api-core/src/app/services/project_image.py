"""A project's image pool: listing it, exploring it, and tagging the images in it."""

from urllib.parse import quote
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import Select
from sqlalchemy.ext.asyncio import AsyncConnection

from app.repositories.annotation import AnnotationSummaryRepository
from app.repositories.attribute import AttributeSchemaRepository, ImageAttributeRepository
from app.repositories.image_quality import ImageQualityRepository
from app.repositories.image_scope import (
    EMPTY_NUMERIC_STATS,
    EMPTY_SIZE_DISTRIBUTION,
    ImageScopeRepository,
)
from app.repositories.project import LabelRepository
from app.repositories.project_image import ProjectImageRepository
from app.repositories.shape_filters import matching_objects
from app.repositories.shared_image import SharedImageRepository
from app.repositories.shared_image_tag import SharedImageTagRepository
from app.repositories.tag import TagRepository
from app.schemas.data_management import (
    BboxPreview,
    CategoricalAggregation,
    CategoricalValueCount,
    ComputedFieldsAggregation,
    HistogramBucket,
    LabelCount,
    NumericAggregation,
    PolygonPreview,
    PoolImageName,
    ReplacedTagInfo,
    ReviewCounts,
    SharedImageResponse,
    SidebarAggregationResponse,
    SizeDistribution,
    TagCount,
    TagResponse,
)
from app.schemas.image_filters import (
    MAX_FILTER_RESOLVED_IMAGES,
    BulkImageTargets,
    BulkReviewRequest,
    BulkTagScopedRequest,
    ExploreAnnotationSummary,
    ExplorePageResponse,
    ImageFilterParams,
    OpenSuggestions,
    SharedImageWithAnnotationPreview,
)
from app.services.history import record
from app.services.task_queue import commit_and_queue


def thumbnail_url(file_path: str) -> str:
    # A `#`, `?` or `%` in a file name would otherwise end or change the address.
    return f"/api/v1/share/thumbnail/{quote(file_path)}"


#: Ceiling on one bulk tag request, counted in (image, tag) pairs — the rows the write actually
#: touches, which is what decides whether the request finishes. `MAX_FILTER_RESOLVED_IMAGES` caps
#: the images; this caps the work, and a request over either is refused before anything is written.
#:
#: Measured on this project's Postgres against the 10 100-image test pool: the set-based write
#: (freeze the scope, one DELETE for displaced links, one `INSERT ... SELECT ... ON CONFLICT` per
#: tag) runs at ~18 600 pairs/s — 101 000 pairs in 5.6 s, 202 000 in 10.8 s, linear. So this
#: ceiling is a request of roughly eleven seconds. The per-pair loop it replaced ran at 844
#: pairs/s, which put the old, unenforceable ceiling of 50 000 images × 50 tags at about 49
#: minutes inside one transaction holding locks on `shared_image_tags` throughout.
MAX_BULK_TAG_PAIRS = 200_000


class _TagModels(dict):
    """Each tag as a response model, built once however many images carry it."""

    def of(self, tags: list[dict]) -> list[TagResponse]:
        for tag in tags:
            if tag["id"] not in self:
                self[tag["id"]] = TagResponse(**tag)
        return [self[tag["id"]] for tag in tags]


# ============================================================================
# The pool
# ============================================================================
async def _with_tags(
    connection: AsyncConnection, project_id: int, images: list[dict]
) -> list[SharedImageResponse]:
    """Pool images with their tags and thumbnail URLs, without annotations."""
    tags_by_image = await SharedImageRepository.get_tags_bulk(
        connection, [image["id"] for image in images], project_id
    )
    models = _TagModels()
    return [
        SharedImageResponse(
            **image,
            thumbnail_url=thumbnail_url(image["file_path"]),
            tags=models.of(tags_by_image.get(image["id"], [])),
        )
        for image in images
    ]


async def list_pool(
    connection: AsyncConnection,
    project_id: int,
    page: int,
    page_size: int,
    search: str | None,
    tag_ids: list[UUID] | None,
) -> tuple[list[SharedImageResponse], int]:
    """One page of the pool, and how many images match in all."""
    images, total = await ProjectImageRepository.list_for_project(
        connection,
        project_id=project_id,
        page=page,
        page_size=page_size,
        tag_ids=tag_ids,
        search=search,
    )
    return await _with_tags(connection, project_id, images), total


async def list_available(
    connection: AsyncConnection, project_id: int, exclude_task_ids: list[int] | None
) -> list[SharedImageResponse]:
    """Every pool image that none of the given tasks uses yet."""
    images = await ProjectImageRepository.get_available_for_task(
        connection, project_id=project_id, exclude_task_ids=exclude_task_ids
    )
    return await _with_tags(connection, project_id, images)


async def list_names(connection: AsyncConnection, project_id: int) -> list[PoolImageName]:
    images = await ProjectImageRepository.list_names(connection, project_id)
    return [
        PoolImageName(
            id=image.id, filename=image.filename, thumbnail_url=thumbnail_url(image.file_path)
        )
        for image in images
    ]


async def add_to_pool(
    connection: AsyncConnection, project_id: int, shared_image_ids: list[UUID], user_id: UUID
) -> tuple[int, int]:
    """Add images and have their quality computed. Returns how many were new and the pool's size."""
    added = await ProjectImageRepository.bulk_add_to_pool(
        connection, project_id=project_id, shared_image_ids=shared_image_ids, user_id=user_id
    )
    if added > 0:
        await record(connection, project_id, user_id, "images", "added", detail={"count": added})
        await ImageQualityRepository.bulk_create_pending(connection, shared_image_ids)

        # Works through every pending image of the project, the new ones included. When the queue is unavailable the images stay pending and the next quality job picks them up.
        from app.tasks.quality import process_quality_metrics_task

        await commit_and_queue(
            connection,
            process_quality_metrics_task,
            job_id=None,  # No job tracking for auto-triggered processing
            project_id=project_id,
            batch_size=50,
        )
    return added, await ProjectImageRepository.get_pool_count(connection, project_id)


async def remove_from_pool(
    connection: AsyncConnection, project_id: int, shared_image_ids: list[UUID], user_id: UUID
) -> tuple[int, int]:
    """Returns how many images were removed and the pool's size."""
    removed = await ProjectImageRepository.bulk_remove_from_pool(
        connection, project_id=project_id, shared_image_ids=shared_image_ids
    )
    if removed:
        await record(
            connection, project_id, user_id, "images", "removed", detail={"count": removed}
        )
    return removed, await ProjectImageRepository.get_pool_count(connection, project_id)


# ============================================================================
# Explore
# ============================================================================
def _is_cut_off(shapes: list | None, limit: int | None, count: int) -> bool:
    """Whether shapes may be missing. More than the limit are there only when matches went past it, and then there may be all of them."""
    if limit is None or shapes is None or len(shapes) < limit:
        return False
    return len(shapes) == limit or len(shapes) < count


def _annotation_preview(
    annotation_summary: dict | None,
    suggestions: dict | None,
    bbox_limit: int | None,
    polygon_limit: int | None,
) -> ExploreAnnotationSummary | None:
    """The overlay of one image.

    The limits are the per-image geometry caps the summary was built with, `None` for geometry nobody asked for. Reaching a cap sets the matching `*_truncated` flag so the client can label the image as showing a partial overlay; the counts stay exact either way.
    """
    ann_summary = None
    if annotation_summary:
        bboxes = None
        if annotation_summary.get("bboxes"):
            bboxes = [BboxPreview(**bbox) for bbox in annotation_summary["bboxes"]]
        polygons = None
        if annotation_summary.get("polygons"):
            polygons = [PolygonPreview(**poly) for poly in annotation_summary["polygons"]]
        ann_summary = ExploreAnnotationSummary(
            detection_count=annotation_summary.get("detection_count", 0),
            segmentation_count=annotation_summary.get("segmentation_count", 0),
            bboxes=bboxes,
            polygons=polygons,
            match_count=annotation_summary.get("match_count"),
            bboxes_truncated=_is_cut_off(
                bboxes,
                bbox_limit,
                annotation_summary["detection_count"] + annotation_summary["segmentation_count"],
            ),
            polygons_truncated=_is_cut_off(
                polygons, polygon_limit, annotation_summary["segmentation_count"]
            ),
            suggestions=suggestions and OpenSuggestions(**suggestions),
        )
    return ann_summary


async def explore(
    connection: AsyncConnection,
    project_id: int,
    filters: ImageFilterParams,
    *,
    page: int,
    page_size: int,
    include_bboxes: bool,
    include_polygons: bool,
    max_bboxes_per_image: int,
    max_polygons_per_image: int,
) -> ExplorePageResponse:
    """One page of the gallery: images, tags, exact annotation counts, and the asked-for shapes."""
    images, total = await ProjectImageRepository.explore(
        connection, project_id=project_id, page=page, page_size=page_size, filters=filters
    )
    image_ids = [image["id"] for image in images]
    summaries = await AnnotationSummaryRepository.get_summary_for_images(
        connection,
        project_id,
        image_ids,
        include_bboxes=include_bboxes,
        include_polygons=include_polygons,
        max_bboxes_per_image=max_bboxes_per_image,
        max_polygons_per_image=max_polygons_per_image,
        matching=matching_objects(project_id, filters),
    )
    bbox_limit = max_bboxes_per_image if include_bboxes else None
    polygon_limit = max_polygons_per_image if include_polygons else None
    suggestions = await ProjectImageRepository.open_suggestions(
        connection, project_id, image_ids, max_bboxes=bbox_limit, max_polygons=polygon_limit
    )
    tags_by_image = await SharedImageRepository.get_tags_bulk(connection, image_ids, project_id)
    reviewers = await ProjectImageRepository.reviewer_names(
        connection, {image["reviewed_by"] for image in images if image["reviewed_by"]}
    )
    models = _TagModels()
    return ExplorePageResponse(
        images=[
            SharedImageWithAnnotationPreview(
                **{
                    key: value
                    for key, value in image.items()
                    if key not in ("added_to_pool_at", "reviewed_by")
                },
                reviewed_by_name=reviewers.get(image["reviewed_by"]),
                thumbnail_url=thumbnail_url(image["file_path"]),
                tags=models.of(tags_by_image.get(image["id"], [])),
                annotation_summary=_annotation_preview(
                    summaries.get(image["id"]),
                    suggestions.get(image["id"]),
                    bbox_limit,
                    polygon_limit,
                ),
            )
            for image in images
        ],
        total=total,
        page=page,
        page_size=page_size,
        filters_applied=_filters_applied(filters),
    )


def _filters_applied(filters: ImageFilterParams) -> dict:
    """The filters the gallery shows as active, echoed back."""
    filters_applied = {}
    if filters.search:
        filters_applied["search"] = filters.search
    if filters.tag_ids:
        filters_applied["tag_ids"] = [str(t) for t in filters.tag_ids]
    if filters.excluded_tag_ids:
        filters_applied["excluded_tag_ids"] = [str(t) for t in filters.excluded_tag_ids]
    if filters.tag_ids or filters.excluded_tag_ids:
        filters_applied["include_match_mode"] = filters.include_match_mode
        filters_applied["exclude_match_mode"] = filters.exclude_match_mode
    if filters.task_ids is not None and len(filters.task_ids) > 0:
        filters_applied["task_ids"] = filters.task_ids
    if filters.job_id is not None:
        filters_applied["job_id"] = filters.job_id
    if filters.is_annotated is not None:
        filters_applied["is_annotated"] = filters.is_annotated
    if filters.has_suggestions is not None:
        filters_applied["has_suggestions"] = filters.has_suggestions
    if filters.review:
        filters_applied["review"] = filters.review
    if filters.filepath_paths is not None and len(filters.filepath_paths) > 0:
        filters_applied["filepath_paths"] = filters.filepath_paths
    if filters.formats:
        filters_applied["formats"] = filters.formats
    if filters.channels:
        filters_applied["channels"] = filters.channels
    if filters.image_uids is not None and len(filters.image_uids) > 0:
        filters_applied["image_uids"] = [str(uid) for uid in filters.image_uids]
    return filters_applied


def _built_in_histogram(stats: dict, name: str, display_name: str) -> NumericAggregation:
    """A histogram of an image property that is not an attribute the project defined."""
    return NumericAggregation(
        # The same for all of them: each sits in a field of its own, so nothing tells them apart by it
        schema_id=UUID(int=0),
        name=name,
        display_name=display_name,
        min_value=stats["min_value"],
        max_value=stats["max_value"],
        mean=stats["mean"],
        histogram=[HistogramBucket(**bucket) for bucket in stats["histogram"]],
    )


async def sidebar(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams
) -> SidebarAggregationResponse:
    """Counts and histograms over the images the filters match, for the filter sidebar."""
    # Get total and filtered image counts
    total_images = await ProjectImageRepository.get_pool_count(connection, project_id)

    # `None` means "no filter applied", so every aggregation below covers the whole pool. Anything else is the filtered set as a `SELECT`, which the aggregates match against with `IN (SELECT ...)`; its ids never come into Python. The set is looked up once for all of them. A filter matching nothing reports 0, not the project total.
    filtered_ids = None
    filtered_images_count = total_images
    if not filters.is_empty():
        filtered_ids = await ImageScopeRepository.keep_scope(
            connection, ProjectImageRepository.filtered_image_ids_subquery(project_id, filters)
        )
        filtered_images_count = await ImageScopeRepository.count_scope(connection, filtered_ids)

    # Fast path when no images match: avoid scanning tags, annotations, attributes and histograms
    if filtered_images_count == 0:
        project_tags = await TagRepository.list_for_project(connection, project_id)
        project_labels = await LabelRepository.list_for_project(connection, project_id)
        return SidebarAggregationResponse(
            total_images=total_images,
            filtered_images=0,
            tags=[
                TagCount(id=t["id"], name=t["name"], color=t["color"], count=0)
                for t in project_tags
            ],
            labels=[
                LabelCount(id=lb["id"], name=lb["name"], color=lb["color"], count=0)
                for lb in project_labels
            ],
            images_with_suggestions=0,
            has_suggestions=total_images > 0
            and await ImageScopeRepository.any_suggestion(connection, project_id),
            categorical_attributes=[],
            numeric_attributes=[],
            computed=ComputedFieldsAggregation(
                size_distribution=SizeDistribution(**EMPTY_SIZE_DISTRIBUTION),
                width_stats=_built_in_histogram(EMPTY_NUMERIC_STATS, "width", "Width"),
                height_stats=_built_in_histogram(EMPTY_NUMERIC_STATS, "height", "Height"),
                file_size_stats=_built_in_histogram(
                    EMPTY_NUMERIC_STATS, "file_size_bytes", "File Size"
                ),
            ),
        )

    # Tag counts over the results, not over the project: a sidebar reporting 412 images carrying
    # `red` beside `filtered_images: 3` was describing a different image set from the gallery.
    # Every project tag stays in the list so the client can still offer it as a filter to add;
    # only the count narrows.
    filtered_tag_counts = await ImageScopeRepository.tag_counts(
        connection, project_id, filtered_ids
    )
    project_tags = await TagRepository.list_for_project(connection, project_id)
    tag_counts = [
        TagCount(
            id=t["id"],
            name=t["name"],
            color=t["color"],
            count=filtered_tag_counts.get(t["id"], 0),
        )
        for t in project_tags
    ]

    label_counts = await ImageScopeRepository.label_counts(
        connection, project_id, filters, filtered_ids
    )

    suggested_images = await ImageScopeRepository.suggestion_count(
        connection, project_id, filters, filtered_ids
    )

    review_counts = await ImageScopeRepository.review_counts(connection, project_id, filtered_ids)

    # Get attribute schemas
    schemas = await AttributeSchemaRepository.list_for_project(
        connection, project_id, is_filterable=True
    )

    # Build categorical and numeric aggregations
    categorical_aggregations = []
    numeric_aggregations = []

    for schema in schemas:
        if schema["field_type"] == "categorical":
            values = await ImageAttributeRepository.get_categorical_aggregation(
                connection, project_id, schema["id"], filtered_ids
            )
            categorical_aggregations.append(
                CategoricalAggregation(
                    schema_id=schema["id"],
                    name=schema["name"],
                    display_name=schema.get("display_name"),
                    color=schema["color"],
                    values=[CategoricalValueCount(**v) for v in values],
                )
            )
        elif schema["field_type"] == "numeric":
            stats = await ImageAttributeRepository.get_numeric_aggregation(
                connection, project_id, schema["id"], filtered_ids
            )
            if stats["histogram"]:  # Only include if there's data
                numeric_aggregations.append(
                    NumericAggregation(
                        schema_id=schema["id"],
                        name=schema["name"],
                        display_name=schema.get("display_name"),
                        min_value=stats["min_value"],
                        max_value=stats["max_value"],
                        mean=stats["mean"],
                        histogram=[HistogramBucket(**b) for b in stats["histogram"]],
                    )
                )

    # Size distribution and numeric column histograms in a single combined scan.
    size_dist, widths, heights, file_sizes = await ImageScopeRepository.computed_field_stats(
        connection, project_id, filtered_ids
    )
    width_stats = _built_in_histogram(widths, "width", "Width")
    height_stats = _built_in_histogram(heights, "height", "Height")
    file_size_stats = _built_in_histogram(file_sizes, "file_size_bytes", "File Size")

    return SidebarAggregationResponse(
        total_images=total_images,
        filtered_images=filtered_images_count,
        tags=tag_counts,
        labels=[LabelCount(**label) for label in label_counts],
        images_with_suggestions=suggested_images,
        has_suggestions=suggested_images > 0
        or await ImageScopeRepository.any_suggestion(connection, project_id),
        review=ReviewCounts(**review_counts),
        categorical_attributes=categorical_aggregations,
        numeric_attributes=numeric_aggregations,
        computed=ComputedFieldsAggregation(
            size_distribution=SizeDistribution(**size_dist),
            width_stats=width_stats,
            height_stats=height_stats,
            file_size_stats=file_size_stats,
        ),
    )


# ============================================================================
# Tags
# ============================================================================
async def _require_project_tags(
    connection: AsyncConnection, project_id: int, tag_ids: list[UUID]
) -> None:
    for tag_id in tag_ids:
        if not await TagRepository.get_by_id(connection, tag_id, project_id):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Tag {tag_id} not found in this project",
            )


async def add_tags(
    connection: AsyncConnection,
    project_id: int,
    image_id: UUID,
    tag_ids: list[UUID],
    user_id: UUID,
) -> tuple[list[dict], list[ReplacedTagInfo]]:
    """Tag one image. Returns its tags afterwards and those that made way for a new one."""
    # Verify image exists and is in project pool
    image = await SharedImageRepository.get_by_id(connection, image_id)
    if not image:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Image not found",
        )

    # Verify image is in project pool
    in_pool = await ProjectImageRepository.is_in_pool(connection, project_id, image_id)
    if not in_pool:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Image is not in this project's pool",
        )

    await _require_project_tags(connection, project_id, tag_ids)

    # Add tags with automatic replacement (1-tag-per-label rule)
    replaced_tags = []
    for tag_id in tag_ids:
        new_link, replaced_info = await SharedImageTagRepository.add_tag_with_replacement(
            connection, project_id, image_id, tag_id, user_id
        )
        if replaced_info:
            replaced_tags.append(
                ReplacedTagInfo(
                    tag_id=replaced_info["tag_id"],
                    tag_name=replaced_info["tag_name"],
                    label_id=replaced_info["category_id"],
                    label_name=replaced_info["category_name"],
                )
            )

    tags = await SharedImageTagRepository.get_tags_for_image(connection, project_id, image_id)
    return tags, replaced_tags


async def remove_tag(
    connection: AsyncConnection, project_id: int, image_id: UUID, tag_id: UUID
) -> list[dict]:
    """Take a tag off one image. Returns the tags it still has."""
    if not await SharedImageRepository.get_by_id(connection, image_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Image not found")
    await SharedImageTagRepository.remove_tag(connection, project_id, image_id, tag_id)
    return await SharedImageTagRepository.get_tags_for_image(connection, project_id, image_id)


async def resolve_bulk_targets(
    connection: AsyncConnection,
    project_id: int,
    payload: BulkImageTargets,
) -> list[UUID] | Select:
    """Resolve which images a bulk request acts on.

    An explicit ``shared_image_ids`` list is used as given; the request schema caps it at 500.
    A ``scope`` comes back as the **statement** that selects the matching ids, not as the ids: the
    repository freezes it once and joins against it, so a 50 000-image scope costs the same number
    of round trips as a 50-image one. Membership is still resolved **at action time** — the set is
    whatever matches when the request arrives, minus the caller's ``excluded_image_ids``, so images
    added since the user made the selection are included and images that stopped matching are not.

    The scope is sized before anything is written, and a request whose (image, tag) pairs exceed
    `MAX_BULK_TAG_PAIRS` is refused outright rather than accepted and left to time out.
    """
    if payload.shared_image_ids:
        return payload.shared_image_ids
    if payload.scope is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide either a non-empty shared_image_ids list or scope",
        )

    scope = payload.scope
    ids_query = ImageScopeRepository.filtered_scope(
        project_id, scope.filters, scope.excluded_image_ids
    )
    matched = await ImageScopeRepository.count_scope(connection, ids_query)
    if not matched:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Filter matches no images in this project's pool",
        )
    if matched > MAX_FILTER_RESOLVED_IMAGES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Filter matches more than {MAX_FILTER_RESOLVED_IMAGES} images; "
                "narrow the filters before applying a bulk action"
            ),
        )
    tag_count = len(payload.tag_ids) if isinstance(payload, BulkTagScopedRequest) else 0
    pairs = matched * tag_count
    if pairs > MAX_BULK_TAG_PAIRS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"{matched} images x {tag_count} tags is {pairs} tag assignments, "
                f"over the {MAX_BULK_TAG_PAIRS} limit for one request; "
                "narrow the filters or apply fewer tags at a time"
            ),
        )
    return ids_query


async def preview_bulk_tag(
    connection: AsyncConnection, project_id: int, payload: BulkTagScopedRequest
) -> dict:
    """What `bulk_tag` would add and replace if it ran now."""
    targets = await resolve_bulk_targets(connection, project_id, payload)
    return await SharedImageTagRepository.get_bulk_tag_preview(
        connection, project_id, targets, payload.tag_ids
    )


async def bulk_tag(
    connection: AsyncConnection, project_id: int, payload: BulkTagScopedRequest, user_id: UUID
) -> dict:
    """Tag many images. A tag from a label the image already has a tag of replaces that one."""
    await _require_project_tags(connection, project_id, payload.tag_ids)
    targets = await resolve_bulk_targets(connection, project_id, payload)

    # Filter-resolved targets come from the pool by construction, so only an explicitly supplied list needs checking.
    if payload.shared_image_ids:
        missing = await ProjectImageRepository.first_not_in_pool(
            connection, project_id, payload.shared_image_ids
        )
        if missing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Image {missing} is not in this project's pool",
            )

    # The replacement breakdown comes back from the same DELETE that performed the replacements; asking for it afterwards with the preview query could only ever answer an empty map, since by then the displaced tags are gone.
    return await SharedImageTagRepository.bulk_add_tags_with_replacement(
        connection, project_id, targets, payload.tag_ids, user_id
    )


async def bulk_untag(
    connection: AsyncConnection, project_id: int, payload: BulkTagScopedRequest
) -> tuple[int, int]:
    """Returns how many tags were removed and how many images the request covered."""
    targets = await resolve_bulk_targets(connection, project_id, payload)
    image_count = (
        len(targets)
        if isinstance(targets, list)
        else await ImageScopeRepository.count_scope(connection, targets)
    )
    removed = await SharedImageTagRepository.bulk_remove_tags(
        connection, project_id, targets, payload.tag_ids
    )
    return removed, image_count


# ============================================================================
# Review
# ============================================================================
async def bulk_review(
    connection: AsyncConnection, project_id: int, payload: BulkReviewRequest, user_id: UUID
) -> tuple[int, int]:
    """Gives many images one verdict. Returns how many the request covered and how many changed."""
    targets = await resolve_bulk_targets(connection, project_id, payload)
    if isinstance(targets, list):
        missing = await ProjectImageRepository.first_not_in_pool(connection, project_id, targets)
        if missing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Image {missing} is not in this project's pool",
            )
        covered = len(set(targets))
    else:
        # Looked up once: with a filter on the verdict itself, the images would stop matching as they change
        targets = await ImageScopeRepository.keep_scope(connection, targets)
        covered = await ImageScopeRepository.count_scope(connection, targets)
    changed = await ProjectImageRepository.set_review(
        connection, project_id, targets, payload.state, user_id
    )
    return covered, changed
