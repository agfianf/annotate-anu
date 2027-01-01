"""Canonical image-membership filter contract.

``ImageFilterParams`` is the single description of *which* images a request is about. The gallery (`/explore`), export, and analytics all resolve their image set from it through `ProjectImageRepository.build_filtered_query`, so a filter that narrows the gallery narrows every count and every export built from the same filters.

It deliberately carries no paging or display fields (`page`, `page_size`, `include_annotations`, `include_bbox`, `include_polygon`): those change how a matching set is presented, not which images match.

This module also holds the request and response models built directly on top of the contract — the filter-scoped bulk-tag request, and the explore response with per-image geometry truncation flags.
"""

import re
from datetime import datetime
from typing import Annotated, Literal, NamedTuple, Self
from uuid import UUID

from pydantic import AfterValidator, BaseModel, Field, model_validator

from app.schemas.data_management import (
    AnnotationSummary,
    BboxPreview,
    ExploreResponse,
    PolygonPreview,
    SharedImageWithAnnotations,
)

MatchMode = Literal["AND", "OR"]

#: What a review said about an image of a project
ReviewVerdict = Literal["good", "needs_fix"]
#: The verdicts as a filter knows them, with a word for images nobody looked at yet
ReviewState = Literal["good", "needs_fix", "unreviewed"]

#: Upper bound on how many images a filter-scoped bulk action may resolve in one request.
MAX_FILTER_RESOLVED_IMAGES = 50_000


_LABEL_CONDITION = re.compile(
    r"([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?::(0(?:\.\d+)?|1(?:\.0+)?):(0(?:\.\d+)?|1(?:\.0+)?))?",
    re.IGNORECASE,
)


class LabelCondition(NamedTuple):
    """An image matches when it has a box or an outline of this label, within the confidence range if there is one."""

    label_id: UUID
    confidence: tuple[float, float] | None


def parse_label_condition(text: str) -> LabelCondition:
    """Read ``<label id>`` or ``<label id>:<lowest>:<highest>``, with confidences from 0 to 1."""
    match = _LABEL_CONDITION.fullmatch(text)
    if not match:
        raise ValueError("Give a label id, optionally followed by a range, as <id>:0.5:1")
    label_id, low, high = match.groups()
    return LabelCondition(UUID(label_id), None if low is None else (float(low), float(high)))


def _label_condition_text(text: str) -> str:
    parse_label_condition(text)
    return text


#: The grid an area of the image is named by. The heatmaps of Explore have the same one
REGION_COLUMNS, REGION_ROWS = 32, 24

_REGION = re.compile(r"\d{1,2}(?:,\d{1,2}){3}", re.ASCII)


class Region(NamedTuple):
    """An area of the image in cells of a grid of 32 columns and 24 rows, counted from 0 at the upper left. All four belong to it."""

    left: int
    top: int
    right: int
    bottom: int


def parse_region(text: str) -> Region:
    if not _REGION.fullmatch(text):
        raise ValueError("must be <left>,<top>,<right>,<bottom> in cells")
    region = Region(*map(int, text.split(",")))
    if not (
        region.left <= region.right < REGION_COLUMNS and region.top <= region.bottom < REGION_ROWS
    ):
        raise ValueError(f"must be inside {REGION_COLUMNS} columns and {REGION_ROWS} rows")
    return region


def _region_text(text: str) -> str:
    parse_region(text)
    return text


#: The largest whole number of a Postgres column of 4 bytes
MAX_INT = 2_147_483_647

RegionText = Annotated[str, AfterValidator(_region_text)]


