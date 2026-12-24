"""The numbers behind the analytics panels, each one aggregated in SQL over the images the filters match."""

import math
from collections import Counter
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncConnection

from app.repositories.analytics import AnalyticsRepository
from app.repositories.tag import TagRepository
from app.repositories.tag_category import TagCategoryRepository
from app.schemas.analytics import (
    AnnotationAnalysisResponse,
    AnnotationPoint,
    AspectRatioDistributionBucket,
    BboxCountBucket,
    CenterOfMass,
    ClassDistribution,
    DensityBucket,
    DimensionInsightsRecommendedResize,
    DimensionInsightsScatterPoint,
    EnhancedDatasetStatsResponse,
    FlaggedImage,
    FlaggedImageEnhanced,
    ImageQualityResponse,
    IssueBreakdown,
    IssueBreakdownEnhanced,
    PolygonCountBucket,
    QualityBucket,
    QualityMetricsAverages,
    QualityStatusCounts,
    Spread,
)
from app.schemas.data_management import (
    AspectRatioBucket,
    DatasetStatsResponse,
    DimensionBucket,
    FileSizeStats,
    TagDistribution,
)
from app.schemas.image_filters import ImageFilterParams

#: Density buckets for objects per image, inclusive at both ends.
DENSITY_BUCKETS: tuple[tuple[str, int, int], ...] = (
    ("0", 0, 0),
    ("1", 1, 1),
    ("2-5", 2, 5),
    ("6-10", 6, 10),
    ("11-20", 11, 20),
    ("21+", 21, 10000),
)

#: Quality score buckets shown on the overall-quality histogram.
QUALITY_BUCKETS: tuple[tuple[str, float, float], ...] = (
    ("Poor (0-0.3)", 0.0, 0.3),
    ("Fair (0.3-0.5)", 0.3, 0.5),
    ("Good (0.5-0.7)", 0.5, 0.7),
    ("Excellent (0.7-1.0)", 0.7, 1.0),
)

#: Shared 0-1 buckets for every individual metric and RGB channel histogram.
SCORE_BUCKETS: tuple[tuple[str, float, float], ...] = (
    ("0.0-0.2", 0.0, 0.2),
    ("0.2-0.4", 0.2, 0.4),
    ("0.4-0.6", 0.4, 0.6),
    ("0.6-0.8", 0.6, 0.8),
    ("0.8-1.0", 0.8, 1.0),
)

#: The metric columns shown as histograms, with their buckets.
QUALITY_HISTOGRAMS: dict[str, tuple[tuple[str, float, float], ...]] = {
    "overall_quality": QUALITY_BUCKETS,
    "sharpness": SCORE_BUCKETS,
    "brightness": SCORE_BUCKETS,
    "contrast": SCORE_BUCKETS,
    "uniqueness": SCORE_BUCKETS,
    "red_avg": SCORE_BUCKETS,
    "green_avg": SCORE_BUCKETS,
    "blue_avg": SCORE_BUCKETS,
}

#: How many points the scatter plot and the heatmap overlay carry at most.
MAX_PLOTTED_POINTS = 500


def _sturges_bin_count(n: int, max_bins: int) -> int:
    """Sturges' rule, clamped to between three and ``max_bins`` bins."""
    return min(max(math.ceil(math.log2(n) + 1), 3), max_bins)


def dimension_bins(
    count: int, min_val: int, max_val: int, max_bins: int = 8
) -> list[tuple[int, int]]:
    """Evenly spaced integer bins for ``count`` values spanning ``min_val``..``max_val``.

    Takes the range and the population size rather than the values themselves, so the bins can be chosen without pulling every image into memory. Sturges' rule only ever needed the count.
    """
    if count <= 0:
        return []
    if min_val == max_val:
        return [(min_val, max_val)]

    num_bins = _sturges_bin_count(count, max_bins)
    width = (max_val - min_val) / num_bins
    bins = []
    for index in range(num_bins):
        bin_min = int(min_val + index * width)
        bin_max = max_val if index == num_bins - 1 else int(min_val + (index + 1) * width)
        bins.append((bin_min, bin_max))
    return bins


