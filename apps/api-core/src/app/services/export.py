"""Export service for generating dataset exports."""

import csv
import io
import json
import logging
import re
import unicodedata
import zipfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID

from fastapi import HTTPException, status
from pydantic_core import to_json
from sqlalchemy import CompoundSelect, Select, Subquery, Table, func, select, union
from sqlalchemy.ext.asyncio import AsyncConnection

from app.config import settings
from app.helpers.images import upright_file
from app.models.annotation import detections, segmentations
from app.models.data_management import (
    tag_categories,
    tags,
)
from app.models.image import images
from app.models.project import labels, projects
from app.models.user import users
from app.repositories.activity import ProjectActivityRepository
from app.repositories.annotation_write import CREATE_KEY
from app.repositories.annotation_write import TABLES as ANNOTATION_TABLES
from app.repositories.export import ExportRepository
from app.repositories.project_image import IMAGE_ORDER_BY, ProjectImageRepository
from app.repositories.project_scope import in_project
from app.schemas.export import (
    ClassificationMappingConfig,
    ExportCreate,
    ExportMode,
    ExportPreview,
    ExportScope,
    FilterSnapshot,
    ModeOptions,
)
from app.services.task_queue import commit_and_queue

logger = logging.getLogger(__name__)


def as_filter_snapshot(filter_snapshot: FilterSnapshot | dict) -> FilterSnapshot:
    """Coerce a stored snapshot dict into the canonical contract.

    Export records keep their snapshot as JSONB, so the background task reads back a plain dict. Validating it here means the dict and the request model resolve through exactly one filter implementation.
    """
    if isinstance(filter_snapshot, FilterSnapshot):
        return filter_snapshot
    return FilterSnapshot.model_validate(filter_snapshot or {})


async def query_export_images(
    connection: AsyncConnection,
    project_id: int,
    filter_snapshot: FilterSnapshot | dict,
) -> list[dict]:
    """The images an export covers, in the gallery's own order.

    This is the only definition of export membership. It resolves through `ProjectImageRepository.build_filtered_query`, the same builder the explore endpoint and the analytics aggregates use, so a preview, an exported manifest, and the gallery page the user was looking at describe the same set. Ordered by `IMAGE_ORDER_BY` so a manifest's row order is stable between two exports of an unchanged project.
    """
    stmt = ProjectImageRepository.build_filtered_query(
        project_id, as_filter_snapshot(filter_snapshot)
    ).order_by(*IMAGE_ORDER_BY)
    result = await connection.execute(stmt)
    return [dict(row._mapping) for row in result.fetchall()]


async def count_export_images(
    connection: AsyncConnection,
    project_id: int,
    filter_snapshot: FilterSnapshot | dict,
) -> int:
    """How many images the filter snapshot matches, counted in SQL.

    Same membership rule as :func:`query_export_images`, projecting only ids so nothing but the count crosses the wire. This is what `preview_export` reports: a preview is four integers and a warning list, so it must never pay for the rows the export itself writes.
    """
    base_query = ProjectImageRepository.filtered_image_ids_subquery(
        project_id, as_filter_snapshot(filter_snapshot)
    )
    stmt = select(func.count()).select_from(base_query.subquery())
    return (await connection.execute(stmt)).scalar() or 0


#: The annotation kind that decides whether an image counts as annotated, per export mode.
#:
#: Keyed by mode rather than by a project-wide "is annotated" flag on purpose: a classification
#: export is about `image_tags`, and an image covered in detections still exports an empty class
#: for it. Whatever the general annotated predicate elsewhere comes to mean, an export's warning
#: has to be about the kind of annotation that export writes.
#:
#: Values are keys of `AnnotationWriteRepository.TABLES`, not tables: that mapping is the one
#: definition of which table each annotation kind is written to, and the one
#: `ProjectImageRepository.has_any_annotation` builds the general annotated predicate from.
#: Naming the tables again here is exactly the drift that produced the `is_annotated` bug —
#: a fifth annotation kind must reach every reader by being added in one place.
ANNOTATION_KIND_BY_EXPORT_MODE = {
    "detection": "detections",
    "segmentation": "segmentations",
    "classification": "tags",
}

#: Every mode must name a kind the write repository actually knows, or the warning would
#: quietly describe the wrong table. Checked at import so a rename fails loudly, here.
assert set(ANNOTATION_KIND_BY_EXPORT_MODE.values()) <= set(ANNOTATION_TABLES)


