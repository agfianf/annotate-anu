"""Models that follow the standard in `schemas/models/standard.py`: asking them about themselves and about pictures, and saying in words what is wrong when an answer does not follow it."""

import asyncio
import time
from collections.abc import Callable, Sequence
from io import BytesIO
from typing import Any, NamedTuple

import httpx
from PIL import Image
from pydantic import BaseModel, ValidationError

from app.helpers.errors import RefusalError
from app.helpers.images import upright_bytes
from app.helpers.logger import logger
from app.schemas.inference.response import (
    ClassificationResponse,
    ClassPrediction,
    InferenceResponse,
    MaskPolygon,
)
from app.schemas.models.base import ModelBase
from app.schemas.models.standard import (
    FoundObject,
    ModelInfo,
    ModelKind,
    Objects,
    Refused,
    Scores,
)

INFO_PATH = "/info"
PREDICT_PATH = "/predict"

#: Scores of one picture add up to 1, apart from rounding
SUM_TOLERANCE = 0.02
#: How far outside the picture a position may be, as a share of its longer side and at least in pixels. Models work on a smaller copy, where one pixel stands for several
EDGE_SHARE, EDGE_PIXELS = 0.01, 2.0


class ModelAnswerError(RefusalError):
    """The model answered, but not in a way that can be used. The message is for the user."""

    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.status_code = status_code


class PictureRefusedError(ModelAnswerError):
    """The model could not use this one picture, which says nothing about the others."""


def speaks_standard(model: ModelBase) -> bool:
    return (model.endpoint_config or {}).get("api_format") == "standard"


def info_of(model: ModelBase) -> ModelInfo | None:
    """What the model said about itself when it was last asked."""
    stored = (model.endpoint_config or {}).get("info") if speaks_standard(model) else None
    return ModelInfo(**stored) if stored else None


class Picture(NamedTuple):
    content: bytes
    width: int
    height: int
    media_type: str


def prepare(content: bytes) -> Picture:
    """The picture as people see it, without a note on how to turn it: some servers follow the note and others do not."""
    try:
        content = upright_bytes(content)
        with Image.open(BytesIO(content)) as img:
            # An MPO is a JPEG with a second photo inside
            kind = "JPEG" if img.format == "MPO" else img.format
            return Picture(content, *img.size, Image.MIME.get(kind, "image/jpeg"))
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        raise ModelAnswerError("The image could not be read", 400) from None


def _where(error: ValidationError) -> str:
    """The first thing that is wrong, as `objects.0.score: a score of 1.2 is not between 0 and 1`."""
    first = error.errors(include_url=False, include_context=False, include_input=False)[0]
    place = ".".join(str(part) for part in first["loc"])
    return f"{place}: {first['msg'].removeprefix('Value error, ')}"


def _unwrapped(response: httpx.Response) -> Any:
    try:
        body = response.json()
    except ValueError:
        return None
    return body["data"] if isinstance(body, dict) and "data" in body else body


