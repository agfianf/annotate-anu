"""Suggestions of models: taking them in, deciding about them, and keeping track of what became of them."""

from collections import Counter
from pathlib import Path
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncConnection

from app.repositories.image import ImageRepository
from app.repositories.prediction import LABEL_TABLES, PredictionRepository
from app.schemas.prediction import (
    PredictionDecision,
    PredictionsCreate,
)
from app.services.history import record_work
from app.services.roi_crop import roi_crop_service

#: Boxes that overlap this much mark the same object. The web app compares in the same way (`lib/annotation-dedup.ts`).
SAME_BOX = 0.85
#: Outlines of one object by one model differ in a few pixels, those of two objects that fill the same box in much more.
SAME_AREA = 0.8
#: The web app works in pixels, so a position that was not touched comes back slightly off.
ROUNDING_ERROR = 1e-5

#: Suggestions shown on each side of a confidence, to judge it by.
EXAMPLES = 6
#: The side of the square around a suggestion, as a multiple of its longer side.
FRAME = 1.25

CORNERS = ("x_min", "y_min", "x_max", "y_max")


def _box_overlap(a: dict, b: dict) -> float:
    width = min(a["x_max"], b["x_max"]) - max(a["x_min"], b["x_min"])
    height = min(a["y_max"], b["y_max"]) - max(a["y_min"], b["y_min"])
    if width <= 0 or height <= 0:
        return 0
    both = width * height
    areas = [(s["x_max"] - s["x_min"]) * (s["y_max"] - s["y_min"]) for s in (a, b)]
    return both / (sum(areas) - both)


def _outline_area(polygon: list) -> float:
    pairs = zip(polygon, [*polygon[1:], polygon[0]])
    return abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in pairs)) / 2


def is_same_shape(a: dict, b: dict) -> bool:
    """Whether two shapes with one label mark the same thing in the same way: a mask may still be added to a box."""
    if bool(a["polygon"]) != bool(b["polygon"]) or _box_overlap(a, b) < SAME_BOX:
        return False
    if not a["polygon"]:
        return True
    smaller, larger = sorted(_outline_area(s["polygon"]) for s in (a, b))
    return smaller >= SAME_AREA * larger


def frame_around(shape: dict) -> tuple[float, float, float, float]:
    """The square part of the picture to show a suggestion in, in shares of the picture. It is moved, not cut, at the edges."""
    width, height = max(shape["width"], 1), max(shape["height"], 1)
    side = FRAME * max(
        (shape["x_max"] - shape["x_min"]) * width, (shape["y_max"] - shape["y_min"]) * height
    )
    side = max(1, min(side, width, height))

    def span(low: float, high: float, length: int) -> tuple[float, float]:
        start = min(max((low + high) / 2 * length - side / 2, 0), length - side)
        return start / length, (start + side) / length

    x_min, x_max = span(shape["x_min"], shape["x_max"], width)
    y_min, y_max = span(shape["y_min"], shape["y_max"], height)
    return x_min, y_min, x_max, y_max


def _example(shape: dict) -> dict:
    left, top, right, bottom = frame_around(shape)
    x_min, y_min, x_max, y_max = (shape[corner] for corner in CORNERS)
    corners = shape["polygon"] or [
        (x_min, y_min),
        (x_max, y_min),
        (x_max, y_max),
        (x_min, y_max),
    ]
    return {
        **{key: shape[key] for key in ("id", "label_id", "confidence")},
        "outline": [((x - left) / (right - left), (y - top) / (bottom - top)) for x, y in corners],
    }


def _is_unchanged(kind: str, label: dict, prediction: dict) -> bool:
    if label["label_id"] != prediction["label_id"]:
        return False
    if kind == "detections":
        pairs = [(label[corner], prediction[corner]) for corner in CORNERS]
        if label["rotation"]:
            return False
    else:
        now, then = label["polygon"] or [], prediction["polygon"] or []
        if len(now) != len(then):
            return False
        pairs = [pair for a, b in zip(now, then) for pair in zip(a, b)]
    return all(abs(a - b) <= ROUNDING_ERROR for a, b in pairs)


class ImageGoneError(HTTPException):
    """Somebody deleted the image while a model looked at it."""

    def __init__(self) -> None:
        super().__init__(404, "Image not found")