class ImageFilterParams(BaseModel):
    """Canonical set of image-membership filters, shared by gallery, export, and analytics.

    Every field is optional and defaults to "no constraint". An empty instance matches every image in the project pool. Semantics of the less obvious fields:

    - `include_match_mode` / `exclude_match_mode` apply to `tag_ids` / `excluded_tag_ids` respectively. `OR` means any of the tags, `AND` means all of them. Exclusion is applied before inclusion, and in `AND` mode only images carrying *all* the excluded tags are removed.
    - `job_id` wins over `task_ids`: when a job is given, task ids are ignored. `is_annotated` is evaluated inside whichever scope applies — within that job, within those tasks, or across every job of the project when neither is given. A job, task, tag or label of another project matches nothing.
    - `is_annotated` means **an annotation of any kind**: a tag (`image_tags`), a box (`detections`), a mask (`segmentations`), or a pose (`keypoints`). Those are exactly the four tables that maintain the `images.is_annotated` column, and the predicate is built from the same mapping the write path uses, so the filter and the column can never disagree. It is not a per-kind filter: an image carrying only a classification tag matches `is_annotated=True` even though it has no geometry, and `is_annotated=False` means no annotation of any kind.
    - `labels` keeps images with a box (`detections`) or an outline (`segmentations`) of **any** of the labels, looked for in the same job or tasks as `is_annotated`. A label may carry a confidence range; a shape without a confidence was drawn by a person and counts as 1. Each entry is one string because a query string cannot carry nested objects.
    - `has_suggestions` keeps images on which a model's suggestion still waits for a decision (`predictions` with the state `open`), looked for in the same job or tasks as `is_annotated`. A suggestion is no annotation: it changes neither `is_annotated` nor any of the counts.
    - `review` keeps images with any of the given verdicts. A verdict belongs to the image in this project, not to a job, and is no annotation.
    - `longer_side_min` / `longer_side_max` look at the larger of width and height, both ends included. An image whose width or height is unknown never matches them. They are what a bar of the size chart selects; `width_*` and `height_*` constrain each side on its own.
    - `aspect_ratio_min` / `aspect_ratio_max` look at width divided by height, rounded to three decimals, both ends included. An image whose width or height is unknown never matches them.
    - `box_*` and `polygon_*` describe **one object**: an image matches when one and the same box meets every `box_*` constraint, and one and the same polygon every `polygon_*` constraint. With both kinds the image needs such a box and such a polygon. `labels` then has to hold for that object as well. They are looked for in the same job or tasks as `is_annotated`. (`bbox_count_*` and `polygon_count_*` count objects and are not about one of them.)
    - `box_size_*` and `polygon_size_*` are the side of a square as large as the object, in pixels of the image. An image of unknown size never matches them.
    - `box_region` / `polygon_region` name an area as `<left>,<top>,<right>,<bottom>` in cells of a grid of 32 columns and 24 rows, counted from 0, all four included. An object matches when it covers any part of the area.
    - `object_*` describe **one object** of either kind: an image matches when one and the same box or polygon meets every `object_*` constraint, and the `labels` too. Next to `box_*` or `polygon_*` they hold for that very object. `object_size_*` is its size as in `box_size_*`. The others are about the pixels inside the object and mean the same as the fields without `object_` do for a whole image; an object that was not measured yet never matches them. (`object_count_*` counts objects and is not about one of them.)
    - `labels_together` keeps images that have **each** of these labels, while `labels` needs one of them. Any box or outline of the label will do: what `box_*`, `polygon_*`, `object_*` and `labels` ask of an object is not asked of these.
    - `filepath_pattern` is a glob (`*`, `?`) matched case-insensitively against the whole path; `filepath_paths` are directory prefixes combined with OR.
    - Quality, RGB, and `issues` constraints only ever match images whose quality metrics finished computing; an image without completed metrics is excluded as soon as any of them is set.
    """

    # Tags
    tag_ids: list[UUID] | None = None
    excluded_tag_ids: list[UUID] | None = None
    include_match_mode: MatchMode = "OR"
    exclude_match_mode: MatchMode = "OR"

    # Task / job hierarchy and annotation status
    task_ids: list[int] | None = None
    job_id: int | None = None
    is_annotated: bool | None = Field(
        default=None,
        description="True matches images carrying an annotation of any kind — tag, box, mask, or keypoint; False matches images carrying none. Not per-annotation-kind: a classification-only image counts as annotated.",
    )

    # What models suggest
    has_suggestions: bool | None = Field(
        default=None,
        description="True matches images with at least one open suggestion of a model, False images without one. Accepted and rejected suggestions do not count",
    )

    # What a review said
    review: list[ReviewState] | None = Field(
        default=None,
        description="Images with any of these verdicts of a review in this project. `unreviewed` stands for images without one",
    )

    # Labels of boxes and outlines
    labels: list[Annotated[str, AfterValidator(_label_condition_text)]] | None = Field(
        default=None,
        description="Images with a box or an outline of any of these labels. Each entry is a label id, or `<label id>:<lowest>:<highest>` to look only at shapes in that confidence range (0-1)",
    )

    labels_together: list[UUID] | None = Field(
        default=None, description="Images that have each of these labels on a box or an outline"
    )

    # One box that meets all of these
    box_size_min: float | None = Field(
        default=None, ge=0, description="Side of a square as large as the box, in pixels"
    )
    box_size_max: float | None = Field(default=None, ge=0)
    box_ratio_min: float | None = Field(
        default=None, ge=0, description="Width of the box divided by its height, in pixels"
    )
    box_ratio_max: float | None = Field(default=None, ge=0)
    box_width_min: float | None = Field(
        default=None, ge=0, description="Width of the box as a part of the image (0-1)"
    )
    box_width_max: float | None = Field(default=None, ge=0)
    box_height_min: float | None = Field(
        default=None, ge=0, description="Height of the box as a part of the image (0-1)"
    )
    box_height_max: float | None = Field(default=None, ge=0)
    box_region: RegionText | None = Field(
        default=None,
        description="Area a box covers a part of: `<left>,<top>,<right>,<bottom>` in cells of 32 columns and 24 rows",
    )

    # One polygon that meets all of these
    polygon_size_min: float | None = Field(
        default=None, ge=0, description="Side of a square as large as the polygon, in pixels"
    )
    polygon_size_max: float | None = Field(default=None, ge=0)
    polygon_points_min: int | None = Field(
        default=None, ge=0, le=MAX_INT, description="Points of the polygon"
    )
    polygon_points_max: int | None = Field(default=None, ge=0, le=MAX_INT)
    polygon_fill_min: float | None = Field(
        default=None, ge=0, description="Part of the box around the polygon that is inside it (0-1)"
    )
    polygon_fill_max: float | None = Field(default=None, ge=0)
    polygon_region: RegionText | None = Field(
        default=None, description="Area a polygon covers a part of, written as `box_region`"
    )

    # One box or polygon that meets all of these
    object_size_min: float | None = Field(
        default=None, ge=0, description="Side of a square as large as the object, in pixels"
    )
    object_size_max: float | None = Field(default=None, ge=0)
    object_red_min: float | None = Field(
        default=None, ge=0, le=1, description="Average red inside the object (0-1)"
    )
    object_red_max: float | None = Field(default=None, ge=0, le=1)
    object_green_min: float | None = Field(
        default=None, ge=0, le=1, description="Average green inside the object (0-1)"
    )
    object_green_max: float | None = Field(default=None, ge=0, le=1)
    object_blue_min: float | None = Field(
        default=None, ge=0, le=1, description="Average blue inside the object (0-1)"
    )
    object_blue_max: float | None = Field(default=None, ge=0, le=1)
    object_brightness_min: float | None = Field(
        default=None, ge=0, le=1, description="Average light inside the object (0-1)"
    )
    object_brightness_max: float | None = Field(default=None, ge=0, le=1)
    object_contrast_min: float | None = Field(
        default=None,
        ge=0,
        le=1,
        description="How much the pixels of the object differ in light (0-1)",
    )
    object_contrast_max: float | None = Field(default=None, ge=0, le=1)
    object_laplacian_min: float | None = Field(
        default=None,
        ge=0,
        description="Sharpness of the object: the variance of the Laplacian, without an upper end",
    )
    object_laplacian_max: float | None = Field(default=None, ge=0)
    object_colorfulness_min: float | None = Field(
        default=None,
        ge=0,
        le=1,
        description="Difference between the strongest and the weakest channel average of the object (0 is grey)",
    )
    object_colorfulness_max: float | None = Field(default=None, ge=0, le=1)
    object_warmth_min: float | None = Field(
        default=None, ge=-1, le=1, description="Average red of the object minus blue (-1 to 1)"
    )
    object_warmth_max: float | None = Field(default=None, ge=-1, le=1)

    # Identity and path
    search: str | None = Field(default=None, max_length=255)
    filepath_pattern: str | None = Field(default=None, max_length=255)
    filepath_paths: list[str] | None = None
    image_uids: list[UUID] | None = None

    # Dimensions
    width_min: int | None = Field(default=None, ge=0)
    width_max: int | None = Field(default=None, ge=0)
    height_min: int | None = Field(default=None, ge=0)
    height_max: int | None = Field(default=None, ge=0)
    longer_side_min: int | None = Field(
        default=None, ge=0, description="Minimum of the larger of width and height, in pixels"
    )
    longer_side_max: int | None = Field(
        default=None, ge=0, description="Maximum of the larger of width and height, in pixels"
    )
    file_size_min: int | None = Field(default=None, ge=0)
    file_size_max: int | None = Field(default=None, ge=0)
    aspect_ratio_min: float | None = Field(
        default=None, ge=0, description="Minimum aspect ratio (width/height)"
    )
    aspect_ratio_max: float | None = Field(
        default=None, ge=0, description="Maximum aspect ratio (width/height)"
    )

    formats: list[str] | None = Field(
        default=None,
        description="Images in any of these file formats, such as `JPEG`, `PNG` or `WebP`, in upper or lower case. `unknown` stands for images of which neither the type nor the name says it",
    )
    channels: list[str] | None = Field(
        default=None,
        description="Images with any of these numbers of channels: `1` grey, `2` grey with transparency, `3` color, `4` color with transparency. `unknown` stands for files that could not be read, or not yet",
    )

    # Annotation counts
    object_count_min: int | None = Field(
        default=None,
        ge=0,
        description="Minimum annotation count per image (detections + segmentations)",
    )
    object_count_max: int | None = Field(
        default=None,
        ge=0,
        description="Maximum annotation count per image (detections + segmentations)",
    )
    bbox_count_min: int | None = Field(
        default=None, ge=0, description="Minimum bbox (detection) count per image"
    )
    bbox_count_max: int | None = Field(
        default=None, ge=0, description="Maximum bbox (detection) count per image"
    )
    polygon_count_min: int | None = Field(
        default=None, ge=0, description="Minimum polygon (segmentation) count per image"
    )
    polygon_count_max: int | None = Field(
        default=None, ge=0, description="Maximum polygon (segmentation) count per image"
    )

    # Quality metrics
    quality_min: float | None = Field(
        default=None, ge=0, le=1, description="Minimum overall quality score (0-1)"
    )
    quality_max: float | None = Field(
        default=None, ge=0, le=1, description="Maximum overall quality score (0-1)"
    )
    sharpness_min: float | None = Field(
        default=None, ge=0, le=1, description="Minimum sharpness score (0-1)"
    )
    sharpness_max: float | None = Field(
        default=None, ge=0, le=1, description="Maximum sharpness score (0-1)"
    )
    laplacian_min: float | None = Field(
        default=None,
        ge=0,
        description="Minimum sharpness as it was measured: the variance of the Laplacian, without an upper end",
    )
    laplacian_max: float | None = Field(default=None, ge=0)
    brightness_min: float | None = Field(
        default=None, ge=0, le=1, description="Minimum brightness score (0-1)"
    )
    brightness_max: float | None = Field(
        default=None, ge=0, le=1, description="Maximum brightness score (0-1)"
    )
    contrast_min: float | None = Field(
        default=None, ge=0, le=1, description="Minimum contrast score (0-1)"
    )
    contrast_max: float | None = Field(
        default=None, ge=0, le=1, description="Maximum contrast score (0-1)"
    )
    uniqueness_min: float | None = Field(
        default=None, ge=0, le=1, description="Minimum uniqueness score (0-1)"
    )
    uniqueness_max: float | None = Field(
        default=None, ge=0, le=1, description="Maximum uniqueness score (0-1)"
    )

    # RGB channel averages
    red_min: float | None = Field(
        default=None, ge=0, le=1, description="Minimum red channel average (0-1)"
    )
    red_max: float | None = Field(
        default=None, ge=0, le=1, description="Maximum red channel average (0-1)"
    )
    green_min: float | None = Field(
        default=None, ge=0, le=1, description="Minimum green channel average (0-1)"
    )
    green_max: float | None = Field(
        default=None, ge=0, le=1, description="Maximum green channel average (0-1)"
    )
    blue_min: float | None = Field(
        default=None, ge=0, le=1, description="Minimum blue channel average (0-1)"
    )
    blue_max: float | None = Field(
        default=None, ge=0, le=1, description="Maximum blue channel average (0-1)"
    )
    colorfulness_min: float | None = Field(
        default=None,
        ge=0,
        le=1,
        description="Minimum difference between the strongest and the weakest channel average (0 is grey)",
    )
    colorfulness_max: float | None = Field(default=None, ge=0, le=1)
    warmth_min: float | None = Field(
        default=None, ge=-1, le=1, description="Minimum red channel average minus blue (-1 to 1)"
    )
    warmth_max: float | None = Field(default=None, ge=-1, le=1)

    # Quality issues: blur, low_brightness, high_brightness, low_contrast, duplicate
    issues: list[str] | None = Field(
        default=None,
        description="Filter by quality issues: blur, low_brightness, high_brightness, low_contrast, duplicate",
    )

    def is_empty(self) -> bool:
        """True when no constraint is set, i.e. the filter matches the whole project pool."""
        return self == ImageFilterParams()


