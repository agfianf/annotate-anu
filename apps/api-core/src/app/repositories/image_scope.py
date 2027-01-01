"""Aggregates over an image scope expressed as a subquery instead of a materialised id list.

`ProjectImageRepository.filtered_image_ids_subquery` already describes "the images matching these filters" as a statement. Everything here consumes that statement directly, so a sidebar panel over 150 000 matching images costs one `IN (SELECT ...)` instead of 150 000 bound parameters per statement — the whole point of not fetching the ids into Python first.

These replace `ProjectImageRepository.get_numeric_stats` and `get_size_distribution`, which took a materialised id list and have been removed. The old `get_numeric_stats` guarded its list with `if filtered_image_ids:`, which conflated "no filter" with "the filter matched nothing" and which no SQLAlchemy 2.0 construct could pass anyway — `bool()` on a `Select`, a `Subquery` or a `ScalarSelect` raises `TypeError`. This module is the single home for these aggregates.

One convention throughout, the same one `AnalyticsRepository` states: `None` means "no filter applied" and widens an aggregate to the whole project pool, while a scope that matches no rows means "the filter matched nothing" and narrows it to zero. The two must never collapse into each other, or a filter with no matches silently reports the unfiltered distribution.
"""

from typing import Sequence
from uuid import UUID

from sqlalchemy import (
    Column,
    MetaData,
    Select,
    Table,
    Uuid,
    case,
    func,
    insert,
    literal,
    select,
    text,
    tuple_,
    union,
)
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.annotation import detections, segmentations
from app.models.data_management import project_images, shared_image_tags, shared_images
from app.models.image import images
from app.models.project import labels
from app.repositories.project_image import ProjectImageRepository, with_open_suggestions
from app.repositories.project_scope import in_job_or_tasks
from app.schemas.image_filters import ImageFilterParams

#: The table `keep_scope` fills. It has metadata of its own, so that migrations do not see it.
_KEPT_SCOPE = Table("kept_image_scope", MetaData(), Column("id", Uuid))

#: Shape every numeric aggregate returns when nothing is in range.
EMPTY_NUMERIC_STATS: dict = {"min_value": 0, "max_value": 0, "mean": 0, "histogram": []}

#: Shape `size_distribution` returns when nothing is in range.
EMPTY_SIZE_DISTRIBUTION: dict = {"small": 0, "medium": 0, "large": 0}


def scope_ids(ids_query: Select) -> Select:
    """An ``IN``-able projection of a scope, isolated from the enclosing query's FROM list.

    Wrapping the scope in ``.subquery()`` before selecting from it is what stops SQLAlchemy auto-correlating it against an outer query that mentions the same tables (`shared_images`, `project_images`). A correlated scope silently degenerates into a per-row identity test, which reads as "the filter did nothing" rather than as an error. `AnalyticsRepository` uses the same two-step spelling for the same reason.
    """
    return select(ids_query.subquery().c.id)