def annotated_shared_image_ids(
    project_id: int, export_mode: str, *, with_converted: bool = False
) -> CompoundSelect:
    """Shared images carrying at least one annotation of this export's kind, made in the project.

    Annotations hang off job images (`images.id`), so an image is annotated when any of its job rows in the project has a row in the mode's annotation table. Projected as `shared_image_id` so callers can join it to the exported set. `with_converted` also counts outlines for a box export, and boxes for an outline export, when the export turns those into its own kind.
    """
    kinds = [ANNOTATION_KIND_BY_EXPORT_MODE.get(export_mode, "tags")]
    if with_converted:
        kinds.append("segmentations" if export_mode == "detection" else "detections")
    return union(
        *(
            select(images.c.shared_image_id)
            .select_from(images.join(table, table.c.image_id == images.c.id))
            .where(images.c.shared_image_id.isnot(None))
            .where(in_project(project_id))
            for table in (ANNOTATION_TABLES[kind] for kind in kinds)
        )
    )


def counted(count: int, noun: str) -> str:
    """ "1 box", "2 boxes", "1,000 images"."""
    plural = "" if count == 1 else "es" if noun.endswith("x") else "s"
    return f"{count:,} {noun}{plural}"


def exported_job_image_ids(project_id: int, filter_snapshot: FilterSnapshot | dict) -> Select:
    """The project's `images.id` rows belonging to the exported shared images, as a subquery.

    Annotation tables key on job images, so every per-annotation aggregate has to cross this bridge. Building it from `filtered_image_ids_subquery` keeps the aggregate anchored to the canonical filtered set instead of to a list of ids fetched into Python first.
    """
    return select(images.c.id).where(
        in_project(project_id),
        images.c.shared_image_id.in_(
            ProjectImageRepository.filtered_image_ids_subquery(
                project_id, as_filter_snapshot(filter_snapshot)
            )
        ),
    )


def describe_filter_scope(filter_snapshot: FilterSnapshot | dict) -> list[str]:
    """Names of the constraints that actually narrow the set, in contract order.

    Match modes are reported only when the tag list they govern is present, since on their own they constrain nothing.
    """
    snapshot = as_filter_snapshot(filter_snapshot)
    empty = FilterSnapshot()
    active: list[str] = []
    for name in snapshot.__class__.model_fields:
        value = getattr(snapshot, name)
        if value == getattr(empty, name):
            continue
        if name == "include_match_mode" and not snapshot.tag_ids:
            continue
        if name == "exclude_match_mode" and not snapshot.excluded_tag_ids:
            continue
        if value in ([], ""):
            continue
        active.append(name)
    return active


async def resolve_export_metadata(
    connection: AsyncConnection,
    project_id: int,
    filter_snapshot: dict,
    mode_options: dict | None,
    user_id: UUID | None,
) -> dict:
    """
    Resolve all IDs in filter/config to human-readable metadata.
    This captures point-in-time state for versioning and self-documenting exports.
    """
    resolved = {
        "tags": [],
        "excluded_tags": [],
        "labels": [],
        "created_by": None,
        "project": None,
        "filter_summary": {
            "tag_count": 0,
            "excluded_tag_count": 0,
            "label_count": 0,
            "include_match_mode": filter_snapshot.get("include_match_mode", "OR"),
            "exclude_match_mode": filter_snapshot.get("exclude_match_mode", "OR"),
        },
    }

    # Names are looked up within the project only: the ids come from the request, and those of another project are none of the caller's business
    async def named_tags(ids: list) -> list[dict]:
        query = (
            select(
                tags.c.id,
                tags.c.name,
                tags.c.color,
                tags.c.category_id,
                tag_categories.c.name.label("category_name"),
                tag_categories.c.color.label("category_color"),
            )
            .select_from(tags.join(tag_categories, tags.c.category_id == tag_categories.c.id))
            .where(tags.c.id.in_(ids), tags.c.project_id == project_id)
        )
        return [
            {**row, "id": str(row["id"]), "category_id": str(row["category_id"])}
            for row in (await connection.execute(query)).mappings()
        ]

    for field, count, ids in (
        ("tags", "tag_count", filter_snapshot.get("tag_ids")),
        ("excluded_tags", "excluded_tag_count", filter_snapshot.get("excluded_tag_ids")),
    ):
        if ids:
            resolved[field] = await named_tags(ids)
            resolved["filter_summary"][count] = len(resolved[field])

    label_ids = []
    if mode_options and mode_options.get("label_filter"):
        label_ids = mode_options["label_filter"]
    if label_ids:
        label_query = select(labels.c.id, labels.c.name, labels.c.color).where(
            labels.c.id.in_(label_ids), labels.c.project_id == project_id
        )
        result = await connection.execute(label_query)
        for row in result.mappings():
            resolved["labels"].append(
                {
                    "id": str(row["id"]),
                    "name": row["name"],
                    "color": row["color"],
                }
            )
        resolved["filter_summary"]["label_count"] = len(resolved["labels"])

    if user_id:
        user_query = select(users.c.id, users.c.email, users.c.full_name).where(
            users.c.id == user_id
        )
        result = await connection.execute(user_query)
        user_row = result.mappings().first()
        if user_row:
            resolved["created_by"] = {
                "id": str(user_row["id"]),
                "email": user_row["email"],
                "full_name": user_row["full_name"],
            }

    project_query = select(projects.c.id, projects.c.name).where(projects.c.id == project_id)
    result = await connection.execute(project_query)
    project_row = result.mappings().first()
    if project_row:
        resolved["project"] = {
            "id": project_row["id"],
            "name": project_row["name"],
        }

    return resolved


