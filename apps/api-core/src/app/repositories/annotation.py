"""Repository layer for Annotation data access."""

from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import (
    Column,
    ColumnElement,
    Select,
    and_,
    case,
    delete,
    func,
    insert,
    literal,
    select,
    union_all,
    update,
)
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.annotation import detections, image_tags, keypoints, segmentations
from app.models.image import images
from app.models.project import labels
from app.repositories.annotation_write import TABLES
from app.repositories.prediction import among
from app.repositories.project_scope import in_project
from app.repositories.shape_filters import Kind


async def rows_of_images(
    connection: AsyncConnection, kind: str, image_ids: list[UUID]
) -> dict[UUID, list[dict]]:
    """The annotations of one kind on these images, by image. Images without any are left out."""
    table = TABLES[kind]
    rows: dict[UUID, list[dict]] = {}
    stmt = select(table).where(among(table.c.image_id, image_ids))
    for row in (await connection.execute(stmt)).mappings():
        rows.setdefault(row["image_id"], []).append(dict(row))
    return rows


class ImageTagRepository:
    """Async repository for image tag operations."""

    @staticmethod
    async def get_by_id(connection: AsyncConnection, tag_id: UUID) -> dict | None:
        stmt = select(image_tags).where(image_tags.c.id == tag_id)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def create(connection: AsyncConnection, image_id: UUID, data: dict) -> dict:
        data["image_id"] = image_id
        stmt = insert(image_tags).values(**data).returning(image_tags)
        result = await connection.execute(stmt)
        return dict(result.fetchone()._mapping)

    @staticmethod
    async def create_bulk(
        connection: AsyncConnection,
        image_id: UUID,
        items: list[dict],
    ) -> list[dict]:
        created = []
        for item in items:
            item["image_id"] = image_id
            stmt = insert(image_tags).values(**item).returning(image_tags)
            result = await connection.execute(stmt)
            created.append(dict(result.fetchone()._mapping))
        return created

    @staticmethod
    async def delete(connection: AsyncConnection, tag_id: UUID) -> bool:
        stmt = delete(image_tags).where(image_tags.c.id == tag_id)
        result = await connection.execute(stmt)
        return result.rowcount > 0

    @staticmethod
    async def delete_bulk(connection: AsyncConnection, ids: list[UUID]) -> int:
        stmt = delete(image_tags).where(image_tags.c.id.in_(ids))
        result = await connection.execute(stmt)
        return result.rowcount


class DetectionRepository:
    """Async repository for detection operations."""

    @staticmethod
    async def get_by_id(connection: AsyncConnection, detection_id: UUID) -> dict | None:
        stmt = select(detections).where(detections.c.id == detection_id)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def create(connection: AsyncConnection, image_id: UUID, data: dict) -> dict:
        data["image_id"] = image_id
        stmt = insert(detections).values(**data).returning(detections)
        result = await connection.execute(stmt)
        return dict(result.fetchone()._mapping)

    @staticmethod
    async def create_bulk(
        connection: AsyncConnection,
        image_id: UUID,
        items: list[dict],
    ) -> list[dict]:
        created = []
        for item in items:
            item["image_id"] = image_id
            stmt = insert(detections).values(**item).returning(detections)
            result = await connection.execute(stmt)
            created.append(dict(result.fetchone()._mapping))
        return created

    @staticmethod
    async def update(
        connection: AsyncConnection,
        detection_id: UUID,
        data: dict,
    ) -> dict | None:
        data["updated_at"] = datetime.now(timezone.utc)
        stmt = (
            update(detections)
            .where(detections.c.id == detection_id)
            .values(**data)
            .returning(detections)
        )
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def delete(connection: AsyncConnection, detection_id: UUID) -> bool:
        stmt = delete(detections).where(detections.c.id == detection_id)
        result = await connection.execute(stmt)
        return result.rowcount > 0

    @staticmethod
    async def delete_bulk(connection: AsyncConnection, ids: list[UUID]) -> int:
        stmt = delete(detections).where(detections.c.id.in_(ids))
        result = await connection.execute(stmt)
        return result.rowcount