class ImageScopeRepository:
    """Counts and distributions over an image scope, computed in SQL."""

    @staticmethod
    def filtered_scope(
        project_id: int,
        filters: ImageFilterParams,
        excluded_image_ids: list | None = None,
    ) -> Select:
        """The images matching ``filters`` minus ``excluded_image_ids``, as a statement.

        The statement form of what `ProjectImageRepository.resolve_filtered_image_ids` returns as a list. A bulk action takes this rather than the list so the size of the match set stops deciding how much data crosses into Python.
        """
        ids_query = ProjectImageRepository.filtered_image_ids_subquery(project_id, filters)
        if excluded_image_ids:
            ids_query = ids_query.where(shared_images.c.id.notin_(excluded_image_ids))
        return ids_query

    @staticmethod
    async def keep_scope(connection: AsyncConnection, ids_query: Select) -> Select:
        """Looks the scope up once and returns a statement that reads the result, for a request with several aggregates over one scope.

        Handed the scope itself, each aggregate runs the filter again and Postgres guesses its size wrong each time. The ids go into a temporary table, which only this connection sees and which goes away with the transaction. Its statistics tell Postgres the real size.
        """
        await connection.execute(text("DROP TABLE IF EXISTS pg_temp.kept_image_scope"))
        await connection.execute(
            text("CREATE TEMPORARY TABLE kept_image_scope (id uuid) ON COMMIT DROP")
        )
        await connection.execute(insert(_KEPT_SCOPE).from_select(["id"], ids_query))
        await connection.execute(text("ANALYZE kept_image_scope"))
        return select(_KEPT_SCOPE.c.id)

    @staticmethod
    async def tag_counts(
        connection: AsyncConnection, project_id: int, ids_query: Select | None = None
    ) -> dict[UUID, int]:
        """How many images of the scope carry each tag. A tag no image carries is left out.

        A tag can be on an image only once per project (`ix_shared_image_tags_unique`), so counting rows counts images.
        """
        in_scope = (
            select(project_images.c.shared_image_id).where(
                project_images.c.project_id == project_id
            )
            if ids_query is None
            else scope_ids(ids_query)
        )
        stmt = (
            select(shared_image_tags.c.tag_id, func.count())
            .where(shared_image_tags.c.project_id == project_id)
            .where(shared_image_tags.c.shared_image_id.in_(in_scope))
            .group_by(shared_image_tags.c.tag_id)
        )
        return {tag_id: count for tag_id, count in (await connection.execute(stmt)).all()}

    @staticmethod
    async def count_scope(connection: AsyncConnection, ids_query: Select) -> int:
        """How many images the scope matches. One statement, no ids in Python."""
        stmt = select(func.count()).select_from(ids_query.subquery())
        return (await connection.execute(stmt)).scalar() or 0

    @staticmethod
    async def label_counts(
        connection: AsyncConnection,
        project_id: int,
        filters: ImageFilterParams,
        ids_query: Select | None = None,
    ) -> list[dict]:
        """Every label of the project with how many images of the scope have a box or an outline of it, by name.

        ``ids_query`` is ``None`` for "no filter". ``filters`` still names the job or the tasks whose shapes count, as for the ``labels`` filter itself, so that choosing a label shows as many images as its count says.
        """
        parts = []
        for shapes in (detections, segmentations):
            part = (
                select(shapes.c.label_id, images.c.shared_image_id)
                .select_from(
                    shapes.join(images, shapes.c.image_id == images.c.id).join(
                        labels, shapes.c.label_id == labels.c.id
                    )
                )
                .where(labels.c.project_id == project_id)
            )
            in_scope = (
                select(project_images.c.shared_image_id).where(
                    project_images.c.project_id == project_id
                )
                if ids_query is None
                else scope_ids(ids_query)
            )
            parts.append(
                in_job_or_tasks(
                    part.where(images.c.shared_image_id.in_(in_scope)), project_id, filters
                )
            )
        # UNION drops the repeats: an image with ten cars counts once
        pairs = union(*parts).subquery()
        stmt = (
            select(
                labels.c.id,
                labels.c.name,
                labels.c.color,
                func.count(pairs.c.shared_image_id).label("count"),
            )
            .select_from(labels.outerjoin(pairs, pairs.c.label_id == labels.c.id))
            .where(labels.c.project_id == project_id)
            .group_by(labels.c.id)
            .order_by(labels.c.name)
        )
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def suggestion_count(
        connection: AsyncConnection,
        project_id: int,
        filters: ImageFilterParams,
        ids_query: Select | None = None,
    ) -> int:
        """How many images of the scope have an open suggestion. ``filters`` and ``ids_query`` as in `label_counts`."""
        in_scope = (
            select(project_images.c.shared_image_id).where(
                project_images.c.project_id == project_id
            )
            if ids_query is None
            else scope_ids(ids_query)
        )
        found = with_open_suggestions(project_id, filters).where(
            images.c.shared_image_id.in_(in_scope)
        )
        return await ImageScopeRepository.count_scope(connection, found.distinct())

    @staticmethod
    async def review_counts(
        connection: AsyncConnection, project_id: int, ids_query: Select | None = None
    ) -> dict[str, int]:
        """How many images of the scope have each verdict, and how many have none yet."""
        stmt = (
            select(func.coalesce(project_images.c.review_state, "unreviewed"), func.count())
            .where(project_images.c.project_id == project_id)
            .group_by(project_images.c.review_state)
        )
        if ids_query is not None:
            stmt = stmt.where(project_images.c.shared_image_id.in_(scope_ids(ids_query)))
        return {state: count for state, count in (await connection.execute(stmt)).all()}

    @staticmethod
    async def any_suggestion(connection: AsyncConnection, project_id: int) -> bool:
        """Whether the project has an open suggestion at all."""
        found = with_open_suggestions(project_id, ImageFilterParams()).limit(1)
        return (await connection.execute(found)).first() is not None

    @staticmethod
    async def size_distribution(
        connection: AsyncConnection,
        project_id: int,
        ids_query: Select | None = None,
    ) -> dict:
        """Megapixel buckets — small (<0.5MP), medium (0.5-2MP), large (>2MP) — over the scope.

        ``ids_query`` is ``None`` for "no filter", in which case the buckets cover the whole pool.
        """
        megapixels = shared_images.c.width * shared_images.c.height

        stmt = (
            select(
                func.sum(case((megapixels < 500000, 1), else_=0)).label("small"),
                func.sum(
                    case((megapixels >= 500000, 1), else_=0)
                    * case((megapixels < 2000000, 1), else_=0)
                ).label("medium"),
                func.sum(case((megapixels >= 2000000, 1), else_=0)).label("large"),
            )
            .select_from(shared_images)
            .join(project_images, shared_images.c.id == project_images.c.shared_image_id)
            .where(project_images.c.project_id == project_id)
            .where(shared_images.c.width.isnot(None))
            .where(shared_images.c.height.isnot(None))
        )
        if ids_query is not None:
            stmt = stmt.where(project_images.c.shared_image_id.in_(scope_ids(ids_query)))

        row = (await connection.execute(stmt)).fetchone()
        if not row:
            return dict(EMPTY_SIZE_DISTRIBUTION)
        return {
            "small": int(row.small or 0),
            "medium": int(row.medium or 0),
            "large": int(row.large or 0),
        }

    @staticmethod
    async def numeric_column_stats(
        connection: AsyncConnection,
        project_id: int,
        columns: Sequence[Column],
        ids_query: Select | None = None,
        num_buckets: int = 20,
    ) -> list[dict]:
        """Min, max, mean, and an equal-width histogram of each of several `shared_images` columns over the scope.

        Two statements however many columns there are: one for the bounds, which decide the buckets, and one for the buckets. ``ids_query`` is ``None`` for "no filter".
        """
        scope = (
            select(*(column.label(f"value_{index}") for index, column in enumerate(columns)))
            .select_from(project_images)
            .join(shared_images, project_images.c.shared_image_id == shared_images.c.id)
            .where(project_images.c.project_id == project_id)
        )
        if ids_query is not None:
            scope = scope.where(project_images.c.shared_image_id.in_(scope_ids(ids_query)))
        scope = scope.subquery()

        aggregates = []
        for index, value in enumerate(scope.c):
            aggregates += [
                func.min(value).label(f"min_{index}"),
                func.max(value).label(f"max_{index}"),
                func.avg(value).label(f"mean_{index}"),
                func.count(value).label(f"total_{index}"),
            ]
        bounds = (await connection.execute(select(*aggregates))).mappings().one()

        stats: list[dict] = []
        buckets = {}
        for index, value in enumerate(scope.c):
            total = bounds[f"total_{index}"]
            if total == 0:
                stats.append(dict(EMPTY_NUMERIC_STATS))
                continue
            low, high = float(bounds[f"min_{index}"]), float(bounds[f"max_{index}"])
            stats.append(
                {
                    "min_value": low,
                    "max_value": high,
                    "mean": float(bounds[f"mean_{index}"]),
                    "histogram": [{"bucket_start": low, "bucket_end": high, "count": total}],
                }
            )
            if low < high:
                width = (high - low) / num_buckets
                bucket = func.least(
                    num_buckets - 1, func.floor((value - literal(low)) / literal(width))
                )
                # LEAST skips a NULL, so without the CASE a missing value would land in the last bucket
                buckets[index] = case((value.isnot(None), bucket)).label(f"bucket_{index}")
        if not buckets:
            return stats

        # GROUPING SETS counts the buckets of every column in one pass over the images
        placed = select(*buckets.values()).select_from(scope).subquery()
        counted = select(
            *placed.c,
            *(func.grouping(bucket).label(f"other_{bucket.name}") for bucket in placed.c),
            func.count().label("images"),
        ).group_by(func.grouping_sets(*(tuple_(bucket) for bucket in placed.c)))
        counts: dict[int, dict[int, int]] = {index: {} for index in buckets}
        for row in (await connection.execute(counted)).mappings():
            for index in buckets:
                bucket = row[f"bucket_{index}"]
                # A row counts one column; for the others `grouping` is 1. An image without a value has no bucket.
                if row[f"other_bucket_{index}"] == 0 and bucket is not None:
                    counts[index][int(bucket)] = row["images"]

        for index, count in counts.items():
            low, high = stats[index]["min_value"], stats[index]["max_value"]
            width = (high - low) / num_buckets
            # Keep empty intervals on the axis. The last bucket includes the maximum.
            stats[index]["histogram"] = [
                {
                    "bucket_start": low + bucket * width,
                    "bucket_end": high if bucket == num_buckets - 1 else low + (bucket + 1) * width,
                    "count": count.get(bucket, 0),
                }
                for bucket in range(num_buckets)
            ]
        return stats

    @staticmethod
    async def computed_field_stats(
        connection: AsyncConnection,
        project_id: int,
        ids_query: Select | None = None,
        num_buckets: int = 20,
    ) -> tuple[dict, dict, dict, dict]:
        """Size distribution plus width, height and file-size histograms in two SQL passes instead of three."""
        columns = (shared_images.c.width, shared_images.c.height, shared_images.c.file_size_bytes)
        scope = (
            select(*(column.label(f"value_{index}") for index, column in enumerate(columns)))
            .select_from(project_images)
            .join(shared_images, project_images.c.shared_image_id == shared_images.c.id)
            .where(project_images.c.project_id == project_id)
        )
        if ids_query is not None:
            scope = scope.where(project_images.c.shared_image_id.in_(scope_ids(ids_query)))
        scope = scope.subquery()

        megapixels = scope.c.value_0 * scope.c.value_1
        aggregates = [
            func.sum(case((megapixels < 500000, 1), else_=0)).label("size_small"),
            func.sum(
                case((megapixels >= 500000, 1), else_=0) * case((megapixels < 2000000, 1), else_=0)
            ).label("size_medium"),
            func.sum(case((megapixels >= 2000000, 1), else_=0)).label("size_large"),
        ]
        for index, value in enumerate(scope.c):
            aggregates += [
                func.min(value).label(f"min_{index}"),
                func.max(value).label(f"max_{index}"),
                func.avg(value).label(f"mean_{index}"),
                func.count(value).label(f"total_{index}"),
            ]
        bounds = (await connection.execute(select(*aggregates))).mappings().one()
        size_dist = {
            "small": int(bounds["size_small"] or 0),
            "medium": int(bounds["size_medium"] or 0),
            "large": int(bounds["size_large"] or 0),
        }

        stats: list[dict] = []
        buckets = {}
        for index, value in enumerate(scope.c):
            total = bounds[f"total_{index}"]
            if total == 0:
                stats.append(dict(EMPTY_NUMERIC_STATS))
                continue
            low, high = float(bounds[f"min_{index}"]), float(bounds[f"max_{index}"])
            stats.append(
                {
                    "min_value": low,
                    "max_value": high,
                    "mean": float(bounds[f"mean_{index}"]),
                    "histogram": [{"bucket_start": low, "bucket_end": high, "count": total}],
                }
            )
            if low < high:
                width = (high - low) / num_buckets
                bucket = func.least(
                    num_buckets - 1, func.floor((value - literal(low)) / literal(width))
                )
                buckets[index] = case((value.isnot(None), bucket)).label(f"bucket_{index}")

        if buckets:
            placed = select(*buckets.values()).select_from(scope).subquery()
            counted = select(
                *placed.c,
                *(func.grouping(bucket).label(f"other_{bucket.name}") for bucket in placed.c),
                func.count().label("images"),
            ).group_by(func.grouping_sets(*(tuple_(bucket) for bucket in placed.c)))
            counts: dict[int, dict[int, int]] = {index: {} for index in buckets}
            for row in (await connection.execute(counted)).mappings():
                for index in buckets:
                    bucket = row[f"bucket_{index}"]
                    if row[f"other_bucket_{index}"] == 0 and bucket is not None:
                        counts[index][int(bucket)] = row["images"]

            for index, count in counts.items():
                low, high = stats[index]["min_value"], stats[index]["max_value"]
                width = (high - low) / num_buckets
                stats[index]["histogram"] = [
                    {
                        "bucket_start": low + bucket * width,
                        "bucket_end": (
                            high if bucket == num_buckets - 1 else low + (bucket + 1) * width
                        ),
                        "count": count.get(bucket, 0),
                    }
                    for bucket in range(num_buckets)
                ]

        return size_dist, stats[0], stats[1], stats[2]