class ExportService:
    """Service for handling export operations."""

    async def preview_export(
        self,
        connection: AsyncConnection,
        project_id: int,
        export_config: ExportCreate,
    ) -> ExportPreview:
        """Counts for an export that has not been created yet, aggregated in SQL.

        Every number here is a `SELECT count(...)` against `ProjectImageRepository.filtered_image_ids_subquery` — the same membership rule `query_export_images` resolves for the export itself. The preview used to fetch every matching `shared_images` row and then pass the ids back as five `IN` lists, so previewing a 100 000-image export moved 100 000 rows over the wire to produce four integers. The execution path in `app.tasks.export` still materialises rows, because it writes them.
        """
        filters = export_config.filter_snapshot
        image_count = await count_export_images(connection, project_id, filters)

        # Get annotation counts
        annotation_counts = {}
        class_counts = {}
        warnings = []
        with_converted = False

        if export_config.export_mode == ExportMode.CLASSIFICATION:
            class_counts, several = await self._count_classes(
                connection, project_id, filters, export_config.classification_config
            )
            # Every image has one class at most, so these are images as well as annotations
            annotation_counts["classification"] = sum(class_counts.values())
            if several:
                has, gets = ("has", "gets") if several == 1 else ("have", "get")
                warnings.append(
                    f"{counted(several, 'image')} {has} several classes and {gets} the first by name"
                )

        else:
            options = export_config.mode_options or ModeOptions()
            boxes = await self._count_by_label(connection, project_id, filters, detections, options)
            outlines = await self._count_by_label(
                connection, project_id, filters, segmentations, options
            )
            if export_config.export_mode == "detection":
                own, other, other_name = boxes, outlines, "outline"
                with_converted = options.include_bbox_from_segmentation
                converted_as = "detection_from_segmentation"
            else:
                own, other, other_name = outlines, boxes, "box"
                with_converted = options.convert_bbox_to_segmentation
                converted_as = "segmentation_from_detection"

            annotation_counts[export_config.export_mode.value] = own.total()
            if with_converted:
                annotation_counts[converted_as] = other.total()
                own = own + other
            elif other:
                warnings.append(f"{counted(other.total(), other_name)} left out")
            class_counts = dict(own)

        # Get split counts
        split_counts, several = await self._count_splits(connection, project_id, filters)
        if several:
            are = "is" if several == 1 else "are"
            warnings.append(
                f"{counted(several, 'image')} {are} in tasks with different splits: test goes before val, and val before train"
            )

        # Generate warnings
        if image_count == 0:
            warnings.append("No images match the current filter")
        if sum(annotation_counts.values()) == 0:
            warnings.append("No annotations found for the selected images")

        if export_config.export_mode == ExportMode.CLASSIFICATION:
            images_without_annotations = image_count - annotation_counts["classification"]
        else:
            images_without_annotations = await self._count_images_without_annotations(
                connection, project_id, filters, export_config.export_mode, with_converted
            )
        if images_without_annotations > 0:
            warnings.append(f"{counted(images_without_annotations, 'image')} without annotations")

        active_filters = describe_filter_scope(export_config.filter_snapshot)

        return ExportPreview(
            image_count=image_count,
            scope=ExportScope(
                image_count=image_count,
                active_filters=active_filters,
                is_whole_project=not active_filters,
                filters=export_config.filter_snapshot,
            ),
            annotation_counts=annotation_counts,
            class_counts=class_counts,
            split_counts=split_counts,
            warnings=warnings,
        )

    async def create_export(
        self,
        connection: AsyncConnection,
        project_id: int,
        export_config: ExportCreate,
        user_id: UUID | None = None,
    ) -> dict:
        """Create export record and queue background job."""
        # Get next version number for this project+mode
        version_number = await ExportRepository.get_next_version_number(
            connection, project_id, export_config.export_mode.value
        )

        # Generate name if not provided
        # Format: "Detection Export v3", "Classification Export v1", etc.
        name = export_config.name
        if not name:
            mode_label = export_config.export_mode.value.title()
            name = f"{mode_label} Export v{version_number}"

        # Resolve metadata (human-readable names for versioning)
        filter_snapshot_dict = export_config.filter_snapshot.model_dump(mode="json")
        mode_options_dict = (
            export_config.mode_options.model_dump(mode="json")
            if export_config.mode_options
            else None
        )
        resolved_metadata = await resolve_export_metadata(
            connection,
            project_id,
            filter_snapshot_dict,
            mode_options_dict,
            user_id,
        )

        # Create export record
        # Note: Use mode='json' to serialize UUIDs to strings for JSONB columns
        export_data = await ExportRepository.create(
            connection,
            project_id=project_id,
            export_mode=export_config.export_mode.value,
            output_format=export_config.output_format.value,
            filter_snapshot=filter_snapshot_dict,
            name=name,
            version_number=version_number,
            include_images=export_config.include_images,
            saved_filter_id=export_config.saved_filter_id,
            classification_config=(
                export_config.classification_config.model_dump(mode="json")
                if export_config.classification_config
                else None
            ),
            mode_options=mode_options_dict,
            version_mode=export_config.version_mode.value,
            version_value=export_config.version_value,
            message=export_config.message,
            resolved_metadata=resolved_metadata,
            user_id=user_id,
        )

        # Log activity for export creation. In a savepoint: a statement that fails outside one aborts the transaction, and committing that throws the export away without an error.
        try:
            async with connection.begin_nested():
                await ProjectActivityRepository.create(
                    connection,
                    project_id=project_id,
                    actor_id=user_id,
                    actor_name=None,  # Will be populated by router
                    data={
                        "entity_type": "export",
                        "entity_id": export_data["id"],
                        "entity_name": name,
                        "action": "created",
                        "new_data": {
                            "mode": export_config.export_mode.value,
                            "format": export_config.output_format.value,
                            "version": version_number,
                        },
                    },
                )
        except Exception as e:
            logger.warning(f"Failed to log export activity: {e}")

        # Imported here to avoid a circular import
        from app.tasks.export import generate_export_task

        queued = await commit_and_queue(
            connection, generate_export_task, export_id=str(export_data["id"])
        )
        if not queued:
            export_data = await ExportRepository.update_status(
                connection,
                export_data["id"],
                "failed",
                error_message="The export could not be started because the job queue is unavailable. Try again later.",
            )

        return export_data

    async def classification_options(self, connection: AsyncConnection, project_id: int) -> dict:
        """Tag categories with their tags, and labels, for the export wizard, ids as text."""

        def as_text(row: dict) -> dict:
            return {key: str(v) if isinstance(v, UUID) else v for key, v in row.items()}

        categories, tags_by_category, labels = await ExportRepository.classification_options(
            connection, project_id
        )
        return {
            "categories": [
                {
                    **as_text(category),
                    "tags": [as_text(tag) for tag in tags_by_category.get(category["id"], [])],
                }
                for category in categories
            ],
            "labels": [as_text(label) for label in labels],
        }

    async def get_export(
        self, connection: AsyncConnection, project_id: int, export_id: UUID
    ) -> dict:
        export_data = await ExportRepository.get_by_id(connection, export_id)
        if not export_data or export_data["project_id"] != project_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Export not found")
        return export_data

    async def artifact_file(
        self, connection: AsyncConnection, project_id: int, export_id: UUID
    ) -> Path:
        """The finished archive on disk."""
        export_data = await self.get_export(connection, project_id, export_id)
        if export_data["status"] != "completed":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Export is not completed (status: {export_data['status']})",
            )
        if not export_data.get("artifact_path"):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Export artifact not found"
            )
        path = settings.EXPORT_ROOT / export_data["artifact_path"]
        if not path.exists():
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Export artifact file not found on disk",
            )
        return path

    @staticmethod
    def is_ready(export_data: dict) -> bool:
        """Whether its archive can be handed out."""
        return bool(
            export_data["status"] == "completed"
            and export_data["artifact_path"]
            and (settings.EXPORT_ROOT / export_data["artifact_path"]).is_file()
        )

    @staticmethod
    def is_under_way(export_data: dict, seconds: float) -> bool:
        """Whether a worker is about to finish it. After so many seconds nobody believes it any more."""
        age = datetime.now(timezone.utc) - export_data["created_at"]
        return export_data["status"] in ("pending", "processing") and age.total_seconds() < seconds

    async def delete_export(
        self, connection: AsyncConnection, project_id: int, export_id: UUID
    ) -> None:
        """Delete an export with its archive, and the archive's folder once that is empty."""
        export_data = await self.get_export(connection, project_id, export_id)
        if export_data.get("artifact_path"):
            path = settings.EXPORT_ROOT / export_data["artifact_path"]
            path.unlink(missing_ok=True)
            try:
                path.parent.rmdir()
            except OSError:
                pass  # Other archives are still in it
        await ExportRepository.delete(connection, export_id)

    async def _count_by_label(
        self,
        connection: AsyncConnection,
        project_id: int,
        filters: FilterSnapshot,
        table: Table,
        options: ModeOptions,
    ) -> Counter[str]:
        """How many boxes or outlines the exported images have, per label name."""
        query = (
            select(labels.c.name, func.count().label("count"))
            .select_from(table.join(labels, table.c.label_id == labels.c.id))
            .where(table.c.image_id.in_(exported_job_image_ids(project_id, filters)))
            .group_by(labels.c.name)
        )
        if options.label_filter:
            query = query.where(table.c.label_id.in_(options.label_filter))
        return Counter({row.name: row.count for row in await connection.execute(query)})

    async def _count_classes(
        self,
        connection: AsyncConnection,
        project_id: int,
        filters: FilterSnapshot,
        classification_config: ClassificationMappingConfig | None,
    ) -> tuple[dict[str, int], int]:
        """How many exported images each class gets, and how many images had several to choose from."""
        found = ExportRepository.class_of_images(project_id, classification_config).subquery()
        return await self._count_images_by(connection, project_id, filters, found, "class_name")

    async def _count_splits(
        self, connection: AsyncConnection, project_id: int, filters: FilterSnapshot
    ) -> tuple[dict[str, int], int]:
        """How many exported images each split gets, and how many are in tasks with different ones."""
        found = ExportRepository.split_of_images(project_id).subquery()
        counts, several = await self._count_images_by(
            connection, project_id, filters, found, "split"
        )
        return {"train": 0, "val": 0, "test": 0, "none": 0} | counts, several

    @staticmethod
    async def _count_images_by(
        connection: AsyncConnection,
        project_id: int,
        filters: FilterSnapshot,
        found: Subquery,
        name: str,
    ) -> tuple[dict[str, int], int]:
        exported_ids = ProjectImageRepository.filtered_image_ids_subquery(
            project_id, as_filter_snapshot(filters)
        )
        query = (
            select(
                found.c[name].label("name"),
                func.count().label("count"),
                func.count().filter(found.c.candidates > 1).label("several"),
            )
            .where(found.c.shared_image_id.in_(exported_ids))
            .group_by(found.c[name])
        )
        rows = (await connection.execute(query)).all()
        return {row.name: row.count for row in rows}, sum(row.several for row in rows)

    async def _count_images_without_annotations(
        self,
        connection: AsyncConnection,
        project_id: int,
        filters: FilterSnapshot,
        export_mode: str,
        with_converted: bool,
    ) -> int:
        """How many of the exported images carry no annotation of this export's kind.

        Counted over `shared_images.id` from the canonical filtered set, not over `images` rows. Counting job images answered a different question twice over: a pool image with no `images` row was invisible to the warning even though the export writes it, and an image reached by two jobs was counted twice. The fixture makes the gap concrete — six images are exported, one is annotated, and the job-image version reported one unannotated image instead of five.

        Counts the exported images that do carry one and subtracts. Asking for the missing ones with an outer join made Postgres expect a single row there and pick a nested loop: 24 million comparisons for 4,000 annotated images.
        """
        exported = ProjectImageRepository.filtered_image_ids_subquery(
            project_id, as_filter_snapshot(filters)
        ).subquery()
        annotated = annotated_shared_image_ids(
            project_id, export_mode, with_converted=with_converted
        ).subquery()
        has_annotation = exported.c.id.in_(select(annotated.c.shared_image_id))
        stmt = select(func.count(), func.count().filter(has_annotation)).select_from(exported)
        total, with_annotation = (await connection.execute(stmt)).one()
        return total - with_annotation