def ratio_bins(
    count: int, min_val: float, max_val: float, max_bins: int = 8
) -> list[tuple[float, float]]:
    """Evenly spaced aspect-ratio bins, rounded to two decimals as the panels display them."""
    if count <= 0:
        return []
    if min_val == max_val:
        return [(min_val, max_val)]

    num_bins = _sturges_bin_count(count, max_bins)
    width = (max_val - min_val) / num_bins
    bins = []
    for index in range(num_bins):
        bin_min = round(min_val + index * width, 2)
        bin_max = (
            round(max_val, 2) if index == num_bins - 1 else round(min_val + (index + 1) * width, 2)
        )
        bins.append((bin_min, bin_max))
    return bins


def _create_dynamic_bins(
    values: list[int], min_bins: int = 8, max_bins: int = 12
) -> list[tuple[str, int, int]]:
    """
    Create dynamic bins using Sturges' rule.

    Args:
        values: List of integer values to bin
        min_bins: Minimum number of bins (default 8)
        max_bins: Maximum number of bins (default 12)

    Returns:
        List of (label, min_val, max_val) tuples
    """
    if not values:
        return []

    # Filter to only non-negative values
    values = [v for v in values if v >= 0]
    if not values:
        return []

    n = len(values)
    # Sturges' rule: k = ceil(log2(n) + 1)
    num_bins = min(max_bins, max(min_bins, int(math.ceil(math.log2(n + 1) + 1))))

    min_val = min(values)
    max_val = max(values)

    # If all values are the same
    if min_val == max_val:
        return [(str(min_val), min_val, max_val)]

    # Calculate bin width (use ceil to ensure coverage)
    range_size = max_val - min_val
    bin_width = math.ceil(range_size / num_bins)

    # Ensure bin_width is at least 1
    bin_width = max(1, bin_width)

    bins = []
    current_start = min_val

    for i in range(num_bins):
        start = current_start
        # Last bin should include max_val
        if i == num_bins - 1:
            end = max_val
        else:
            end = start + bin_width - 1
            # Don't exceed max_val
            end = min(end, max_val)

        # Create label
        if start == end:
            label = str(start)
        else:
            label = f"{start}-{end}"

        bins.append((label, start, end))

        current_start = end + 1
        # Stop if we've covered the entire range
        if current_start > max_val:
            break

    return bins


def _gini_coefficient(values: list[int]) -> float:
    """
    Compute Gini coefficient for imbalance measurement.
    0 = perfect equality, 1 = perfect inequality
    """
    if not values or sum(values) == 0:
        return 0.0

    sorted_values = sorted(values)
    n = len(sorted_values)
    cumsum = 0

    for i, val in enumerate(sorted_values):
        cumsum += (2 * (i + 1) - n - 1) * val

    return cumsum / (n * sum(sorted_values))


def _generate_balance_recommendations(
    class_distribution: list[dict], imbalance_score: float
) -> list[str]:
    """Generate actionable recommendations based on class balance."""
    recommendations = []

    if imbalance_score > 0.6:
        recommendations.append(
            "⚠️ Severe class imbalance detected. Consider collecting more data for underrepresented classes."
        )
    elif imbalance_score > 0.3:
        recommendations.append(
            "⚠️ Moderate class imbalance. Review underrepresented classes and consider augmentation."
        )

    # Find severely underrepresented classes
    severely_under = [
        c["tag_name"] for c in class_distribution if c["status"] == "severely_underrepresented"
    ]

    if severely_under:
        class_names = ", ".join(severely_under[:3])
        if len(severely_under) > 3:
            class_names += f", and {len(severely_under) - 3} more"
        recommendations.append(f"📊 Classes with <5% representation: {class_names}")

    # Check for dominant class
    if class_distribution and class_distribution[0]["percentage"] > 50:
        recommendations.append(
            f"⚠️ '{class_distribution[0]['tag_name']}' dominates with {class_distribution[0]['percentage']:.1f}% of annotations."
        )

    if not recommendations:
        recommendations.append("✅ Class balance looks healthy! No immediate action needed.")

    return recommendations


