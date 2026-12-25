"""Celery task for generating exports."""

import asyncio
import logging
from collections import Counter
from uuid import UUID

from sqlalchemy import ARRAY, Uuid, bindparam, func, select
from sqlalchemy.ext.asyncio import AsyncConnection

from app.config import settings
from app.helpers.database import get_async_engine
from app.helpers.errors import RefusalError, public_message
from app.models.annotation import detections, segmentations
from app.models.image import images
from app.repositories.activity import ProjectActivityRepository
from app.repositories.export import ExportRepository
from app.repositories.project import LabelRepository
from app.repositories.project_scope import in_project
from app.schemas.export import ClassificationMappingConfig
from app.services.dataset_version_files import make_download
from app.services.export import (
    build_classification_manifest,
    build_coco_json,
    create_export_zip,
    names_in_class_folders,
    query_export_images,
)
from app.tasks.main import celery_app

logger = logging.getLogger(__name__)


@celery_app.task(bind=True, max_retries=3, default_retry_delay=60)
def generate_export_task(self, export_id: str) -> dict:
    """Background task to generate export artifact.

    Args:
        export_id: UUID string of the export record

    Returns:
        dict with status and artifact path
    """
    logger.info(f"Starting export generation for {export_id}")

    # Run the async export generation in an event loop
    try:
        result = asyncio.run(_generate_export_async(export_id))
        return result
    except Exception as e:
        logger.exception(f"Export generation failed for {export_id}: {e}")
        # Update status to failed
        message = public_message(e, f"generating export {export_id}")
        asyncio.run(_update_export_status(export_id, "failed", error_message=message))
        raise self.retry(exc=e)


async def _generate_export_async(export_id: str) -> dict:
    """Async implementation of export generation."""
    engine = get_async_engine()
    try:
        return await _generate_export_with_engine(engine, export_id)
    finally:
        # Each Celery task gets its own event loop and engine; without this the pool leaks per task
        await engine.dispose()


