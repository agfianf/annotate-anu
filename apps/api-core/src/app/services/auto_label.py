"""Models that look at many images on the server: choosing the images, trying a model, starting and steering runs, and what came of them."""

import asyncio
from collections import defaultdict
from uuid import UUID

import httpx
from fastapi import HTTPException
from PIL import Image
from sqlalchemy.ext.asyncio import AsyncConnection

from app.helpers.errors import RefusalError
from app.helpers.images import upright_file
from app.repositories.annotation_write import AnnotationWriteRepository
from app.repositories.auto_label import AutoLabelRepository
from app.repositories.models import ModelAsyncRepositories
from app.schemas.auto_label import (
    AutoLabelDetails,
    AutoLabelRun,
    AutoLabelStart,
    ImageChoice,
    NamedLabel,
    RunCounts,
    TryRequest,
    plain,
)
from app.schemas.models.base import ModelBase
from app.schemas.preview import PreviewPicture
from app.services.annotation import AnnotationService
from app.services.builtin_models import builtin_model
from app.services.image_file import resolve_image_path
from app.services.inference_proxy import InferenceProxyService, UnsupportedByModelError
from app.services.model_finder import (
    UnreadableImageError,
    can_auto_label,
    find_objects,
    finds_classes,
)
from app.services.project_image import thumbnail_url
from app.services.standard_model import info_of
from app.services.task_queue import commit_and_queue

SAMPLES = 5
JOBS_SHOWN = 50
FAILURES_SHOWN = 50
#: A model that is asked for one name at a time looks at every image that often
MOST_PROMPTS = 50
#: What the form of a run does not ask for and takes from the settings of the project
DRAWN_AS = ("shape", "mask_percent", "tolerance")
#: Drawn on a small picture of a list
SHAPES_SHOWN = 24
POINTS_SHOWN = 24


def _values(choice: ImageChoice) -> dict:
    """A choice as the repository takes it."""
    return {"which": choice.which, "task_ids": choice.task_ids, "scope": choice.scope}


async def usable_model(
    connection: AsyncConnection, project_id: int, model_id: str, sam3_url: str
) -> ModelBase:
    """The model, if the project may send it over many images. Raises RefusalError with the reason if not."""
    model = builtin_model(model_id, sam3_url)
    if model is None:
        try:
            model = await ModelAsyncRepositories.get_by_id(connection, model_id)
        except Exception as error:
            raise RefusalError("The model is not registered any more") from error
        if not model.is_active:
            raise RefusalError(f"{model.name} is switched off")
    allowed = await AutoLabelRepository.allowed_models(connection, project_id)
    if allowed and model_id not in allowed:
        raise RefusalError(f"This project is limited to other models than {model.name}")
    if not can_auto_label(model):
        raise RefusalError(f"{model.name} cannot label many images by itself")
    return model


async def read_picture(key: str) -> bytes:
    """The picture as people see it. Raises UnreadableImageError when it is not there."""
    try:
        return await asyncio.to_thread(lambda: upright_file(resolve_image_path(key)))
    except OSError:
        raise UnreadableImageError("The file is missing") from None
    except Image.DecompressionBombError:
        raise UnreadableImageError("The picture has too many pixels") from None


def _exact_model(model: ModelBase) -> dict:
    """Which version of itself the model says it is, to be kept with the run."""
    info = info_of(model)
    if not info or not (info.version or info.weights_sha256):
        return {}
    return {"model": info.model_dump(include={"version", "weights_sha256"}, exclude_none=True)}