class StandardModelService:
    """Ask a registered model that follows the standard."""

    def __init__(self, get_client: Callable[[], httpx.AsyncClient]):
        self._get_client = get_client

    async def find(
        self, model: ModelBase, content: bytes, threshold: float, only: Sequence[str] | None
    ) -> InferenceResponse:
        """The objects on one picture, those named in `only` if it names any."""
        (found,) = await self.predict(model, "objects", [content], threshold)
        if isinstance(found, ModelAnswerError):
            raise found
        if only:
            wanted = {name.lower() for name in only}
            keep = [i for i, label in enumerate(found.labels) if label.lower() in wanted]
            found = found.model_copy(
                update={
                    "num_objects": len(keep),
                    **{
                        name: [getattr(found, name)[i] for i in keep]
                        for name in ("boxes", "scores", "labels", "masks")
                        if getattr(found, name)
                    },
                }
            )
        return found

    async def classify(
        self, model: ModelBase, content: bytes, top_k: int
    ) -> ClassificationResponse:
        (sorted_as,) = await self.predict(model, "labels", [content])
        if isinstance(sorted_as, ModelAnswerError):
            raise sorted_as
        best = sorted_as.top_k_predictions[:top_k]
        return sorted_as.model_copy(update={"top_k_predictions": best})

    async def predict(
        self,
        model: ModelBase,
        kind: ModelKind,
        contents: Sequence[bytes],
        threshold: float | None = None,
    ) -> list[InferenceResponse | ClassificationResponse | ModelAnswerError]:
        """One entry for each picture, in the same order. An error in the place of a picture is about that picture alone; what is raised is about the whole request."""
        info = info_of(model)
        if info is None:
            raise ModelAnswerError(
                f"{model.name} has not said yet what it can do. Check its health first"
            )
        if info.kind != kind:
            can = "finds objects" if info.kind == "objects" else "sorts whole images"
            raise ModelAnswerError(f"{model.name} only {can}", 400)
        pictures = [await asyncio.to_thread(prepare, content) for content in contents]
        files = [
            ("image", (f"{i}.{it.media_type.rpartition('/')[2]}", it.content, it.media_type))
            for i, it in enumerate(pictures)
        ]
        fields = {} if kind == "labels" or threshold is None else {"threshold": str(threshold)}
        headers = {"Authorization": f"Bearer {model.auth_token}"} if model.auth_token else {}
        begun = time.monotonic()
        response = await self._get_client().post(
            f"{model.endpoint_url.rstrip('/')}{PREDICT_PATH}",
            files=files,
            data=fields,
            headers=headers,
        )
        if not response.is_success:
            logger.warning(f"Model {model.name} said {response.status_code}: {response.text[:500]}")
        response.raise_for_status()
        took_ms = (time.monotonic() - begun) * 1000 / len(pictures)

        body = _unwrapped(response)
        results = body.get("results") if isinstance(body, dict) else None
        if not isinstance(results, list):
            raise _wrong(model, "there is no list called results")
        if len(results) != len(pictures):
            raise _wrong(model, f"{len(results)} results for {len(pictures)} pictures")
        answers = []
        for entry, picture in zip(results, pictures):
            try:
                answers.append(_read(model, info, entry, picture, threshold, took_ms))
            except ModelAnswerError as error:
                answers.append(error)
        return answers


def _wrong(model: ModelBase, what: str) -> ModelAnswerError:
    return ModelAnswerError(f"The answer of {model.name} does not follow the standard: {what}")


def _read(
    model: ModelBase,
    info: ModelInfo,
    entry: Any,
    picture: Picture,
    threshold: float | None,
    took_ms: float,
) -> InferenceResponse | ClassificationResponse:
    def parsed[T: BaseModel](kind: type[T]) -> T:
        try:
            return kind.model_validate(entry)
        except ValidationError as error:
            raise _wrong(model, _where(error)) from None

    if isinstance(entry, dict) and entry.get("error") is not None:
        said = parsed(Refused).error.strip()[:200]
        raise PictureRefusedError(f"{model.name} could not use this picture: {said}", 422)
    if info.kind == "labels":
        return _sorted_as(model, info, parsed(Scores).scores, took_ms)
    return _found(model, info, parsed(Objects).objects, picture, threshold, took_ms)


def _sorted_as(
    model: ModelBase, info: ModelInfo, scores: dict[str, float], took_ms: float
) -> ClassificationResponse:
    if unknown := scores.keys() - set(info.labels):
        raise _wrong(model, f"the label '{min(unknown)}' is not in its list")
    if missing := set(info.labels) - scores.keys():
        raise _wrong(model, f"there is no score for the label '{min(missing)}'")
    total = sum(scores.values())
    if abs(total - 1) > SUM_TOLERANCE:
        raise _wrong(model, f"the scores add up to {total:.2f} instead of 1")
    ranked = sorted(scores.items(), key=lambda item: -item[1])
    return ClassificationResponse(
        predicted_class=ranked[0][0],
        confidence=ranked[0][1],
        top_k_predictions=[ClassPrediction(class_name=n, probability=p) for n, p in ranked],
        class_probabilities=scores,
        processing_time_ms=took_ms,
        model_id=model.id,
    )