async def _generate_export_with_engine(engine, export_id: str) -> dict:
    async with engine.connect() as connection:
        # Load export configuration
        export_data = await ExportRepository.get_by_id(connection, UUID(export_id))
        if not export_data:
            raise RefusalError(f"Export {export_id} not found")
        if export_data["dataset_version_id"]:
            return await make_download(connection, export_data)

        # Update status to processing
        await ExportRepository.update_status(connection, UUID(export_id), "processing")
        await connection.commit()

        project_id = export_data["project_id"]
        export_mode = export_data["export_mode"]
        output_format = export_data["output_format"]
        filter_snapshot = export_data["filter_snapshot"]
        classification_config = export_data.get("classification_config")
        mode_options = export_data.get("mode_options") or {}
        include_images = export_data["include_images"]
        resolved_metadata = export_data.get("resolved_metadata") or {}

        try:
            if output_format == "image_folder" and export_mode != "classification":
                raise RefusalError("Only an export of classes can have one folder per class")

            # Query filtered images
            images_data = await _query_images_for_export(connection, project_id, filter_snapshot)

            if not images_data:
                raise RefusalError("No images match the filter criteria")

            image_ids = [img["id"] for img in images_data]

            split_assignments = await _get_split_assignments(connection, project_id, image_ids)
            image_names: dict[str, str] | None = None

            split_by_path = {
                img["file_path"]: split_assignments.get(str(img["id"])) for img in images_data
            }

            # By name: classes are numbered in this order, and exports from the annotation page do the same
            labels_data = await LabelRepository.list_for_project(connection, project_id)

            # Generate export content based on mode
            if export_mode == "classification":
                # Build classification manifest
                class_assignments = await _get_classification_assignments(
                    connection, project_id, image_ids, classification_config
                )
                if output_format == "image_folder":
                    image_names = names_in_class_folders(
                        {
                            img["file_path"]: class_assignments[str(img["id"])]
                            for img in images_data
                            if str(img["id"]) in class_assignments
                        },
                        split_by_path,
                    )
                content = build_classification_manifest(
                    images_data, class_assignments, split_assignments, image_names
                )
                class_counts = dict(Counter(class_assignments.values()))

            elif export_mode == "detection":
                # Build COCO JSON for detections
                annotations = await _get_detections_for_export(
                    connection,
                    project_id,
                    image_ids,
                    mode_options.get("label_filter"),
                    mode_options.get("include_bbox_from_segmentation", False),
                )
                # Enhance resolved_metadata with export-specific data
                export_metadata = {
                    **resolved_metadata,
                    "export_id": export_id,
                    "version_number": export_data.get("version_number"),
                    "export_mode": export_mode,
                    "output_format": output_format,
                    "include_images": include_images,
                }
                content = build_coco_json(
                    images_data,
                    annotations,
                    labels_data,
                    "detection",
                    export_metadata=export_metadata,
                )
                class_counts = _count_by_label(annotations, labels_data)

            elif export_mode == "segmentation":
                # Build COCO JSON for segmentations
                annotations = await _get_segmentations_for_export(
                    connection,
                    project_id,
                    image_ids,
                    mode_options.get("label_filter"),
                    mode_options.get("convert_bbox_to_segmentation", False),
                )
                # Enhance resolved_metadata with export-specific data
                export_metadata = {
                    **resolved_metadata,
                    "export_id": export_id,
                    "version_number": export_data.get("version_number"),
                    "export_mode": export_mode,
                    "output_format": output_format,
                    "include_images": include_images,
                }
                content = build_coco_json(
                    images_data,
                    annotations,
                    labels_data,
                    "segmentation",
                    include_bbox_alongside_seg=mode_options.get(
                        "include_bbox_alongside_segmentation", False
                    ),
                    export_metadata=export_metadata,
                )
                class_counts = _count_by_label(annotations, labels_data)

            else:
                raise RefusalError(f"Unknown export mode: {export_mode}")

            # Create export directory
            export_dir = settings.EXPORT_ROOT / str(project_id) / export_id
            export_dir.mkdir(parents=True, exist_ok=True)

            # Create ZIP file
            zip_path, zip_size = create_export_zip(
                export_dir,
                export_id,
                content,
                output_format,
                include_images=include_images,
                images_data=images_data if include_images else None,
                split_assignments=split_by_path,
                image_names=image_names,
            )

            # Get split counts
            split_counts = {"train": 0, "val": 0, "test": 0, "none": 0}
            split_counts.update(Counter(split_assignments.values()))

            # Build summary
            summary = {
                "image_count": len(images_data),
                "annotation_count": len(annotations)
                if export_mode != "classification"
                else len(class_assignments),
                "class_counts": class_counts,
                "split_counts": split_counts,
            }

            # Update export with results
            artifact_path = str(zip_path.relative_to(settings.EXPORT_ROOT))
            await ExportRepository.update_status(
                connection,
                UUID(export_id),
                "completed",
                artifact_path=artifact_path,
                artifact_size_bytes=zip_size,
                summary=summary,
            )

            # Log activity for export completion
            try:
                export_name = export_data.get("name") or f"{export_mode} export"
                await ProjectActivityRepository.create(
                    connection,
                    project_id=project_id,
                    actor_id=None,  # System action
                    actor_name="System",
                    data={
                        "entity_type": "export",
                        "entity_id": UUID(export_id),
                        "entity_name": export_name,
                        "action": "completed",
                        "new_data": {
                            "status": "completed",
                            "image_count": summary["image_count"],
                            "annotation_count": summary["annotation_count"],
                            "size_bytes": zip_size,
                        },
                    },
                )
            except Exception as e:
                logger.warning(f"Failed to log export completion activity: {e}")

            await connection.commit()

            logger.info(f"Export {export_id} completed successfully: {artifact_path}")
            return {"status": "completed", "artifact_path": artifact_path, "size": zip_size}

        except Exception as e:
            logger.exception(f"Export generation failed: {e}")
            message = public_message(e, f"generating export {export_id}")
            await ExportRepository.update_status(
                connection, UUID(export_id), "failed", error_message=message
            )

            # Log activity for export failure
            try:
                export_name = export_data.get("name") or f"{export_mode} export"
                await ProjectActivityRepository.create(
                    connection,
                    project_id=project_id,
                    actor_id=None,  # System action
                    actor_name="System",
                    data={
                        "entity_type": "export",
                        "entity_id": UUID(export_id),
                        "entity_name": export_name,
                        "action": "failed",
                        "new_data": {
                            "status": "failed",
                            "error": message[:500],  # Limit error message length
                        },
                    },
                )
            except Exception as log_err:
                logger.warning(f"Failed to log export failure activity: {log_err}")

            await connection.commit()
            raise