class SegmentationRepository:
    """Async repository for segmentation operations."""

    @staticmethod
    async def get_by_id(connection: AsyncConnection, seg_id: UUID) -> dict | None:
        stmt = select(segmentations).where(segmentations.c.id == seg_id)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def create(connection: AsyncConnection, image_id: UUID, data: dict) -> dict:
        data["image_id"] = image_id
        stmt = insert(segmentations).values(**data).returning(segmentations)
        result = await connection.execute(stmt)
        return dict(result.fetchone()._mapping)

    @staticmethod
    async def create_bulk(
        connection: AsyncConnection,
        image_id: UUID,
        items: list[dict],
    ) -> list[dict]:
        created = []
        for item in items:
            item["image_id"] = image_id
            stmt = insert(segmentations).values(**item).returning(segmentations)
            result = await connection.execute(stmt)
            created.append(dict(result.fetchone()._mapping))
        return created

    @staticmethod
    async def update(
        connection: AsyncConnection,
        seg_id: UUID,
        data: dict,
    ) -> dict | None:
        data["updated_at"] = datetime.now(timezone.utc)
        stmt = (
            update(segmentations)
            .where(segmentations.c.id == seg_id)
            .values(**data)
            .returning(segmentations)
        )
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def delete(connection: AsyncConnection, seg_id: UUID) -> bool:
        stmt = delete(segmentations).where(segmentations.c.id == seg_id)
        result = await connection.execute(stmt)
        return result.rowcount > 0

    @staticmethod
    async def delete_bulk(connection: AsyncConnection, ids: list[UUID]) -> int:
        stmt = delete(segmentations).where(segmentations.c.id.in_(ids))
        result = await connection.execute(stmt)
        return result.rowcount


class KeypointRepository:
    """Async repository for keypoint operations."""

    @staticmethod
    async def get_by_id(connection: AsyncConnection, kp_id: UUID) -> dict | None:
        stmt = select(keypoints).where(keypoints.c.id == kp_id)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def create(connection: AsyncConnection, image_id: UUID, data: dict) -> dict:
        data["image_id"] = image_id
        stmt = insert(keypoints).values(**data).returning(keypoints)
        result = await connection.execute(stmt)
        return dict(result.fetchone()._mapping)

    @staticmethod
    async def update(
        connection: AsyncConnection,
        kp_id: UUID,
        data: dict,
    ) -> dict | None:
        data["updated_at"] = datetime.now(timezone.utc)
        stmt = update(keypoints).where(keypoints.c.id == kp_id).values(**data).returning(keypoints)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def delete(connection: AsyncConnection, kp_id: UUID) -> bool:
        stmt = delete(keypoints).where(keypoints.c.id == kp_id)
        result = await connection.execute(stmt)
        return result.rowcount > 0


def _preview_coordinate(value: float) -> float:
    """A normalized coordinate with five decimals, which is off by at most 0.02 pixels on a 4K screen.

    Models and the canvas store about 17 digits; those made up most of a gallery page and do not compress. Cutting the digits off this way is twice as fast as `round`.
    """
    return int(value * 100_000 + 0.5) / 100_000


def _box_area(columns, prefix: str = ""):
    """SQL: the share of the picture a box covers, from the columns named after its corners."""
    x_min, y_min, x_max, y_max = (
        columns[f"{prefix}{corner}"] for corner in ("x_min", "y_min", "x_max", "y_max")
    )
    return (x_max - x_min) * (y_max - y_min)


#: Objects of one image that meet the filters are drawn past the usual limits up to these. A page has 100 images, and far from the server its size is what people wait for
MAX_MATCHES_DRAWN: dict[Kind, int] = {"box": 200, "polygon": 100}