# Builder functions for export generation (called by Celery task)


# What the web app stores beside the attributes that people fill in
INTERNAL_ATTRIBUTES = {CREATE_KEY, "frontendId", "isAutoGenerated"}


def _own_attributes(annotation: dict) -> dict:
    """The attributes somebody filled in, as COCO's `attributes`, or nothing when there are none."""
    own = {
        name: value
        for name, value in (annotation.get("attributes") or {}).items()
        if name not in INTERNAL_ATTRIBUTES
    }
    return {"attributes": own} if own else {}


def build_coco_json(
    images_data: list[dict],
    annotations_data: list[dict],
    labels_data: list[dict],
    export_mode: str,
    include_bbox_from_seg: bool = False,
    include_bbox_alongside_seg: bool = False,
    export_metadata: dict | None = None,
) -> dict:
    """Build COCO JSON format with embedded export configuration."""
    # Build categories
    categories = []
    label_id_to_idx = {}
    for idx, label in enumerate(labels_data, start=1):
        label_id_to_idx[str(label["id"])] = idx
        categories.append(
            {
                "id": idx,
                "name": label["name"],
                "supercategory": "",
            }
        )

    # Build images
    coco_images = []
    image_id_map = {}  # shared_image_id -> coco_id
    for idx, img in enumerate(images_data, start=1):
        image_id_map[str(img["id"])] = idx
        coco_images.append(
            {
                "id": idx,
                "file_name": img["file_path"],
                "width": img.get("width", 0),
                "height": img.get("height", 0),
            }
        )

    # One dict lookup per annotation instead of a scan over images_data
    images_by_id = {str(img["id"]): img for img in images_data}

    # Build annotations
    coco_annotations = []
    ann_idx = 1
    for ann in annotations_data:
        shared_image_id = str(ann.get("shared_image_id"))
        img_id = image_id_map.get(shared_image_id)
        if not img_id:
            continue

        cat_id = label_id_to_idx.get(str(ann["label_id"]))
        if not cat_id:
            continue

        # Get image dimensions for denormalization
        img_data = images_by_id.get(shared_image_id)
        if not img_data:
            continue

        width = img_data.get("width", 1)
        height = img_data.get("height", 1)

        if export_mode == "detection" or ann.get("type") == "detection":
            # Detection - bbox format
            x_min = ann["x_min"] * width
            y_min = ann["y_min"] * height
            x_max = ann["x_max"] * width
            y_max = ann["y_max"] * height
            bbox = [x_min, y_min, x_max - x_min, y_max - y_min]
            area = (x_max - x_min) * (y_max - y_min)

            coco_annotations.append(
                {
                    "id": ann_idx,
                    "image_id": img_id,
                    "category_id": cat_id,
                    "bbox": bbox,
                    "area": area,
                    "iscrowd": 0,
                    **_own_attributes(ann),
                }
            )
            ann_idx += 1

        elif export_mode == "segmentation" or ann.get("type") == "segmentation":
            # Segmentation - polygon format
            polygon = ann.get("polygon", [])
            if polygon:
                # Convert normalized polygon to pixel coordinates
                xs = [point[0] * width for point in polygon]
                ys = [point[1] * height for point in polygon]
                segmentation = [value for point in zip(xs, ys) for value in point]

                # Calculate bbox from polygon
                x_min, x_max = min(xs), max(xs)
                y_min, y_max = min(ys), max(ys)
                bbox = [x_min, y_min, x_max - x_min, y_max - y_min]

                # Calculate area using shoelace formula
                area = (
                    abs(
                        sum(
                            [
                                point[0] * following[1] - following[0] * point[1]
                                for point, following in zip(polygon, polygon[1:] + polygon[:1])
                            ]
                        )
                        / 2
                    )
                    * width
                    * height
                )

                coco_ann = {
                    "id": ann_idx,
                    "image_id": img_id,
                    "category_id": cat_id,
                    "segmentation": [segmentation],
                    "area": area,
                    "iscrowd": 0,
                    **_own_attributes(ann),
                }

                if include_bbox_alongside_seg:
                    coco_ann["bbox"] = bbox

                coco_annotations.append(coco_ann)
                ann_idx += 1

    # Build info section with export configuration
    info = {
        "description": "Exported from Annotate ANU",
        "version": "1.0",
        "year": datetime.now().year,
        "date_created": datetime.now(timezone.utc).isoformat(),
    }

    # Add contributor if available
    if export_metadata and export_metadata.get("created_by"):
        user = export_metadata["created_by"]
        info["contributor"] = f"{user.get('full_name', '')} <{user.get('email', '')}>"

    # Add export_config with all metadata for self-documenting exports
    if export_metadata:
        info["export_config"] = {
            "export_id": export_metadata.get("export_id"),
            "version_number": export_metadata.get("version_number"),
            "export_mode": export_metadata.get("export_mode"),
            "output_format": export_metadata.get("output_format"),
            "include_images": export_metadata.get("include_images"),
            "project": export_metadata.get("project"),
            "filter": {
                "tags": export_metadata.get("tags", []),
                "excluded_tags": export_metadata.get("excluded_tags", []),
                "include_match_mode": export_metadata.get("filter_summary", {}).get(
                    "include_match_mode", "OR"
                ),
                "exclude_match_mode": export_metadata.get("filter_summary", {}).get(
                    "exclude_match_mode", "OR"
                ),
            },
            "labels": export_metadata.get("labels", []),
            "splits": export_metadata.get("splits"),
            "statistics": export_metadata.get("statistics"),
        }

    return {
        "info": info,
        "licenses": [],
        "images": coco_images,
        "annotations": coco_annotations,
        "categories": categories,
    }


