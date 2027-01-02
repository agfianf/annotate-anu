"""Annotation ownership, validation, and bulk synchronization."""

from collections import Counter
from uuid import UUID

from fastapi import HTTPException
from pydantic import ValidationError

from app.repositories.annotation import (
    DetectionRepository,
    ImageTagRepository,
    KeypointRepository,
    SegmentationRepository,
    rows_of_images,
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
from app.services.history import record_work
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


def _count(image: dict, what: str, number: int) -> None:
    """Keep what happened to the annotations of the image until :meth:`AnnotationService.finish`. The images of a sync share one count."""
    image.setdefault("_work", Counter())[what] += number


class AnnotationService:
    @staticmethod
    async def get_image(connection, image_id: UUID) -> dict:
        image = await ImageRepository.get_by_id(connection, image_id)
        if not image:
            raise HTTPException(404, "Image not found")
        return image

    @staticmethod
    async def list_for_images(connection, image_ids: list[UUID]) -> list[dict]:
        """Everything on these images and what models suggest for them, in the order of the IDs. The number of statements does not depend on how many images there are."""
        kinds = {kind: await rows_of_images(connection, kind, image_ids) for kind in READERS}
        kinds["predictions"] = await PredictionRepository.open_of_images(connection, image_ids)
        return [
            {"image_id": image_id, **{kind: rows.get(image_id, []) for kind, rows in kinds.items()}}
            for image_id in image_ids
        ]

    @staticmethod
    async def list_for_job_images(connection, job_id: int, image_ids: list[UUID]) -> list[dict]:
        """:meth:`list_for_images` for a caller who may read this job. One image of another job refuses them all, so that nobody reads with the rights of a job what is not in it."""
        image_ids = list(dict.fromkeys(image_ids))
        if len(await ImageRepository.ids_in_job(connection, job_id, image_ids)) != len(image_ids):
            raise HTTPException(404, "Image not found")
        return await AnnotationService.list_for_images(connection, image_ids)

    @staticmethod
    async def list_for_project_images(
        connection, project_id: int, image_ids: list[UUID]
    ) -> list[dict]:
        """:meth:`list_for_images` for a caller who may read the whole project. One image of another project refuses them all."""
        image_ids = list(dict.fromkeys(image_ids))
        found = await ImageRepository.ids_in_project(connection, project_id, image_ids)
        if len(found) != len(image_ids):
            raise HTTPException(404, "Image not found")
        return await AnnotationService.list_for_images(connection, image_ids)

    @staticmethod
    async def validate_labels(connection, project_id: int, items: list[dict]) -> None:
        label_ids = {UUID(str(item["label_id"])) for item in items if item.get("label_id")}
        found = await AnnotationWriteRepository.labels_in_project(connection, project_id, label_ids)
        if found != label_ids:
            raise HTTPException(404, "Label not found")

    @staticmethod
    async def _check_labels(connection, image: dict, items: list[dict]) -> None:
        """A sync checks the labels of all its images at once and says so on the image."""
        if not image.get("_labels_checked"):
            await AnnotationService.validate_labels(connection, image["_project_id"], items)

    @staticmethod
    async def create_many(connection, image: dict, kind: str, items: list[dict]) -> list[dict]:
        """Create these annotations, made by the user that `image` was opened for."""
        await AnnotationService._check_labels(connection, image, items)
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
        items = [{**item, "created_by": image.get("_user_id")} for item in items]
        rows = await AnnotationWriteRepository.create_many(connection, kind, image["id"], items)
        await PredictionService.settle(connection, kind, rows, image.get("_user_id"))
        _count(image, "created", len(rows))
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
        again = [(row_id, item) for item in items if (row_id := stored_as(item))]
        return rows + await AnnotationService.update_many(connection, image, kind, again)

    @staticmethod
    def _changeable(kind: str, data: dict) -> dict:
        # A label keeps the suggestion it was made from, whatever becomes of it
        without = {"attributes"} if kind == "tags" else {"prediction_id"}
        return {key: value for key, value in data.items() if key not in without}

    @staticmethod
    async def update(connection, image: dict, kind: str, item_id: UUID, data: dict) -> dict:
        if data := AnnotationService._changeable(kind, data):
            changes = [(item_id, data)]
            return (await AnnotationService.update_many(connection, image, kind, changes))[0]
        row = await READERS[kind].get_by_id(connection, item_id)
        if not row or row["image_id"] != image["id"]:
            raise HTTPException(404, "Annotation not found")
        return row

    @staticmethod
    async def update_many(
        connection, image: dict, kind: str, changes: list[tuple[UUID, dict]]
    ) -> list[dict]:
        """Change annotations of the image, all or none. Of two changes to one annotation the last one counts."""
        if not changes:
            return []
        await AnnotationService._check_labels(connection, image, [data for _, data in changes])
        wanted = {item_id: AnnotationService._changeable(kind, data) for item_id, data in changes}
        rows, different = await AnnotationWriteRepository.update_many(
            connection, kind, image["id"], wanted
        )
        if len(rows) != len(wanted):
            raise HTTPException(404, "Annotation not found")
        await PredictionService.settle(connection, kind, rows, image.get("_user_id"))
        _count(image, "changed", different)
        return rows

    @staticmethod
    async def delete_many(connection, image: dict, kind: str, ids: list[UUID]) -> int:
        if ids and kind in LABEL_TABLES:
            await PredictionRepository.reject_labels(
                connection, kind, image["id"], ids, image.get("_user_id")
            )
        count = await AnnotationWriteRepository.delete_many(connection, kind, image["id"], ids)
        _count(image, "deleted", count)
        return count

    @staticmethod
    async def refresh_status(connection, job_id: int, image_ids: list[UUID]) -> None:
        await AnnotationWriteRepository.refresh_image_status(connection, image_ids)
        await JobRepository.refresh_annotation_counts(connection, job_id)

    @staticmethod
    async def finish(connection, image: dict) -> None:
        """After changes to one image: bring the counts of its job up to date, and note what the user did."""
        job_id = image["job_id"]
        await AnnotationService.refresh_status(connection, job_id, [image["id"]])
        work = {job_id: image.get("_work", Counter())}
        await record_work(connection, image["_project_id"], image["_user_id"], work)

    @staticmethod
    def _parsed(data) -> dict[str, tuple[list[dict], list[tuple[UUID, dict]], list[UUID]]]:
        """What to create, change and delete on one image, by kind."""
        parsed = {}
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
            parsed[kind] = (creates, updates, changes.deleted)
        return parsed

    @staticmethod
    async def sync(connection, job: dict, payload, user_id: UUID | None = None) -> dict:
        total_ops = 0
        synced_images = []
        created_ids = {}
        work = Counter()
        locked = await ImageRepository.lock_many(connection, payload.images)
        changes_of = {
            image_id: AnnotationService._parsed(data) for image_id, data in payload.images.items()
        }
        await AnnotationService.validate_labels(
            connection,
            job["_project"]["id"],
            [
                item
                for kinds in changes_of.values()
                for creates, updates, _ in kinds.values()
                for item in (*creates, *(values for _, values in updates))
            ],
        )
        for image_id, data in payload.images.items():
            image = locked.get(image_id)
            if not image or image["job_id"] != job["id"]:
                raise HTTPException(404, "Image not found")
            image["_project_id"] = job["_project"]["id"]
            image["_user_id"] = user_id
            image["_labels_checked"] = True
            image["_work"] = work
            image_ops = 0
            # First and of every kind, because a suggestion accepted, opened and accepted again since the last save has its old label among these, or the box that became a polygon. Creating the new one first would find that label, and then delete it.
            for kind, (_, _, deleted) in changes_of[image_id].items():
                image_ops += await AnnotationService.delete_many(connection, image, kind, deleted)
            for kind, (creates, updates, _) in changes_of[image_id].items():
                if creates:
                    rows = await AnnotationService.create_once(connection, image, kind, creates)
                    for row in rows:
                        frontend_id = (row.get("attributes") or {}).get("frontendId")
                        if frontend_id:
                            created_ids[frontend_id] = str(row["id"])
                    image_ops += len(rows)
                await AnnotationService.update_many(connection, image, kind, updates)
                image_ops += len(updates)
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
            await record_work(connection, job["_project"]["id"], user_id, {job["id"]: work})
        return {
            "synced_images": synced_images,
            "total_operations": total_ops,
            "created_ids": created_ids,
        }