def _thin(points: list) -> list[list[float]]:
    step = max(1, -(-len(points) // POINTS_SHOWN))
    return [[round(x, 4), round(y, 4)] for x, y in points[::step]]


def _as_run(row: dict) -> AutoLabelRun:
    settings = row["settings"]
    left = row["total"] - row["done"] - row["failed"]
    seconds = None
    if row["status"] == "running" and row["average_ms"] is not None:
        seconds = round(float(row["average_ms"]) * left / 1000)
    return AutoLabelRun(
        **{
            key: row[key]
            for key in (
                "id",
                "name",
                "model_id",
                "model_name",
                "status",
                "error",
                "ahead",
                "suggested",
                "known",
                "created_at",
                "started_at",
                "finished_at",
            )
        },
        images=RunCounts(total=row["total"], done=row["done"], failed=row["failed"]),
        seconds_left=seconds,
        percent=settings["percent"],
        names=settings["names"],
        which=settings["images"]["which"],
        task_count=len(settings["images"].get("task_ids") or []),
        created_by=row["created_by_name"],
        stopped_by=row["stopped_by_name"],
    )


class AutoLabelService:
    @staticmethod
    async def _get(connection: AsyncConnection, project_id: int, run_id: UUID) -> dict:
        row = await AutoLabelRepository.get(connection, run_id, project_id)
        if not row:
            raise HTTPException(404, "Run not found")
        return row

    @staticmethod
    async def select(
        connection: AsyncConnection, project_id: int, choice: ImageChoice, seed: str
    ) -> dict:
        values = _values(choice)
        numbers = await AutoLabelRepository.count(connection, project_id, values)
        samples = await AutoLabelRepository.samples(connection, project_id, values, seed, SAMPLES)
        return {
            **numbers,
            "samples": [{**row, "thumbnail_url": thumbnail_url(row["s3_key"])} for row in samples],
        }

    @staticmethod
    async def try_out(
        connection: AsyncConnection,
        proxy: InferenceProxyService,
        project_id: int,
        payload: TryRequest,
        authorization: str | None,
    ) -> dict:
        """What a model finds on one image of the project. Nothing is kept."""
        model = await AutoLabelService._model(connection, proxy, project_id, payload.model_id)
        asked: dict[str, str] = {}
        for name in payload.names:
            asked.setdefault(plain(name), name)
        names = list(asked.values())
        AutoLabelService._limit(model, names)
        image = await AnnotationService.get_image(connection, payload.image_id)
        if not await AutoLabelRepository.is_in_project(connection, image["id"], project_id):
            raise HTTPException(404, "Image not found")
        settings = await AutoLabelRepository.model_settings(connection, project_id, model.id)
        # A model can take its time, and nothing here needs the database meanwhile
        await connection.commit()
        try:
            content = await read_picture(image["s3_key"])
            shapes, took_ms = await find_objects(
                proxy, model, content, names, payload.percent, authorization, settings
            )
        except (RefusalError, UnsupportedByModelError) as error:
            raise HTTPException(422, str(error)) from error
        except httpx.HTTPError as error:
            raise HTTPException(502, model_trouble(model, error)) from error
        return {"shapes": shapes, "took_ms": took_ms}

    @staticmethod
    async def _model(connection, proxy, project_id: int, model_id: str) -> ModelBase:
        try:
            return await usable_model(connection, project_id, model_id, proxy.sam3_url)
        except RefusalError as error:
            raise HTTPException(400, str(error)) from error

    @staticmethod
    def _limit(model: ModelBase, names: list) -> None:
        if not finds_classes(model) and len(names) > MOST_PROMPTS:
            raise HTTPException(
                400,
                f"{model.name} looks at an image once for each name, so it takes at most {MOST_PROMPTS}",
            )

    @staticmethod
    async def start(
        connection: AsyncConnection,
        proxy: InferenceProxyService,
        project_id: int,
        payload: AutoLabelStart,
        user_id: UUID,
    ) -> AutoLabelRun:
        model = await AutoLabelService._model(connection, proxy, project_id, payload.model_id)
        AutoLabelService._limit(model, payload.names)
        await AnnotationService.validate_labels(
            connection, project_id, [item.model_dump() for item in payload.names]
        )
        name = ", ".join(item.name for item in payload.names)
        settings = await AutoLabelRepository.model_settings(connection, project_id, model.id)
        run_id, count = await AutoLabelRepository.create(
            connection,
            project_id=project_id,
            user_id=user_id,
            model_id=payload.model_id,
            model_name=model.name.removesuffix(" (Built-in)"),
            name=name if len(name) <= 200 else f"{name[:199]}…",
            settings={
                "names": [item.model_dump(mode="json") for item in payload.names],
                "percent": payload.percent,
                "images": payload.images.model_dump(mode="json", exclude_unset=True),
                # As they are now, so that one run does not change halfway
                **{key: settings[key] for key in DRAWN_AS if key in settings},
                **_exact_model(model),
            },
            choice=_values(payload.images),
        )
        if count == 0:
            raise HTTPException(400, "None of these images can be labelled")
        return await AutoLabelService._queue(connection, project_id, run_id)

    @staticmethod
    async def _queue(connection: AsyncConnection, project_id: int, run_id: UUID) -> AutoLabelRun:
        from app.tasks.auto_label import work_on_auto_label

        if not await commit_and_queue(connection, work_on_auto_label):
            await AutoLabelRepository.begin(connection, run_id)
            await AutoLabelRepository.end(
                connection, run_id, "failed", "The background worker could not be reached"
            )
            await connection.commit()
        return _as_run(await AutoLabelService._get(connection, project_id, run_id))

    @staticmethod
    async def list_runs(
        connection: AsyncConnection,
        project_id: int,
        search: str | None,
        model_name: str | None,
        person_id: UUID | None,
        limit: int,
        offset: int,
    ) -> dict:
        which = {"search": search, "model_name": model_name, "person_id": person_id}
        active, _ = await AutoLabelRepository.list_for_project(
            connection, project_id, is_active=True, **which
        )
        earlier, total = await AutoLabelRepository.list_for_project(
            connection, project_id, is_active=False, limit=limit, offset=offset, **which
        )
        return {
            "active": [_as_run(row) for row in active],
            "earlier": [_as_run(row) for row in earlier],
            "total_earlier": total,
            "models": await AutoLabelRepository.model_names(connection, project_id),
            "people": await AutoLabelRepository.starters(connection, project_id),
        }

    @staticmethod
    async def get(connection: AsyncConnection, project_id: int, run_id: UUID) -> AutoLabelRun:
        return _as_run(await AutoLabelService._get(connection, project_id, run_id))

    @staticmethod
    async def details(
        connection: AsyncConnection, project_id: int, run_id: UUID
    ) -> AutoLabelDetails:
        run = await AutoLabelService._get(connection, project_id, run_id)
        outcomes = await AutoLabelRepository.outcomes(connection, run_id)
        to_review, job_count = await AutoLabelRepository.jobs_to_review(
            connection, run_id, JOBS_SHOWN
        )
        sums = {
            state: sum(row[state] for row in outcomes)
            for state in ("accepted", "corrected", "rejected", "open", "right")
        }
        return AutoLabelDetails(
            **sums,
            labels=[{**row, "decided": row["suggested"] - row["open"]} for row in outcomes],
            jobs=to_review,
            job_count=job_count,
            failures=await AutoLabelRepository.failures(connection, run_id, FAILURES_SHOWN),
            choice=run["settings"]["images"],
        )

    @staticmethod
    async def pictures(
        connection: AsyncConnection, project_id: int, run_ids: list[UUID], limit: int
    ) -> dict[UUID, list[PreviewPicture]]:
        """The last pictures of each run with what it suggests on them."""
        run_ids = await AutoLabelRepository.runs_of_project(connection, project_id, run_ids)
        rows = await AutoLabelRepository.pictures(connection, run_ids, limit)
        drawn: dict[tuple, dict] = defaultdict(lambda: {"bboxes": [], "polygons": []})
        image_ids = {row["id"] for row in rows}
        for shape in await AutoLabelRepository.largest_shapes(
            connection, run_ids, image_ids, SHAPES_SHOWN
        ):
            label = {key: shape[key] for key in ("label_color", "label_name", "confidence")}
            on = drawn[shape["run_id"], shape["image_id"]]
            if shape["polygon"]:
                on["polygons"].append({**label, "points": _thin(shape["polygon"])})
            else:
                corners = ("x_min", "y_min", "x_max", "y_max")
                on["bboxes"].append({**label, **{key: round(shape[key], 4) for key in corners}})
        pictures: dict[UUID, list[PreviewPicture]] = {run_id: [] for run_id in run_ids}
        for row in rows:
            shapes = drawn[row["run_id"], row["id"]]
            pictures[row["run_id"]].append(
                PreviewPicture(
                    **{key: row[key] for key in ("id", "filename", "width", "height")},
                    thumbnail_url=thumbnail_url(row["file_path"]),
                    annotation_summary={
                        "detection_count": len(shapes["bboxes"]),
                        "segmentation_count": len(shapes["polygons"]),
                        **shapes,
                    },
                )
            )
        return pictures

    @staticmethod
    async def stop(
        connection: AsyncConnection, project_id: int, run_id: UUID, user_id: UUID
    ) -> AutoLabelRun:
        await AutoLabelService._get(connection, project_id, run_id)
        if not await AutoLabelRepository.stop(connection, run_id, user_id):
            raise HTTPException(409, "This run is over already")
        return await AutoLabelService.get(connection, project_id, run_id)

    @staticmethod
    async def go_on(
        connection: AsyncConnection,
        project_id: int,
        run_id: UUID,
        user_id: UUID,
        retry_failed: bool,
    ) -> AutoLabelRun:
        await AutoLabelService._get(connection, project_id, run_id)
        if not await AutoLabelRepository.go_on(connection, run_id, user_id, retry_failed):
            raise HTTPException(409, "This run is in the line already, or has nothing left to do")
        return await AutoLabelService._queue(connection, project_id, run_id)

    @staticmethod
    async def remove_open(connection: AsyncConnection, project_id: int, run_id: UUID) -> int:
        """Take back the suggestions of a run that nobody has decided on."""
        run = await AutoLabelService._get(connection, project_id, run_id)
        if run["status"] in ("waiting", "running"):
            raise HTTPException(409, "Stop the run first")
        return len(await AutoLabelRepository.remove_open(connection, run_id))


def model_trouble(model: ModelBase, error: httpx.HTTPError) -> str:
    """How a model failed, in words for the user: neither where it runs nor what it said."""
    if isinstance(error, httpx.HTTPStatusError):
        return f"{model.name} answered with an error (HTTP {error.response.status_code})"
    if isinstance(error, httpx.TimeoutException):
        return f"{model.name} took too long to answer"
    return f"{model.name} does not answer"


def label_of_names(settings: dict, label_ids: set[UUID]) -> dict[str, UUID]:
    """The label each name gets, as far as the label still exists."""
    named = [NamedLabel(**item) for item in settings["names"]]
    return {item.name: item.label_id for item in named if item.label_id in label_ids}


async def labels_there(connection: AsyncConnection, project_id: int, settings: dict) -> set[UUID]:
    wanted = {UUID(item["label_id"]) for item in settings["names"]}
    return await AnnotationWriteRepository.labels_in_project(connection, project_id, wanted)