def build_classification_manifest(
    images_data: list[dict],
    class_assignments: dict[str, str],  # image_id -> class_name
    split_assignments: dict[str, str],  # image_id -> split
    image_names: dict[str, str] | None = None,  # file_path -> name below images/
) -> str:
    """Build classification manifest as CSV. With `image_names`, `archive_path` says where the archive has each image, and is empty for one that is not in it."""
    output = io.StringIO()
    writer = csv.writer(output)
    has_places = image_names is not None
    writer.writerow(["file_path", "class_name", "split"] + ["archive_path"] * has_places)

    for img in images_data:
        img_id = str(img["id"])
        class_name = class_assignments.get(img_id, "")
        split = split_assignments.get(img_id, "none")
        row = [img["file_path"], class_name, split]
        if has_places:
            name = image_names.get(img["file_path"])
            row.append(f"images/{name}" if name else "")
        writer.writerow(row)

    return output.getvalue()


def build_yolo_from_coco(coco: dict, task: str, split_assignments: dict | None = None) -> dict:
    """Convert an already-built COCO payload into YOLO label files.

    Parameters
    ----------
    coco : dict
        COCO structure with images, annotations and categories
    task : str
        'detect' for boxes, 'segment' for polygons
    split_assignments : dict | None
        file path -> train/val/test; anything unassigned goes to train

    Returns
    -------
    dict
        label_files keyed by "<split>/<stem>.txt", image_names giving each file path its matching "<split>/<stem>.<ext>", plus class names and counts
    """
    categories = sorted(coco.get("categories", []), key=lambda c: c["id"])
    class_index = {c["id"]: i for i, c in enumerate(categories)}
    names = [c["name"] for c in categories]

    images_by_id = {img["id"]: img for img in coco.get("images", [])}
    lines_by_image: dict[int, list[str]] = {img_id: [] for img_id in images_by_id}

    for ann in coco.get("annotations", []):
        img = images_by_id.get(ann["image_id"])
        if not img:
            continue
        width = img.get("width") or 0
        height = img.get("height") or 0
        if width <= 0 or height <= 0:
            continue

        cls = class_index.get(ann.get("category_id"))
        if cls is None:
            continue

        if task == "segment" and ann.get("segmentation"):
            polygon = ann["segmentation"][0] if ann["segmentation"] else []
            if len(polygon) < 6:
                continue
            coords = [
                0.0 if value < 0.0 else 1.0 if value > 1.0 else value
                for x, y in zip(polygon[::2], polygon[1::2])
                for value in (x / width, y / height)
            ]
            # One format call for the whole outline is three times faster than one per number
            lines_by_image[img["id"]].append(f"{cls}" + " %.6f" * len(coords) % tuple(coords))
        elif bbox := ann.get("bbox") or _box_around(ann):
            x, y, w, h = bbox
            if w <= 0 or h <= 0:
                continue
            xc = min(max((x + w / 2) / width, 0.0), 1.0)
            yc = min(max((y + h / 2) / height, 0.0), 1.0)
            nw = min(max(w / width, 0.0), 1.0)
            nh = min(max(h / height, 0.0), 1.0)
            lines_by_image[img["id"]].append(f"{cls} {xc:.6f} {yc:.6f} {nw:.6f} {nh:.6f}")

    counts = {"train": 0, "val": 0, "test": 0}
    split_of: dict[int, str] = {}
    for img_id, img in images_by_id.items():
        split = (split_assignments or {}).get(img["file_name"])
        split_of[img_id] = split if split in counts else "train"
        counts[split_of[img_id]] += 1

    stems = _unique_stems({img["file_name"]: split_of[key] for key, img in images_by_id.items()})
    label_files: dict[str, str] = {}
    image_names: dict[str, str] = {}
    for img_id, img in images_by_id.items():
        name = f"{split_of[img_id]}/{stems[img['file_name']]}"
        label_files[f"{name}.txt"] = "\n".join(lines_by_image[img_id])
        image_names[img["file_name"]] = name + Path(img["file_name"]).suffix

    return {
        "label_files": label_files,
        "image_names": image_names,
        "names": names,
        "counts": counts,
        "task": task,
    }