#: The project's tags, and (tag id, matching images carrying it) for each tag in use.
TagUsage = tuple[list[dict], list[tuple[UUID, int]]]


async def tag_usage(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams
) -> TagUsage:
    """Read once by an endpoint whose panels both need it, and handed to each of them."""
    return (
        await TagRepository.list_for_project(connection, project_id),
        await AnalyticsRepository.tag_image_counts(connection, project_id, filters),
    )


async def tag_distribution(
    connection: AsyncConnection,
    project_id: int,
    filters: ImageFilterParams,
    usage: TagUsage | None = None,
) -> list[TagDistribution]:
    """Tags carried by the matching images, most used first.

    A "current results" facet: each count is the number of *matching* images carrying the tag, so the distribution narrows as the gallery narrows. Tags no matching image carries are absent rather than listed as zero, which is what the panel has always shown.
    """
    all_tags, counts = usage or await tag_usage(connection, project_id, filters)
    if not counts:
        return []

    tag_map = {tag["id"]: tag for tag in all_tags}
    all_categories = await TagCategoryRepository.list_for_project(connection, project_id)
    category_map = {category["id"]: category for category in all_categories}

    distribution = []
    for tag_id, count in counts:
        tag_info = tag_map.get(tag_id)
        if not tag_info:
            continue
        category_id = tag_info.get("category_id")
        category_info = category_map.get(category_id) if category_id else None
        distribution.append(
            TagDistribution(
                tag_id=str(tag_id),
                name=tag_info["name"],
                count=count,
                color=tag_info.get("color", "#6B7280"),
                category_id=str(category_id) if category_id else None,
                category_name=category_info["name"] if category_info else None,
                category_color=category_info.get("color") if category_info else None,
            )
        )
    return distribution


async def dimension_histogram(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams, summary: dict
) -> list[DimensionBucket]:
    """Histogram of each matching image's larger dimension."""
    bins = dimension_bins(
        summary["measured_images"], summary["min_dimension"], summary["max_dimension"]
    )
    if not bins:
        return []
    counts = await AnalyticsRepository.dimension_bucket_counts(
        connection, project_id, filters, bins
    )
    return [
        DimensionBucket(bucket=f"{low}-{high}px", count=count, min=low, max=high)
        for (low, high), count in zip(bins, counts)
    ]


async def aspect_ratio_histogram(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams, summary: dict
) -> list[AspectRatioBucket]:
    """Histogram of width divided by height across the matching images."""
    bins = ratio_bins(
        summary["measured_images"],
        round(summary["min_ratio"], 3),
        round(summary["max_ratio"], 3),
    )
    if not bins:
        return []
    counts = await AnalyticsRepository.aspect_ratio_bucket_counts(
        connection, project_id, filters, bins
    )
    return [
        AspectRatioBucket(bucket=f"{low:.2f}-{high:.2f}", count=count, min=low, max=high)
        for (low, high), count in zip(bins, counts)
    ]


async def file_size_stats(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams
) -> FileSizeStats:
    """Min, max, mean, and median file size over the matching images."""
    summary = await AnalyticsRepository.file_size_summary(connection, project_id, filters)
    return FileSizeStats(
        min=summary["min"],
        max=summary["max"],
        avg=summary["avg"],
        median=summary["median"],
    )