def _is_match(
    kind: Kind, matching: dict[Kind, Select] | None, shared_image_ids: list[UUID]
) -> ColumnElement[bool]:
    """Whether the object of this row is one of `matching`, which is looked up for these images alone."""
    if not matching or kind not in matching:
        return literal(False)
    found = matching[kind].where(images.c.shared_image_id.in_(shared_image_ids)).subquery()
    return TABLES["detections" if kind == "box" else "segmentations"].c.id.in_(select(found.c.id))


def _is_drawn(ranked, kind: Kind, max_per_image: int, with_matches: bool) -> ColumnElement[bool]:
    """Whether a shape is among those of its image that are sent, from its place, in which matches are first."""
    if not with_matches:
        return ranked.row_num <= max_per_image
    most = max(max_per_image, MAX_MATCHES_DRAWN[kind])
    return ranked.row_num <= case((ranked.is_match, most), else_=max_per_image)


def _match_of(row, matching: dict[Kind, Select] | None) -> dict:
    """Left out when the filters ask nothing of an object. There is no id, which cannot be compressed and would make a page a quarter larger."""
    return {"is_match": row.is_match} if matching else {}


def _shown_on(
    project_id: int | None, ids: list[UUID], membership: dict | None
) -> tuple[Column, ColumnElement[bool]]:
    """Which column of the job images has the wanted ids, and the condition for the job images that count."""
    if project_id is None:
        return images.c.id, images.c.id.in_(ids)
    return images.c.shared_image_id, and_(
        images.c.shared_image_id.in_(ids), in_project(project_id, membership)
    )