def _box_around(ann: dict) -> list[float] | None:
    """The box of a COCO outline, which has one of its own only when somebody asked for it."""
    points = [value for polygon in ann.get("segmentation") or [] for value in polygon]
    if not points:
        return None
    xs, ys = points[::2], points[1::2]
    return [min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys)]


def _on_disk(name: str) -> str:
    """What a name comes down to on a disk that ignores case and how accents are encoded, as on Windows and macOS."""
    return unicodedata.normalize("NFC", unicodedata.normalize("NFC", name).casefold())


def _unique_stems(folder_by_path: dict[str, str]) -> dict[str, str]:
    """A file name without extension for every image, unique within the folder it goes to.

    YOLO puts all images of a split in one folder and pairs each with the label file of the same stem, so two images named `0001` from different folders would share one label file and overwrite each other. An image whose name is taken more than once gets its folders in front of it; every other image keeps its own name.
    """
    wanted = Counter((folder, _on_disk(Path(path).stem)) for path, folder in folder_by_path.items())
    taken = {key for key, count in wanted.items() if count == 1}
    stems = {}
    for path, folder in folder_by_path.items():
        stem = Path(path).stem
        if wanted[folder, _on_disk(stem)] > 1:
            full = Path(path).with_suffix("").as_posix().strip("/").replace("/", "_")
            stem, number = full, 2
            while (folder, _on_disk(stem)) in taken or wanted[folder, _on_disk(stem)] > 1:
                stem, number = f"{full}_{number}", number + 1
            taken.add((folder, _on_disk(stem)))
        stems[path] = stem
    return stems