def _found(
    model: ModelBase,
    info: ModelInfo,
    objects: list[FoundObject],
    picture: Picture,
    threshold: float | None,
    took_ms: float,
) -> InferenceResponse:
    slack = max(EDGE_PIXELS, EDGE_SHARE * max(picture.width, picture.height))
    labels = set(info.labels)

    def inside(x: float, y: float) -> list[float]:
        if not (-slack <= x <= picture.width + slack and -slack <= y <= picture.height + slack):
            size = f"{picture.width} by {picture.height}"
            raise _wrong(model, f"the position {x:g}, {y:g} is outside the picture of {size}")
        return [min(max(x, 0.0), picture.width), min(max(y, 0.0), picture.height)]

    boxes, scores, names, outlines = [], [], [], []
    for it in objects:
        if it.label not in labels:
            raise _wrong(model, f"the label '{it.label[:100]}' is not in its list")
        x1, y1, x2, y2 = it.box
        if x2 < x1 or y2 < y1:
            raise _wrong(model, "the second corner of a box comes before the first")
        box = [*inside(x1, y1), *inside(x2, y2)]
        outline = [inside(x, y) for x, y in it.polygon] if it.polygon else None
        if threshold is not None and it.score < threshold:
            continue
        boxes.append(box)
        scores.append(it.score)
        names.append(it.label)
        outlines.append(outline)

    masks = []
    if info.outlines or any(outlines):
        # Who asks for outlines would lose an object without one, so its box stands in
        masks = [_mask(outline or _corners(box)) for outline, box in zip(outlines, boxes)]
    return InferenceResponse(
        num_objects=len(boxes),
        boxes=boxes,
        scores=scores,
        masks=masks,
        labels=names,
        processing_time_ms=took_ms,
    )


def _corners(box: list[float]) -> list[list[float]]:
    x1, y1, x2, y2 = box
    return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]


def _mask(outline: list[list[float]]) -> MaskPolygon:
    pairs = zip(outline, [*outline[1:], outline[0]])
    area = abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in pairs)) / 2
    return MaskPolygon(polygons=[outline], area=area)


async def read_info(
    client: httpx.AsyncClient, endpoint_url: str, auth_token: str | None, seconds: float
) -> ModelInfo:
    """Ask a model about itself. Raises ModelAnswerError with a sentence for the user when that gives nothing."""
    headers = {"Authorization": f"Bearer {auth_token}"} if auth_token else {}
    try:
        response = await client.get(
            f"{endpoint_url.rstrip('/')}{INFO_PATH}", headers=headers, timeout=seconds
        )
    except httpx.TimeoutException:
        raise ModelAnswerError("The model took too long to answer") from None
    except httpx.HTTPError as error:
        logger.warning(f"Asking {endpoint_url} about itself failed: {error}")
        raise ModelAnswerError("The model could not be reached") from None
    if not response.is_success:
        said = {
            401: "The model refused the access token",
            403: "The model refused the access token",
            404: "There is no /info at this address, so the model does not follow the standard",
            503: "The model is not loaded",
        }
        fallback = f"The model answered with HTTP {response.status_code}"
        raise ModelAnswerError(said.get(response.status_code, fallback))
    body = _unwrapped(response)
    if not isinstance(body, dict):
        raise ModelAnswerError("What the model says about itself is not a JSON object")
    try:
        return ModelInfo.model_validate(body)
    except ValidationError as error:
        raise ModelAnswerError(
            f"What the model says about itself does not follow the standard: {_where(error)}"
        ) from None