class FilterScope(BaseModel):
    """A filter set minus a handful of individually excluded images.

    Used by bulk actions that operate on "everything matching the current filters". Membership is resolved **at action time**: the server runs the filter when the request arrives, so images added to the project after the user pressed the button are included and images that stopped matching are not. `excluded_image_ids` are removed from whatever the filter resolves to.
    """

    filters: ImageFilterParams = Field(default_factory=ImageFilterParams)
    excluded_image_ids: list[UUID] = Field(default_factory=list)


class BulkImageTargets(BaseModel):
    """The images a bulk request acts on, named either explicitly or by filter.

    Send `shared_image_ids` for an explicit list, or `scope` to act on every image matching a filter set. Exactly one of the two must be present.
    """

    shared_image_ids: list[UUID] | None = Field(
        default=None,
        max_length=500,
        description="Explicit image IDs to act on. Omit when using `scope`.",
    )
    scope: FilterScope | None = Field(
        default=None,
        description="Act on every image matching these filters, minus `excluded_image_ids`. Resolved at action time.",
    )

    @model_validator(mode="after")
    def _exactly_one_target(self) -> Self:
        has_ids = bool(self.shared_image_ids)
        has_scope = self.scope is not None
        if has_ids == has_scope:
            raise ValueError("Provide either a non-empty shared_image_ids list or scope, not both")
        return self

    def resolved_scope(self) -> FilterScope:
        """The filter scope to resolve, for a request that did not name its images explicitly."""
        if self.scope is None:
            raise ValueError("Request names its images explicitly; there is no scope to resolve")
        return self.scope