#: Names of devices, which Windows takes for no file or folder, with an ending neither
WINDOWS_DEVICE = re.compile(r"(con|prn|aux|nul|com\d|lpt\d)(\..*)?", re.IGNORECASE)

#: Disks allow 255. The rest is for a number behind the name
FOLDER_NAME_BYTES = 200


def _class_folders(classes: set[str]) -> dict[str, str]:
    """A folder name for every class: what people call a class may hold a slash, lead out of the archive, be too long or be no file name at all. No two classes share one, not even where Cat and cat are the same folder."""
    folders: dict[str, str] = {}
    taken: set[str] = set()
    for name in sorted(classes):
        wanted = re.sub(r'[\x00-\x1f<>:"/\\|?*]', "_", name).strip(" .")
        wanted = wanted.encode()[:FOLDER_NAME_BYTES].decode(errors="ignore").strip(" .") or "_"
        if WINDOWS_DEVICE.fullmatch(wanted):
            wanted = f"_{wanted}"
        folder, number = wanted, 2
        while _on_disk(folder) in taken:
            folder, number = f"{wanted}_{number}", number + 1
        taken.add(_on_disk(folder))
        folders[name] = folder
    return folders


def names_in_class_folders(
    class_assignments: dict[str, str], split_assignments: dict[str, str | None]
) -> dict[str, str]:
    """File path -> "<split>/<class>/<name>", the layout that training tools read classes from. As for YOLO, anything without a split goes to train."""
    folders = _class_folders(set(class_assignments.values()))
    folder_of = {}
    for path, name in class_assignments.items():
        split = split_assignments.get(path)
        folder_of[path] = f"{split if split in ('val', 'test') else 'train'}/{folders[name]}"
    stems = _unique_stems(folder_of)
    return {
        path: f"{folder}/{stems[path]}{Path(path).suffix}" for path, folder in folder_of.items()
    }