async def _update_export_status(
    export_id: str, status: str, error_message: str | None = None
) -> None:
    """Update export status."""
    engine = get_async_engine()
    try:
        async with engine.connect() as connection:
            await ExportRepository.update_status(
                connection, UUID(export_id), status, error_message=error_message
            )
            await connection.commit()
    finally:
        await engine.dispose()


def _count_by_label(annotations: list[dict], labels_data: list[dict]) -> dict[str, int]:
    """Annotation count per label name, with one dict lookup per annotation."""
    label_names = {str(label["id"]): label["name"] for label in labels_data}
    return dict(Counter(label_names.get(str(ann["label_id"]), "unknown") for ann in annotations))


async def _query_images_for_export(
    connection: AsyncConnection,
    project_id: int,
    filter_snapshot: dict,
) -> list[dict]:
    """The images this export covers, resolved by the one canonical filter implementation.

    The export preview, the gallery page the user was looking at, and this task all resolve membership through `ProjectImageRepository.build_filtered_query`. This function used to re-implement a 12-field subset of the filter by hand, so an export generated here could legitimately cover a different set of images from the one its own preview reported.
    """
    return await query_export_images(connection, project_id, filter_snapshot)


def _any_of(image_ids: list[UUID]):
    """The ids as one array parameter. Postgres takes at most 32,767 parameters, and an `IN` list uses one per image."""
    return func.any(bindparam("image_ids", image_ids, type_=ARRAY(Uuid)))


async def _get_classification_assignments(
    connection: AsyncConnection,
    project_id: int,
    image_ids: list[UUID],
    classification_config: dict | None,
) -> dict[str, str]:
    """The class each image got in the project."""
    config = (
        ClassificationMappingConfig.model_validate(classification_config)
        if classification_config
        else None
    )
    found = ExportRepository.class_of_images(project_id, config).subquery()
    query = select(found.c.shared_image_id, found.c.class_name).where(
        found.c.shared_image_id == _any_of(image_ids)
    )
    return {str(row.shared_image_id): row.class_name for row in await connection.execute(query)}


async def _get_split_assignments(
    connection: AsyncConnection,
    project_id: int,
    image_ids: list[UUID],
) -> dict[str, str]:
    """The split of the project's task each image is in."""
    found = ExportRepository.split_of_images(project_id).subquery()
    query = select(found.c.shared_image_id, found.c.split).where(
        found.c.shared_image_id == _any_of(image_ids)
    )
    return {str(row.shared_image_id): row.split for row in await connection.execute(query)}