def _round_to_multiple(value: int, multiple: int = 32) -> int:
    return max(multiple, ((value + multiple // 2) // multiple) * multiple)


async def dimension_insights(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams, summary: dict
) -> dict:
    """Median dimensions, spread, a resize recommendation, and a sampled scatter plot.

    Every statistic is exact over the whole matching set. `scatter_data` is the one sampled field: at most `MAX_PLOTTED_POINTS` points drawn systematically (every *k*-th image in gallery order), with `scatter_total` and `scatter_sample_size` saying what the plot is a sample of.
    """
    measured = summary["measured_images"]
    if not measured:
        return {
            "median_width": 0,
            "median_height": 0,
            "median_aspect_ratio": 1.0,
            "min_width": 0,
            "max_width": 0,
            "min_height": 0,
            "max_height": 0,
            "dimension_variance": 0.0,
            "recommended_resize": {"width": 640, "height": 640, "reason": "No dimension data"},
            "scatter_data": [],
            "scatter_total": 0,
            "scatter_sample_size": 0,
            "aspect_ratio_distribution": [],
        }

    median_width = summary["median_width"]
    median_height = summary["median_height"]
    median_ratio = summary["median_ratio"]

    cv_width = summary["stddev_width"] / summary["avg_width"] if summary["avg_width"] else 0.0
    cv_height = summary["stddev_height"] / summary["avg_height"] if summary["avg_height"] else 0.0
    dimension_variance = min((cv_width + cv_height) / 2 / 0.5, 1.0)

    if 0.9 <= median_ratio <= 1.1:
        size = _round_to_multiple((median_width + median_height) // 2)
        recommended_resize = {
            "width": size,
            "height": size,
            "reason": f"Near-square median ({median_ratio:.2f}), recommend square",
        }
    else:
        recommended_resize = {
            "width": _round_to_multiple(median_width),
            "height": _round_to_multiple(median_height),
            "reason": f"Based on median dimensions ({median_width}x{median_height})",
        }

    shapes = await AnalyticsRepository.aspect_ratio_shape_counts(connection, project_id, filters)
    scatter = await AnalyticsRepository.dimension_scatter_sample(
        connection, project_id, filters, total=measured, limit=MAX_PLOTTED_POINTS
    )

    return {
        "median_width": median_width,
        "median_height": median_height,
        "median_aspect_ratio": round(median_ratio, 3),
        "min_width": summary["min_width"],
        "max_width": summary["max_width"],
        "min_height": summary["min_height"],
        "max_height": summary["max_height"],
        "dimension_variance": round(dimension_variance, 3),
        "recommended_resize": recommended_resize,
        "scatter_data": scatter,
        "scatter_total": measured,
        "scatter_sample_size": len(scatter),
        "aspect_ratio_distribution": [
            {"bucket": "Portrait (<0.9)", "count": shapes["portrait"], "min": 0.0, "max": 0.9},
            {"bucket": "Square (0.9-1.1)", "count": shapes["square"], "min": 0.9, "max": 1.1},
            {
                "bucket": "Landscape (1.1-2.0)",
                "count": shapes["landscape"],
                "min": 1.1,
                "max": 2.0,
            },
            {
                "bucket": "Ultra-wide (>2.0)",
                "count": shapes["ultra_wide"],
                "min": 2.0,
                "max": 100.0,
            },
        ],
    }


async def class_balance(
    connection: AsyncConnection,
    project_id: int,
    filters: ImageFilterParams,
    category_id: UUID | None,
    usage: TagUsage | None = None,
) -> dict:
    """Class distribution and imbalance over the matching images.

    Counts come from SQL; the Gini coefficient and the recommendation wording stay in Python so the panel keeps saying the same things it always did.
    """
    all_tags, counts = usage or await tag_usage(connection, project_id, filters)
    if category_id is not None:
        all_tags = [tag for tag in all_tags if tag.get("category_id") == category_id]
    tag_map = {tag["id"]: tag for tag in all_tags}

    counts = [(tag_id, count) for tag_id, count in counts if tag_id in tag_map]
    total_annotations = sum(count for _, count in counts)

    class_distribution = []
    for tag_id, count in counts:
        percentage = (count / total_annotations * 100) if total_annotations else 0.0
        if percentage < 5:
            tag_status = "severely_underrepresented"
        elif percentage < 15:
            tag_status = "underrepresented"
        else:
            tag_status = "healthy"
        class_distribution.append(
            {
                "tag_id": str(tag_id),
                "tag_name": tag_map[tag_id]["name"],
                "annotation_count": count,
                "image_count": count,
                "percentage": round(percentage, 2),
                "status": tag_status,
            }
        )

    imbalance_score = _gini_coefficient([count for _, count in counts])
    if imbalance_score < 0.3:
        imbalance_level = "balanced"
    elif imbalance_score < 0.6:
        imbalance_level = "moderate"
    else:
        imbalance_level = "severe"

    return {
        "class_distribution": class_distribution,
        "imbalance_score": round(imbalance_score, 3),
        "imbalance_level": imbalance_level,
        "recommendations": _generate_balance_recommendations(class_distribution, imbalance_score),
    }


def coverage_from_counts(images_per_count: Counter[int]) -> dict:
    """Coverage, object totals, and the density histogram, from how many images have each object count."""
    total_images = images_per_count.total()
    total_objects = sum(count * n for count, n in images_per_count.items())
    annotated_images = total_images - images_per_count[0]

    # The upper of the two middle values for an even number of images, as every panel's median
    median = 0
    seen = 0
    for count, n in sorted(images_per_count.items()):
        seen += n
        if seen > total_images // 2:
            median = count
            break

    return {
        "total_images": total_images,
        "annotated_images": annotated_images,
        "unannotated_images": total_images - annotated_images,
        "coverage_percentage": round(annotated_images / total_images * 100, 2)
        if total_images
        else 0.0,
        "total_objects": total_objects,
        "avg_objects_per_image": round(total_objects / total_images, 2) if total_images else 0.0,
        "median_objects_per_image": median,
        "density_histogram": [
            {
                "bucket": name,
                "count": sum(n for count, n in images_per_count.items() if low <= count <= high),
                "min": low,
                "max": high,
            }
            for name, low, high in DENSITY_BUCKETS
        ],
    }


def _images_per_count(groups: list[tuple[int, int, int]]) -> tuple[Counter, Counter, Counter]:
    """How many images have each number of boxes, of polygons, and of both together."""
    boxes, polygons, objects = Counter(), Counter(), Counter()
    for box_count, polygon_count, n in groups:
        boxes[box_count] += n
        polygons[polygon_count] += n
        objects[box_count + polygon_count] += n
    return boxes, polygons, objects


async def annotation_coverage(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams
) -> dict:
    """Coverage, object totals, and the density histogram over every matching image."""
    groups = await AnalyticsRepository.annotation_count_groups(connection, project_id, filters)
    return coverage_from_counts(_images_per_count(groups)[2])


async def spatial_heatmap(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams, grid_size: int
) -> dict:
    """Annotation heatmap for the matching images.

    The grid, the centre of mass, the spread, the clustering score, and the annotation total are exact over every annotation on every matching image. `annotation_points` is a systematic sample of at most `MAX_PLOTTED_POINTS` centres, reported alongside the exact total so the overlay is never mistaken for the whole distribution.
    """
    summary = await AnalyticsRepository.annotation_spatial_summary(
        connection, project_id, filters, grid_size=grid_size
    )
    grid = summary["grid_density"]
    non_zero = [count for row in grid for count in row if count > 0]
    if len(non_zero) > 1 and summary["max_cell_count"] > 0:
        mean_count = sum(non_zero) / len(non_zero)
        variance = sum((count - mean_count) ** 2 for count in non_zero) / len(non_zero)
        coefficient = (variance**0.5) / mean_count if mean_count else 0.0
        clustering_score = min(coefficient / 2.0, 1.0)
    else:
        clustering_score = 0.0

    points = (
        await AnalyticsRepository.annotation_center_sample(
            connection,
            project_id,
            filters,
            total=summary["total_annotations"],
            limit=MAX_PLOTTED_POINTS,
        )
        if summary["total_annotations"]
        else []
    )

    return {
        **summary,
        "clustering_score": round(clustering_score, 3),
        "annotation_points": points,
        "annotation_points_sample_size": len(points),
    }


def _dynamic_count_histogram(images_per_count: Counter[int]) -> list[dict]:
    """Dynamic-bin histogram of an annotation count, from how many images have each count."""
    if not images_per_count:
        return []
    bins = _create_dynamic_bins(list(images_per_count.elements()))
    return [
        {
            "bucket": label,
            "count": sum(n for count, n in images_per_count.items() if low <= count <= high),
            "min": low,
            "max": high,
        }
        for label, low, high in bins
    ]


async def quality_panel(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams, total: int
) -> dict:
    """Every quality readout for the matching images, aggregated in SQL."""
    status_counts = await AnalyticsRepository.quality_status_counts(connection, project_id, filters)
    completed = status_counts.get("completed", 0)
    if total > 0 and completed == total:
        quality_status = "complete"
    elif completed > 0:
        quality_status = "partial"
    else:
        quality_status = "pending"

    averages, counts, issue_counts = await AnalyticsRepository.quality_summary(
        connection, project_id, filters, QUALITY_HISTOGRAMS
    )

    def histogram(metric: str) -> list[QualityBucket]:
        return [
            QualityBucket(bucket=label, count=count, min=low, max=high)
            for (label, low, high), count in zip(QUALITY_HISTOGRAMS[metric], counts[metric])
        ]

    return {
        "quality_status": quality_status,
        "status_counts": status_counts,
        "averages": averages,
        "quality_distribution": histogram("overall_quality"),
        "sharpness_histogram": histogram("sharpness"),
        "brightness_histogram": histogram("brightness"),
        "contrast_histogram": histogram("contrast"),
        "uniqueness_histogram": histogram("uniqueness"),
        "red_histogram": histogram("red_avg"),
        "green_histogram": histogram("green_avg"),
        "blue_histogram": histogram("blue_avg"),
        "issue_counts": issue_counts,
        "flagged": await AnalyticsRepository.flagged_images(
            connection, project_id, filters, limit=20
        ),
    }


# ============================================================================
# Whole answers of the endpoints that combine panels
# ============================================================================
async def dataset_stats(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams
) -> DatasetStatsResponse:
    summary = await AnalyticsRepository.dimension_summary(connection, project_id, filters)
    return DatasetStatsResponse(
        tag_distribution=await tag_distribution(connection, project_id, filters),
        dimension_histogram=await dimension_histogram(connection, project_id, filters, summary),
        aspect_ratio_histogram=await aspect_ratio_histogram(
            connection, project_id, filters, summary
        ),
        file_size_stats=await file_size_stats(connection, project_id, filters),
    )


async def image_quality(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams, total: int
) -> ImageQualityResponse:
    """`corrupted` stays zero: the quality pipeline records no such issue, so reporting anything else would be inventing a number."""
    panel = await quality_panel(connection, project_id, filters, total)
    issues = panel["issue_counts"]

    return ImageQualityResponse(
        quality_distribution=panel["quality_distribution"],
        issue_breakdown=IssueBreakdown(
            blur_detected=issues["blur"],
            low_brightness=issues["low_brightness"],
            high_brightness=issues["high_brightness"],
            low_contrast=issues["low_contrast"],
            corrupted=0,
        ),
        flagged_images=[
            FlaggedImage(
                image_id=str(flagged["shared_image_id"]),
                filename=flagged.get("filename", ""),
                quality_score=flagged.get("overall_quality") or 0.0,
                issues=flagged.get("issues") or [],
                blur_score=flagged.get("sharpness") or 0.0,
                brightness=flagged.get("brightness") or 0.0,
            )
            for flagged in panel["flagged"]
        ],
    )


async def enhanced_dataset_stats(
    connection: AsyncConnection,
    project_id: int,
    filters: ImageFilterParams,
    total: int,
    category_id: UUID | None,
) -> EnhancedDatasetStatsResponse:
    summary = await AnalyticsRepository.dimension_summary(connection, project_id, filters)
    dim_insights = await dimension_insights(connection, project_id, filters, summary)
    usage = await tag_usage(connection, project_id, filters)
    balance_data = await class_balance(connection, project_id, filters, category_id, usage)
    panel = await quality_panel(connection, project_id, filters, total)
    issues = panel["issue_counts"]
    averages = {key: value for key, value in panel["averages"].items() if value is not None}

    return EnhancedDatasetStatsResponse(
        total_images=total,
        # Original Dataset Stats
        tag_distribution=await tag_distribution(connection, project_id, filters, usage),
        dimension_histogram=await dimension_histogram(connection, project_id, filters, summary),
        aspect_ratio_histogram=await aspect_ratio_histogram(
            connection, project_id, filters, summary
        ),
        file_size_stats=await file_size_stats(connection, project_id, filters),
        # Dimension Insights
        median_width=dim_insights["median_width"],
        median_height=dim_insights["median_height"],
        median_aspect_ratio=dim_insights["median_aspect_ratio"],
        min_width=dim_insights["min_width"],
        max_width=dim_insights["max_width"],
        min_height=dim_insights["min_height"],
        max_height=dim_insights["max_height"],
        dimension_variance=dim_insights["dimension_variance"],
        recommended_resize=DimensionInsightsRecommendedResize(**dim_insights["recommended_resize"]),
        scatter_data=[
            DimensionInsightsScatterPoint(**point) for point in dim_insights["scatter_data"]
        ],
        aspect_ratio_distribution=[
            AspectRatioDistributionBucket(**bucket)
            for bucket in dim_insights["aspect_ratio_distribution"]
        ],
        # Class Balance
        class_distribution=[
            ClassDistribution(**entry) for entry in balance_data["class_distribution"]
        ],
        imbalance_score=balance_data["imbalance_score"],
        imbalance_level=balance_data["imbalance_level"],
        class_recommendations=balance_data["recommendations"],
        # Image Quality
        quality_status=panel["quality_status"],
        quality_status_counts=QualityStatusCounts(**panel["status_counts"]),
        quality_averages=QualityMetricsAverages(**averages) if averages else None,
        quality_distribution=panel["quality_distribution"],
        sharpness_histogram=panel["sharpness_histogram"],
        brightness_histogram=panel["brightness_histogram"],
        contrast_histogram=panel["contrast_histogram"],
        uniqueness_histogram=panel["uniqueness_histogram"],
        red_histogram=panel["red_histogram"],
        green_histogram=panel["green_histogram"],
        blue_histogram=panel["blue_histogram"],
        issue_breakdown=IssueBreakdownEnhanced(**issues),
        flagged_images=[
            FlaggedImageEnhanced(
                shared_image_id=str(flagged["shared_image_id"]),
                filename=flagged.get("filename", ""),
                file_path=flagged.get("file_path", ""),
                overall_quality=flagged.get("overall_quality") or 0,
                sharpness=flagged.get("sharpness"),
                brightness=flagged.get("brightness"),
                issues=flagged.get("issues") or [],
            )
            for flagged in panel["flagged"]
        ],
    )


async def annotation_analysis(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams, grid_size: int
) -> AnnotationAnalysisResponse:
    groups = await AnalyticsRepository.annotation_count_groups(connection, project_id, filters)
    boxes, polygons, objects = _images_per_count(groups)
    coverage_data = coverage_from_counts(objects)
    heatmap_data = await spatial_heatmap(connection, project_id, filters, grid_size=grid_size)

    bbox_histogram = _dynamic_count_histogram(boxes)
    polygon_histogram = _dynamic_count_histogram(polygons)

    return AnnotationAnalysisResponse(
        # Coverage
        total_images=coverage_data["total_images"],
        annotated_images=coverage_data["annotated_images"],
        unannotated_images=coverage_data["unannotated_images"],
        coverage_percentage=coverage_data["coverage_percentage"],
        density_histogram=[
            DensityBucket(**bucket) for bucket in coverage_data["density_histogram"]
        ],
        total_objects=coverage_data["total_objects"],
        avg_objects_per_image=coverage_data["avg_objects_per_image"],
        median_objects_per_image=coverage_data["median_objects_per_image"],
        # Annotation type distributions (dynamic binning)
        bbox_count_histogram=[BboxCountBucket(**bucket) for bucket in bbox_histogram],
        polygon_count_histogram=[PolygonCountBucket(**bucket) for bucket in polygon_histogram],
        # Heatmap
        grid_density=heatmap_data["grid_density"],
        grid_size=heatmap_data["grid_size"],
        max_cell_count=heatmap_data["max_cell_count"],
        center_of_mass=CenterOfMass(**heatmap_data["center_of_mass"]),
        spread=Spread(**heatmap_data["spread"]),
        clustering_score=heatmap_data["clustering_score"],
        total_annotations=heatmap_data["total_annotations"],
        annotation_points=[AnnotationPoint(**point) for point in heatmap_data["annotation_points"]],
    )