def build_yolo_data_yaml(names: list[str], counts: dict) -> str:
    """data.yaml pointing at whichever splits actually got images."""
    lines = ["path: .", "train: images/train"]
    lines.append(f"val: images/{'val' if counts.get('val') else 'train'}")
    if counts.get("test"):
        lines.append("test: images/test")
    lines.append("")
    lines.append("names:")
    for i, name in enumerate(names):
        lines.append(f"  {i}: {name}")
    lines.append("")
    return "\n".join(lines)


def _add_image_file(archive: zipfile.ZipFile, source: Path, name: str) -> None:
    """Copy an image into the archive as it is.

    JPEG, PNG and WebP are compressed already: deflating them again took nearly all of an export's time to make it about a tenth smaller. Only a photo stored on its side is written anew, upright: the annotations refer to what the annotator saw, and many training tools ignore the note how to turn it.
    """
    entry = zipfile.ZipInfo.from_file(source, name)
    entry.compress_type = zipfile.ZIP_STORED
    archive.writestr(entry, upright_file(source))


def create_export_zip(
    export_dir: Path,
    export_id: str,
    content: dict | str,
    output_format: str,
    include_images: bool = False,
    images_data: list[dict] | None = None,
    split_assignments: dict | None = None,
    image_names: dict[str, str] | None = None,
) -> tuple[Path, int]:
    """Create export ZIP file and return path and size.

    `split_assignments` and `image_names` are by file path. The second one is for an `image_folder` export and comes from `names_in_class_folders`; images it does not name stay out of the archive.
    """
    # Ensure export directory exists
    export_dir.mkdir(parents=True, exist_ok=True)

    zip_path = export_dir / f"export_{export_id}.zip"
    image_names = image_names or {}

    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=4) as zf:
        if output_format == "coco_json":
            # Write COCO JSON
            zf.writestr("annotations.json", to_json(content, indent=2))
        elif output_format in ("manifest_csv", "image_folder"):
            zf.writestr("manifest.csv", content)
            if output_format == "image_folder":
                # Every split gets every class, also without images: tools number the classes by the folders they find in a split
                parts = [name.split("/") for name in image_names.values()]
                for split in sorted({part[0] for part in parts}):
                    for folder in sorted({part[1] for part in parts}):
                        zf.mkdir(f"images/{split}/{folder}")
                images_data = [img for img in images_data or [] if img["file_path"] in image_names]
        elif output_format in ("yolo_detect", "yolo_seg"):
            task = "segment" if output_format == "yolo_seg" else "detect"
            yolo = build_yolo_from_coco(content, task, split_assignments)
            image_names = yolo["image_names"]
            for rel, body in yolo["label_files"].items():
                zf.writestr(f"labels/{rel}", body)
            zf.writestr("data.yaml", build_yolo_data_yaml(yolo["names"], yolo["counts"]))
            zf.writestr("classes.txt", "\n".join(yolo["names"]))

        # Write metadata
        metadata = {
            "export_id": export_id,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "format": output_format,
        }
        zf.writestr("metadata.json", json.dumps(metadata, indent=2))

        # Include images if requested
        if include_images and images_data:
            for img in images_data:
                src_path = settings.SHARE_ROOT / img["file_path"]
                if not src_path.exists():
                    continue
                name = image_names.get(img["file_path"], img["file_path"])
                _add_image_file(zf, src_path, f"images/{name}")

    size = zip_path.stat().st_size
    return zip_path, size