class AnnotationSummaryRepository:
    """Repository for annotation summary queries (for gallery overlay).

    Note: This repository accepts shared_image_ids and joins through the images
    table to find annotations. Annotations are stored on job images (images table)
    which reference shared_images via shared_image_id. A shared image can be in several
    projects, so every query takes the project whose annotations are wanted.

    A shared image can also be in several jobs of one project. With the `membership` of a member limited to some tasks or jobs, only annotations from jobs that member may open are read.

    Without a project the ids are those of job images instead, and only what is drawn on exactly these is read: in a review that is the work under review, also when the picture is in other jobs. The caller answers for who may see them.

    With `matching`, the statements of `shape_filters.matching_objects`, every shape says whether it is one of them, and they come first and past the cap.

    With `largest_first` a cap keeps the largest shapes instead of the first ones, and every shape is listed once: one with an outline is among the polygons and takes its place in the ranking of the boxes without being listed there.
    """

    @staticmethod
    async def get_counts_for_images(
        connection: AsyncConnection,
        project_id: int | None,
        shared_image_ids: list[UUID],
        membership: dict | None = None,
    ) -> dict[UUID, dict]:
        """
        Get detection and segmentation counts for multiple shared images.
        Returns a dict mapping shared_image_id -> {detection_count, segmentation_count}

        Joins through images table to find annotations on job images that
        reference the given shared images.
        """
        if not shared_image_ids:
            return {}

        key, counts_here = _shown_on(project_id, shared_image_ids, membership)

        # One index lookup per job image and table, instead of joining either table as a whole
        def rows_of(table):
            count = select(func.count()).select_from(table).where(table.c.image_id == images.c.id)
            return func.sum(count.scalar_subquery())

        stmt = (
            select(
                key.label("shared_image_id"),
                rows_of(detections).label("detection_count"),
                rows_of(segmentations).label("segmentation_count"),
            )
            .where(counts_here)
            .group_by(key)
        )
        result = {
            shared_image_id: {"detection_count": 0, "segmentation_count": 0}
            for shared_image_id in shared_image_ids
        }
        for row in (await connection.execute(stmt)).fetchall():
            result[row.shared_image_id] = {
                "detection_count": int(row.detection_count),
                "segmentation_count": int(row.segmentation_count),
            }
        return result

    @staticmethod
    async def get_bboxes_for_images(
        connection: AsyncConnection,
        project_id: int | None,
        shared_image_ids: list[UUID],
        max_per_image: int = 100,
        membership: dict | None = None,
        largest_first: bool = False,
        matching: dict[Kind, Select] | None = None,
    ) -> dict[UUID, list[dict]]:
        """
        Get bounding boxes with label colors and names for multiple shared images.
        Returns a dict mapping shared_image_id -> list of bbox dicts.

        Each bbox dict contains: x_min, y_min, x_max, y_max, label_color, label_name
        Coordinates are already normalized (0-1).

        Joins through images table to find annotations on job images that
        reference the given shared images.

        ``max_per_image`` is applied in SQL, over the *combined* detection and segmentation array
        the caller receives, not once per source: detections rank ahead of segmentation bboxes
        (``source_rank``), so a dense image fills its allowance with detections first, exactly as
        the previous Python-side trim did. Ranking by ``(source_rank, id)`` makes the surviving
        subset stable across identical calls. Applying the cap here rather than after the fetch is
        what keeps a dense page from pulling every row across the wire only to discard most of it.
        """
        if not shared_image_ids:
            return {}

        key, counts_here = _shown_on(project_id, shared_image_ids, membership)

        # Detections with label info, confidence, and source (join with images and labels tables)
        det_stmt = (
            select(
                key.label("shared_image_id"),
                literal(0).label("source_rank"),
                detections.c.id.label("annotation_id"),
                detections.c.x_min.label("x_min"),
                detections.c.y_min.label("y_min"),
                detections.c.x_max.label("x_max"),
                detections.c.y_max.label("y_max"),
                labels.c.color.label("label_color"),
                labels.c.name.label("label_name"),
                detections.c.label_id.label("label_id"),
                detections.c.confidence.label("confidence"),
                detections.c.source.label("source"),
                _is_match("box", matching, shared_image_ids).label("is_match"),
            )
            .select_from(
                detections.join(images, detections.c.image_id == images.c.id).join(
                    labels, detections.c.label_id == labels.c.id
                )
            )
            .where(counts_here)
        )

        # Segmentations contribute their cached bbox, ranked after the detections
        seg_stmt = (
            select(
                key.label("shared_image_id"),
                literal(1).label("source_rank"),
                segmentations.c.id.label("annotation_id"),
                segmentations.c.bbox_x_min.label("x_min"),
                segmentations.c.bbox_y_min.label("y_min"),
                segmentations.c.bbox_x_max.label("x_max"),
                segmentations.c.bbox_y_max.label("y_max"),
                labels.c.color.label("label_color"),
                labels.c.name.label("label_name"),
                segmentations.c.label_id.label("label_id"),
                segmentations.c.confidence.label("confidence"),
                segmentations.c.source.label("source"),
                _is_match("polygon", matching, shared_image_ids).label("is_match"),
            )
            .select_from(
                segmentations.join(images, segmentations.c.image_id == images.c.id).join(
                    labels, segmentations.c.label_id == labels.c.id
                )
            )
            .where(counts_here)
            .where(segmentations.c.bbox_x_min.isnot(None))  # Only include if bbox is cached
        )

        candidates = union_all(det_stmt, seg_stmt).subquery("bbox_candidates")
        order = (candidates.c.source_rank, candidates.c.annotation_id)
        if largest_first:
            order = (_box_area(candidates.c).desc(), candidates.c.annotation_id)
        if matching:
            order = (candidates.c.is_match.desc(), *order)
        ranked = select(
            candidates,
            func.row_number()
            .over(
                partition_by=candidates.c.shared_image_id,
                order_by=order,
            )
            .label("row_num"),
        ).subquery("ranked_bboxes")
        stmt = (
            select(ranked)
            .where(_is_drawn(ranked.c, "box", max_per_image, bool(matching)))
            .order_by(ranked.c.shared_image_id, ranked.c.row_num)
        )
        if largest_first:
            # Asked after the ranking, because reading the outlines of all shapes takes most of the time. One that was sent as null is stored as a JSON null, which is not an SQL one.
            outline = (
                select(func.jsonb_typeof(segmentations.c.polygon))
                .where(segmentations.c.id == ranked.c.annotation_id)
                .scalar_subquery()
            )
            stmt = stmt.where(outline.is_distinct_from("array"))
        rows = (await connection.execute(stmt)).fetchall()

        # Group bboxes by shared_image_id
        result: dict[UUID, list[dict]] = {sid: [] for sid in shared_image_ids}
        for row in rows:
            result[row.shared_image_id].append(
                {
                    "x_min": _preview_coordinate(row.x_min),
                    "y_min": _preview_coordinate(row.y_min),
                    "x_max": _preview_coordinate(row.x_max),
                    "y_max": _preview_coordinate(row.y_max),
                    "label_color": row.label_color or "#10B981",
                    "label_name": row.label_name,
                    "label_id": str(row.label_id) if row.label_id else None,
                    "confidence": row.confidence,
                    "source": row.source,
                    **_match_of(row, matching),
                }
            )

        return result

    @staticmethod
    async def get_polygons_for_images(
        connection: AsyncConnection,
        project_id: int | None,
        shared_image_ids: list[UUID],
        max_per_image: int = 50,
        max_points_per_polygon: int = 100,
        membership: dict | None = None,
        largest_first: bool = False,
        matching: dict[Kind, Select] | None = None,
    ) -> dict[UUID, list[dict]]:
        """
        Get polygon data with label colors and names for multiple shared images.
        Returns a dict mapping shared_image_id -> list of polygon dicts.

        Each polygon dict contains: points, label_color, label_name
        Polygon points are normalized (0-1) coordinates.

        Joins through images table to find annotations on job images that
        reference the given shared images.

        ``max_per_image`` is applied in SQL, ordered by ``segmentations.id`` so the surviving
        subset is stable across identical calls. The ranking pass reads ids only; the JSONB
        ``polygon`` payload — the expensive column — is joined back in for the rows that survive
        the cap, so a dense image no longer ships (and decodes) polygons that are thrown away.
        """
        if not shared_image_ids:
            return {}

        key, counts_here = _shown_on(project_id, shared_image_ids, membership)
        order = (segmentations.c.id,)
        if largest_first:
            order = (_box_area(segmentations.c, "bbox_").desc().nulls_last(), segmentations.c.id)
        is_match = _is_match("polygon", matching, shared_image_ids)
        if matching:
            order = (is_match.desc(), *order)
        ranked = (
            select(
                key.label("shared_image_id"),
                segmentations.c.id.label("annotation_id"),
                is_match.label("is_match"),
                func.row_number()
                .over(
                    partition_by=key,
                    order_by=order,
                )
                .label("row_num"),
            )
            .select_from(segmentations.join(images, segmentations.c.image_id == images.c.id))
            .where(counts_here)
            .where(segmentations.c.polygon.isnot(None))
            .subquery("ranked_polygons")
        )

        # Fetch polygon payload and label info only for the rows that survived the cap
        seg_stmt = (
            select(
                ranked.c.shared_image_id,
                ranked.c.annotation_id,
                ranked.c.is_match,
                segmentations.c.polygon,
                labels.c.color.label("label_color"),
                labels.c.name.label("label_name"),
                segmentations.c.label_id,
                segmentations.c.confidence,
                segmentations.c.source,
            )
            .select_from(
                ranked.join(segmentations, segmentations.c.id == ranked.c.annotation_id).join(
                    labels, segmentations.c.label_id == labels.c.id
                )
            )
            .where(_is_drawn(ranked.c, "polygon", max_per_image, bool(matching)))
            .order_by(ranked.c.shared_image_id, ranked.c.row_num)
        )
        seg_result = await connection.execute(seg_stmt)
        seg_rows = seg_result.fetchall()

        # Group polygons by shared_image_id
        result: dict[UUID, list[dict]] = {sid: [] for sid in shared_image_ids}

        for row in seg_rows:
            polygon_points = row.polygon
            # Simplify if too many points (for performance)
            if polygon_points and len(polygon_points) > max_points_per_polygon:
                step = max(1, len(polygon_points) // max_points_per_polygon)
                polygon_points = polygon_points[::step]

            result[row.shared_image_id].append(
                {
                    "points": [
                        [_preview_coordinate(value) for value in point]
                        for point in polygon_points or []
                    ],
                    "label_color": row.label_color or "#10B981",
                    "label_name": row.label_name,
                    "label_id": str(row.label_id) if row.label_id else None,
                    "confidence": row.confidence,
                    "source": row.source,
                    **_match_of(row, matching),
                }
            )

        return result

    @staticmethod
    async def count_matches(
        connection: AsyncConnection, matching: dict[Kind, Select], shared_image_ids: list[UUID]
    ) -> dict[UUID, int]:
        """How many of these objects are on each of the shared images. One without any is left out."""
        if not matching or not shared_image_ids:
            return {}
        found = union_all(
            *(
                match.where(images.c.shared_image_id.in_(shared_image_ids))
                for match in matching.values()
            )
        ).subquery()
        stmt = select(found.c.image, func.count()).group_by(found.c.image)
        return {image: count for image, count in await connection.execute(stmt)}

    @staticmethod
    async def get_summary_for_images(
        connection: AsyncConnection,
        project_id: int | None,
        shared_image_ids: list[UUID],
        include_bboxes: bool = True,
        include_polygons: bool = True,
        max_bboxes_per_image: int = 100,
        max_polygons_per_image: int = 50,
        max_points_per_polygon: int = 100,
        membership: dict | None = None,
        largest_first: bool = False,
        matching: dict[Kind, Select] | None = None,
    ) -> dict[UUID, dict]:
        """
        Get full annotation summary for multiple shared images.
        Returns a dict mapping shared_image_id -> {detection_count, segmentation_count, bboxes, polygons}

        Joins through images table to find annotations on job images that
        reference the given shared images.
        """
        if not shared_image_ids:
            return {}

        # Get counts
        counts = await AnnotationSummaryRepository.get_counts_for_images(
            connection, project_id, shared_image_ids, membership
        )

        # Get bboxes only for images that actually carry detections or segmentations
        bboxes = {}
        if include_bboxes:
            bbox_image_ids = [
                sid
                for sid in shared_image_ids
                if (c := counts.get(sid))
                and (c["detection_count"] > 0 or c["segmentation_count"] > 0)
            ]
            if bbox_image_ids:
                bboxes = await AnnotationSummaryRepository.get_bboxes_for_images(
                    connection,
                    project_id,
                    bbox_image_ids,
                    max_bboxes_per_image,
                    membership=membership,
                    largest_first=largest_first,
                    matching=matching,
                )

        # Get polygons only for images that actually carry segmentations
        polygons = {}
        if include_polygons:
            polygon_image_ids = [
                sid
                for sid in shared_image_ids
                if (c := counts.get(sid)) and c["segmentation_count"] > 0
            ]
            if polygon_image_ids:
                polygons = await AnnotationSummaryRepository.get_polygons_for_images(
                    connection,
                    project_id,
                    polygon_image_ids,
                    max_polygons_per_image,
                    max_points_per_polygon,
                    membership=membership,
                    largest_first=largest_first,
                    matching=matching,
                )

        matches = await AnnotationSummaryRepository.count_matches(
            connection, matching or {}, shared_image_ids
        )

        # Combine into summary
        result = {}
        for shared_image_id in shared_image_ids:
            count_data = counts.get(
                shared_image_id, {"detection_count": 0, "segmentation_count": 0}
            )
            result[shared_image_id] = {
                "detection_count": count_data["detection_count"],
                "segmentation_count": count_data["segmentation_count"],
                "bboxes": bboxes.get(shared_image_id, []) if include_bboxes else None,
                "polygons": polygons.get(shared_image_id, []) if include_polygons else None,
            }
            if matching:
                result[shared_image_id]["match_count"] = matches.get(shared_image_id, 0)
        return result
