"""Annotation ownership, validation, and bulk synchronization."""

from uuid import UUID

from fastapi import HTTPException
from pydantic import ValidationError

from app.repositories.annotation import (
    DetectionRepository,
    ImageTagRepository,
    KeypointRepository,
    SegmentationRepository,
)
from app.repositories.annotation_write import CREATE_KEY, AnnotationWriteRepository
from app.repositories.image import ImageRepository
from app.repositories.job import JobRepository
from app.repositories.prediction import LABEL_TABLES, PredictionRepository
from app.schemas.annotation import (
    DetectionCreate,
    ImageTagCreate,
    KeypointCreate,
    SegmentationCreate,
)
from app.services.prediction import PredictionService

READERS = {
    "tags": ImageTagRepository,
    "detections": DetectionRepository,
    "segmentations": SegmentationRepository,
    "keypoints": KeypointRepository,
}
CREATE_SCHEMAS = {
    "tags": ImageTagCreate,
    "detections": DetectionCreate,
    "segmentations": SegmentationCreate,
    "keypoints": KeypointCreate,
}


class AnnotationService:
    @staticmethod
    async def get_image(connection, image_id: UUID) -> dict:
        image = await ImageRepository.get_by_id(connection, image_id)
        if not image:
            raise HTTPException(404, "Image not found")
        return image

    @staticmethod
    async def list_for_image(connection, image_id: UUID) -> dict:
        return {
            kind: await repo.list_for_image(connection, image_id) for kind, repo in READERS.items()
        }

    @staticmethod
    async def validate_labels(connection, project_id: int, items: list[dict]) -> None:
        label_ids = {UUID(str(item["label_id"])) for item in items if item.get("label_id")}
        found = await AnnotationWriteRepository.labels_in_project(connection, project_id, label_ids)
        if found != label_ids:
            raise HTTPException(404, "Label not found")

    @staticmethod
    async def create_many(connection, image: dict, kind: str, items: list[dict]) -> list[dict]:
        await AnnotationService.validate_labels(connection, image["_project_id"], items)
        if kind == "tags":
            items = [
                {key: value for key, value in item.items() if key != "attributes"} for item in items
            ]
        # A second label from one suggestion is a label of its own
        items, made = await PredictionService.link(connection, kind, image["id"], items)
        items = [
            {**item, "prediction_id": None} if item.get("prediction_id") in made else item
            for item in items
        ]
        rows = await AnnotationWriteRepository.create_many(connection, kind, image["id"], items)
        await PredictionService.settle(connection, kind, rows, image.get("_user_id"))
        return rows

    @staticmethod
    async def create_once(connection, image: dict, kind: str, items: list[dict]) -> list[dict]:
        """Create these annotations, except that one already stored under the same create key, or made from the same suggestion by somebody else, is brought up to date instead. The image must be locked."""

        def key_of(item: dict) -> str | None:
            key = (item.get("attributes") or {}).get(CREATE_KEY)
            return key if isinstance(key, str) else None

        stored = await AnnotationWriteRepository.ids_by_create_key(
            connection, kind, image["id"], {key for item in items if (key := key_of(item))}
        )
        items, made = await PredictionService.link(connection, kind, image["id"], items)

        def stored_as(item: dict) -> UUID | None:
            return stored.get(key_of(item)) or made.get(item.get("prediction_id"))

        rows = await AnnotationService.create_many(
            connection, image, kind, [item for item in items if not stored_as(item)]
        )
        for item in items:
            if row_id := stored_as(item):
                rows.append(await AnnotationService.update(connection, image, kind, row_id, item))
        return rows

    @staticmethod
    async def update(connection, image: dict, kind: str, item_id: UUID, data: dict) -> dict:
        await AnnotationService.validate_labels(connection, image["_project_id"], [data])
        # A label keeps the suggestion it was made from, whatever becomes of it
        without = {"attributes"} if kind == "tags" else {"prediction_id"}
        data = {key: value for key, value in data.items() if key not in without}
        if not data:
            row = await READERS[kind].get_by_id(connection, item_id)
            if row and row["image_id"] == image["id"]:
                return row
        else:
            row = await AnnotationWriteRepository.update_one(
                connection, kind, image["id"], item_id, data
            )
            if row:
                await PredictionService.settle(connection, kind, [row], image.get("_user_id"))
                return row
        raise HTTPException(404, "Annotation not found")

    @staticmethod
    async def delete_many(connection, image: dict, kind: str, ids: list[UUID]) -> int:
        if ids and kind in LABEL_TABLES:
            await PredictionRepository.reject_labels(
                connection, kind, image["id"], ids, image.get("_user_id")
            )
        return await AnnotationWriteRepository.delete_many(connection, kind, image["id"], ids)

    @staticmethod
    async def refresh_status(connection, job_id: int, image_ids: list[UUID]) -> None:
        await AnnotationWriteRepository.refresh_image_status(connection, image_ids)
        await JobRepository.refresh_annotation_counts(connection, job_id)

    @staticmethod
    async def sync(connection, job: dict, payload, user_id: UUID | None = None) -> dict:
        total_ops = 0
        synced_images = []
        created_ids = {}
        locked = await ImageRepository.lock_many(connection, payload.images)
        for image_id, data in payload.images.items():
            image = locked.get(image_id)
            if not image or image["job_id"] != job["id"]:
                raise HTTPException(404, "Image not found")
            image["_project_id"] = job["_project"]["id"]
            image["_user_id"] = user_id
            image_ops = 0
            for kind, schema in CREATE_SCHEMAS.items():
                changes = getattr(data, kind)
                if changes is None:
                    continue
                try:
                    creates = [schema.model_validate(item).model_dump() for item in changes.created]
                    updates = [
                        (UUID(str(item["id"])), schema.model_validate(item).model_dump())
                        for item in changes.updated
                    ]
                except (ValidationError, ValueError, KeyError) as exc:
                    raise HTTPException(422, f"Invalid {kind} sync data") from exc

                # First, because a suggestion accepted, opened and accepted again since the last save has its old label among these. Creating the new one first would find that label, and then delete it.
                image_ops += await AnnotationService.delete_many(
                    connection, image, kind, changes.deleted
                )
                if creates:
                    rows = await AnnotationService.create_once(connection, image, kind, creates)
                    for row in rows:
                        frontend_id = (row.get("attributes") or {}).get("frontendId")
                        if frontend_id:
                            created_ids[frontend_id] = str(row["id"])
                    image_ops += len(rows)
                for item_id, values in updates:
                    await AnnotationService.update(connection, image, kind, item_id, values)
                    image_ops += 1
            # Last, because undoing an acceptance deletes the label and opens its suggestion in one save
            if data.predictions and data.predictions.rejected:
                image_ops += await PredictionRepository.reject_on_image(
                    connection, image_id, data.predictions.rejected, user_id
                )
            if data.predictions and data.predictions.reopened:
                image_ops += await PredictionRepository.reopen_on_image(
                    connection, image_id, data.predictions.reopened
                )
            # An already-deleted annotation is an acknowledged, idempotent delete.
            synced_images.append(str(image_id))
            total_ops += image_ops
        if synced_images:
            await AnnotationService.refresh_status(connection, job["id"], list(payload.images))
        return {
            "synced_images": synced_images,
            "total_operations": total_ops,
            "created_ids": created_ids,
        }