class BulkTagScopedRequest(BulkImageTargets):
    """Tags for many images at once."""

    tag_ids: list[UUID] = Field(
        ...,
        min_length=1,
        max_length=50,
        description="Tag IDs to add",
    )


class BulkReviewRequest(BulkImageTargets):
    """One verdict for many images at once."""

    state: ReviewVerdict | None = Field(
        ..., description="The verdict. Null takes the verdict away, so that the image is unreviewed"
    )


class BulkReviewResponse(BaseModel):
    """What a bulk review did."""

    images_affected: int = Field(..., description="Images that have the verdict now")
    images_changed: int = Field(..., description="Those that did not have it before")


class BulkTagPreviewScopedRequest(BulkTagScopedRequest):
    """Preview request for a bulk tag operation, targeted the same way as the operation itself."""


class AnnotationSummaryWithTruncation(AnnotationSummary):
    """Annotation summary that says when its geometry preview was capped.

    `detection_count` and `segmentation_count` are always exact. `bboxes` and `polygons` are only populated when the caller asked for geometry, and each is capped per image; the matching `*_truncated` flag is true when that cap was reached, so the UI can label the image as showing a partial overlay.
    """

    bboxes_truncated: bool = Field(
        default=False, description="True when the bbox preview hit its per-image cap"
    )
    polygons_truncated: bool = Field(
        default=False, description="True when the polygon preview hit its per-image cap"
    )