async def _get_detections_for_export(
    connection: AsyncConnection,
    project_id: int,
    image_ids: list[UUID],
    label_filter: list[str] | None = None,
    include_from_segmentation: bool = False,
) -> list[dict]:
    """Get detections for export."""
    # Query detections
    query = (
        select(
            detections.c.id,
            detections.c.label_id,
            detections.c.x_min,
            detections.c.y_min,
            detections.c.x_max,
            detections.c.y_max,
            detections.c.attributes,
            images.c.shared_image_id,
        )
        .select_from(detections.join(images, detections.c.image_id == images.c.id))
        .where(images.c.shared_image_id == _any_of(image_ids))
        .where(in_project(project_id))
    )

    if label_filter:
        label_uuids = [UUID(lid) if isinstance(lid, str) else lid for lid in label_filter]
        query = query.where(detections.c.label_id.in_(label_uuids))

    result = await connection.execute(query)
    annotations = [dict(row._mapping) | {"type": "detection"} for row in result.fetchall()]

    # Add segmentations as bboxes if requested
    if include_from_segmentation:
        seg_query = (
            select(
                segmentations.c.id,
                segmentations.c.label_id,
                segmentations.c.bbox_x_min.label("x_min"),
                segmentations.c.bbox_y_min.label("y_min"),
                segmentations.c.bbox_x_max.label("x_max"),
                segmentations.c.bbox_y_max.label("y_max"),
                segmentations.c.attributes,
                images.c.shared_image_id,
            )
            .select_from(segmentations.join(images, segmentations.c.image_id == images.c.id))
            .where(images.c.shared_image_id == _any_of(image_ids))
            .where(in_project(project_id))
            .where(segmentations.c.bbox_x_min.isnot(None))
        )

        if label_filter:
            seg_query = seg_query.where(segmentations.c.label_id.in_(label_uuids))

        seg_result = await connection.execute(seg_query)
        annotations.extend(
            [dict(row._mapping) | {"type": "detection"} for row in seg_result.fetchall()]
        )

    return annotations


async def _get_segmentations_for_export(
    connection: AsyncConnection,
    project_id: int,
    image_ids: list[UUID],
    label_filter: list[str] | None = None,
    include_from_detection: bool = False,
) -> list[dict]:
    """Get segmentations for export."""
    # Query segmentations
    query = (
        select(
            segmentations.c.id,
            segmentations.c.label_id,
            segmentations.c.polygon,
            segmentations.c.bbox_x_min,
            segmentations.c.bbox_y_min,
            segmentations.c.bbox_x_max,
            segmentations.c.bbox_y_max,
            segmentations.c.attributes,
            images.c.shared_image_id,
        )
        .select_from(segmentations.join(images, segmentations.c.image_id == images.c.id))
        .where(images.c.shared_image_id == _any_of(image_ids))
        .where(in_project(project_id))
        .where(segmentations.c.polygon.isnot(None))
    )

    if label_filter:
        label_uuids = [UUID(lid) if isinstance(lid, str) else lid for lid in label_filter]
        query = query.where(segmentations.c.label_id.in_(label_uuids))

    result = await connection.execute(query)
    annotations = [dict(row._mapping) | {"type": "segmentation"} for row in result.fetchall()]

    # Add detections as bbox-polygons if requested
    if include_from_detection:
        det_query = (
            select(
                detections.c.id,
                detections.c.label_id,
                detections.c.x_min,
                detections.c.y_min,
                detections.c.x_max,
                detections.c.y_max,
                detections.c.attributes,
                images.c.shared_image_id,
            )
            .select_from(detections.join(images, detections.c.image_id == images.c.id))
            .where(images.c.shared_image_id == _any_of(image_ids))
            .where(in_project(project_id))
        )

        if label_filter:
            det_query = det_query.where(detections.c.label_id.in_(label_uuids))

        det_result = await connection.execute(det_query)
        for row in det_result.fetchall():
            row_dict = dict(row._mapping)
            # Convert bbox to polygon (4 corners)
            x_min, y_min = row_dict["x_min"], row_dict["y_min"]
            x_max, y_max = row_dict["x_max"], row_dict["y_max"]
            row_dict["polygon"] = [
                [x_min, y_min],
                [x_max, y_min],
                [x_max, y_max],
                [x_min, y_max],
            ]
            row_dict["bbox_x_min"] = x_min
            row_dict["bbox_y_min"] = y_min
            row_dict["bbox_x_max"] = x_max
            row_dict["bbox_y_max"] = y_max
            row_dict["type"] = "segmentation"
            annotations.append(row_dict)

    return annotations