class PredictionService:
    @staticmethod
    async def suggest(
        connection: AsyncConnection, image: dict, payload: PredictionsCreate, user_id: UUID
    ) -> dict:
        """Store what a model found on an image, except what is there already and what was rejected before."""
        from app.services.annotation import AnnotationService

        found = [item for item in payload.items if not item.is_empty]
        items = [item.model_dump() for item in found]
        await AnnotationService.validate_labels(connection, image["_project_id"], items)
        run = await PredictionRepository.run_of_project(
            connection, image["_project_id"], user_id, payload.run.model_dump()
        )
        if run["project_id"] != image["_project_id"] or run["created_by"] != user_id:
            raise HTTPException(409, "This run id is taken")
        return await PredictionService.store(connection, run["id"], image["id"], items)

    @staticmethod
    async def store(
        connection: AsyncConnection, run_id: UUID, image_id: UUID, items: list[dict]
    ) -> dict:
        """Keep what is new of the finds of a run on an image. Their labels have to be the project's."""
        # Two answers for one image follow each other, so that the second sees the first
        if not await ImageRepository.lock_many(connection, [image_id]):
            raise ImageGoneError
        there: dict[UUID, list[dict]] = {}
        labels = {item["label_id"] for item in items}
        for shape in await PredictionRepository.shapes_of_image(connection, image_id, labels):
            there.setdefault(shape["label_id"], []).append(shape)
        new, known, rejected_before = [], 0, 0
        for item in items:
            same = [s for s in there.get(item["label_id"], []) if is_same_shape(item, s)]
            # One rejected before and drawn by hand since is there
            # So is one that became a label in another place or with another name
            if any(shape["state"] in (None, "open", "corrected") for shape in same):
                known += 1
            elif any(shape["state"] == "rejected" for shape in same):
                rejected_before += 1
            else:
                new.append(item)

        ids = set(await PredictionRepository.create_many(connection, run_id, image_id, new))
        there = await PredictionRepository.open_of_images(connection, [image_id]) if ids else {}
        return {
            "predictions": [row for row in there.get(image_id, []) if row["id"] in ids],
            "known": known,
            "rejected_before": rejected_before,
        }

    @staticmethod
    async def examples(
        connection: AsyncConnection, job: dict, percent: int, label_ids: list[UUID] | None
    ) -> dict:
        """What accepting everything from this confidence up would do, with the suggestions nearest to it."""
        count, above, below = await PredictionRepository.around(
            connection, job["id"], percent, label_ids, EXAMPLES
        )
        return {
            "images": count,
            "above": [_example(row) for row in above],
            "below": [_example(row) for row in below],
        }

    @staticmethod
    async def crop(connection: AsyncConnection, job: dict, prediction_id: UUID) -> Path:
        """The part of the picture around a suggestion of the job."""
        row = await PredictionRepository.crop_source(connection, job["id"], prediction_id)
        if not row:
            raise HTTPException(404, "Suggestion not found")
        try:
            return await roi_crop_service.get_or_create(
                str(prediction_id), row["s3_key"], frame_around(row), pad_frac=0
            )
        except (FileNotFoundError, ValueError) as exc:
            raise HTTPException(404, "The picture of this suggestion is not available") from exc

    @staticmethod
    async def decide(
        connection: AsyncConnection, job: dict, decision: PredictionDecision, user_id: UUID
    ) -> dict:
        """Accept or reject every open suggestion of the job that meets the conditions."""
        from app.services.annotation import AnnotationService

        which = decision.model_dump(exclude={"action"})
        # Locked first and in the order every save uses, so that a decision and a save cannot wait for each other for good
        await ImageRepository.lock_many(
            connection,
            await PredictionRepository.images_with_open(connection, job["id"], **which),
        )
        state = "accepted" if decision.action == "accept" else "rejected"
        decided = await PredictionRepository.decide(connection, job["id"], state, user_id, **which)
        image_ids = list(set(decided.values()))
        if decided and state == "accepted":
            made = await PredictionRepository.make_labels(connection, list(decided), user_id)
            await AnnotationService.refresh_status(connection, job["id"], image_ids)
            await record_work(
                connection, job["_project"]["id"], user_id, {job["id"]: Counter(created=made)}
            )
        return {"ids": list(decided), "image_ids": image_ids}

    @staticmethod
    async def take_back(
        connection: AsyncConnection, job: dict, ids: list[UUID], user_id: UUID
    ) -> dict:
        """Undo this user's decision about many suggestions."""
        from app.services.annotation import AnnotationService

        found = await PredictionRepository.by_ids(connection, ids)
        await ImageRepository.lock_many(connection, {row["image_id"] for row in found})
        opened, deleted = await PredictionRepository.take_back(connection, job["id"], ids, user_id)
        image_ids = list(set(opened.values()))
        if opened:
            await AnnotationService.refresh_status(connection, job["id"], image_ids)
            await record_work(
                connection, job["_project"]["id"], user_id, {job["id"]: Counter(deleted=deleted)}
            )
        return {"ids": list(opened), "image_ids": image_ids}

    @staticmethod
    async def link(
        connection: AsyncConnection, kind: str, image_id: UUID, items: list[dict]
    ) -> tuple[list[dict], dict[UUID, UUID]]:
        """The labels to store, with `prediction_id` only where it names a suggestion on this image that no other of them has, and the labels already made from such a suggestion.

        A label whose suggestion is gone, for instance with its model run, is still a label.
        """
        wanted = {item["prediction_id"] for item in items if item.get("prediction_id")}
        if not wanted:
            return items, {}
        found = await PredictionRepository.linkable(connection, kind, image_id, wanted)
        linked, seen = [], set()
        for item in items:
            prediction_id = item.get("prediction_id")
            if prediction_id and (prediction_id not in found or prediction_id in seen):
                item = {**item, "prediction_id": None}
            seen.add(prediction_id)
            linked.append(item)
        return linked, {prediction_id: made for prediction_id, made in found.items() if made}

    @staticmethod
    async def settle(
        connection: AsyncConnection, kind: str, rows: list[dict], user_id: UUID | None
    ) -> None:
        """Note for labels that were just saved whether their suggestion was right as it was or had to be corrected."""
        made = {row["prediction_id"]: row for row in rows if row.get("prediction_id")}
        if kind not in LABEL_TABLES or not made:
            return
        states: dict[str, list[UUID]] = {"accepted": [], "corrected": []}
        for prediction in await PredictionRepository.by_ids(connection, set(made)):
            unchanged = _is_unchanged(kind, made[prediction["id"]], prediction)
            states["accepted" if unchanged else "corrected"].append(prediction["id"])
        for state, ids in states.items():
            await PredictionRepository.set_state(connection, ids, state, user_id)