class OpenSuggestions(BaseModel):
    """What models suggest on an image and nobody has decided on yet. None of it is part of the annotation counts.

    Every suggestion is listed at most once: as an outline if it has one and outlines were asked for, else as a box.
    """

    count: int = Field(..., description="Open suggestions of the image, however many are listed")
    bboxes: list[BboxPreview] = Field(default_factory=list)
    polygons: list[PolygonPreview] = Field(default_factory=list)
    truncated: bool = Field(
        default=False,
        description="True when a per-image cap left some out. The most confident ones are kept",
    )


class ExploreAnnotationSummary(AnnotationSummaryWithTruncation):
    """The annotation summary of a gallery image, with the open suggestions beside it."""

    suggestions: OpenSuggestions | None = Field(
        default=None, description="Null when the image has no open suggestion"
    )


class SharedImageWithAnnotationPreview(SharedImageWithAnnotations):
    """Shared image whose annotation summary carries truncation flags.

    Narrows `annotation_summary` to the truncation-aware summary. That is a subtype of what the base declares, so anything reading a base instance still reads a valid one; nothing constructs a base `SharedImageWithAnnotations` with a plain summary and then assigns it here.
    """

    annotation_summary: ExploreAnnotationSummary | None = None
    review_state: ReviewVerdict | None = Field(
        default=None, description="Verdict of a review. Null while nobody looked"
    )
    reviewed_at: datetime | None = None
    reviewed_by_name: str | None = None


class ExplorePageResponse(ExploreResponse):
    """Explore response whose images carry geometry truncation flags."""

    images: list[SharedImageWithAnnotationPreview]
