"""Suggestions: what SAM3, other models and the agent itself find on images, and what a person decides about it."""

import asyncio
import io
import json
import re
import secrets
import time
from collections import Counter, OrderedDict
from collections.abc import Awaitable, Callable, Iterable, Sequence
from dataclasses import dataclass
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4, uuid5

import anyio
import httpx
from mcp.server.mcpserver import Context, Elicit, Resolve
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import CallToolResult
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..client import Api, ApiError, ids
from ..geometry import Box, Share, box_of, model_shapes, outline_area
from ..lookups import JobImage, Labels, as_job_image, find_image, job_images, job_of, pick
from ..pictures import AT_ONCE, job_picture_bytes
from ..pictures import percent as percent_of
from ..render import Mark, Tile, contact_sheet, draw_large, image_content, open_image
from ..toolkit import (
    Answer,
    ApiDep,
    Confirmation,
    ConfirmFlag,
    Toolset,
    ask_user,
    check_unchanged,
    quoted,
    require,
    with_pictures,
)

toolset = Toolset("suggestions")

SAM3 = "sam3"
#: As the web app calls it, so that a job shows one SAM3 and not two.
SAM3_NAME = "SAM3 (Built-in)"

#: What SAM3 takes (`MAX_IMAGE_DIMENSION` and `MAX_IMAGE_SIZE_MB` of api-inference).
MAX_SIDE = 4096
MAX_BYTES = 10 * 1024 * 1024
ORIENTATION = 0x0112

#: Suggestions that api-core takes at once.
MAX_ITEMS = 2000
#: Objects listed one by one. The picture and the counts have all of them.
LISTED = 25
#: With more marks than this, their names would cover the picture, and the numbers have to do.
NAMED = 15
#: As api-core tells whether two shapes mark the same object (`services/prediction.py`).
SAME_BOX = 0.85
SAME_AREA = 0.8
#: A box drawn by an agent is rough, but it has to mean the object that was found.
MEANT_BOX = 0.4

#: What a model answers side by side, one of each for every object.
PARALLEL = ("boxes", "scores", "masks")

#: Side of one crop on the sheet of view_suggestions, in pixels.
TILE = 256

#: Seconds after which no further image is begun, because many clients give up on a tool after a minute.
BUDGET = 45
#: Images that may fail one after the other before the rest is left alone.
FAILURES_IN_A_ROW = 3
#: Up to so many images are looked at one by one when only that gives the exact number.
COUNTABLE = 60
#: Many suggestions at once take api-core a while.
DECIDING = 300

JobId = Annotated[int, Field(ge=1)]
JobOfImage = Annotated[
    int | None, Field(description="Only needed when the image is in several jobs")
]
Prompts = Annotated[
    Annotated[list[str], Field(min_length=1, max_length=20)]
    | Annotated[dict[str, str], Field(min_length=1, max_length=20)],
    Field(
        description='What to look for, one kind of thing each. A list of label names, or words with the label they stand for: {"delivery van": "Car"}. Short nouns work best'
    ),
]
Threshold = Annotated[
    float, Field(ge=0.05, le=1, description="Least confidence. Lower finds more, and more wrongly")
]
AsBoxes = Annotated[bool, Field(description="Boxes instead of outlines")]
LabelNames = Annotated[
    list[str] | None, Field(min_length=1, description="Only these labels, by name or id")
]
Cursor = Annotated[
    str | None, Field(description="next_cursor of the call before, with the other arguments kept")
]
MaxImages = Annotated[int, Field(ge=1, le=100, description="Images in this call")]


# --- Asking a model ---


@dataclass
class Sent:
    """A picture as a model gets it. Its answer is in pixels of this size."""

    data: bytes
    width: int
    height: int
    mime: str


def for_model(data: bytes) -> Sent:
    """The file as it is when any model can read it, otherwise upright and small enough. Not every model reads the note that a photo is stored on its side."""
    try:
        with Image.open(io.BytesIO(data)) as image:
            width, height = image.size
            mime = Image.MIME.get(image.format or "", "")
            is_upright = image.getexif().get(ORIENTATION, 1) == 1
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise ToolError("This file is not a picture that a model can read") from error
    is_plain = mime in ("image/jpeg", "image/png", "image/webp")
    if is_plain and is_upright and max(width, height) <= MAX_SIDE and len(data) <= MAX_BYTES:
        return Sent(data, width, height, mime)
    picture = open_image(data)
    for side in (MAX_SIDE, 3072, 2048):
        picture.thumbnail((side, side), Image.Resampling.LANCZOS)
        buffer = io.BytesIO()
        picture.save(buffer, "JPEG", quality=95)
        if buffer.tell() <= MAX_BYTES:
            break
    return Sent(buffer.getvalue(), *picture.size, "image/jpeg")


@dataclass
class Found:
    """An object on an image. Without a label it can be shown, but not stored."""

    shape: dict[str, Any]
    name: str
    label: dict[str, Any] | None


def _overlap(a: Sequence[float], b: Sequence[float]) -> float:
    width, height = min(a[2], b[2]) - max(a[0], b[0]), min(a[3], b[3]) - max(a[1], b[1])
    if width <= 0 or height <= 0:
        return 0
    both = width * height
    return both / (sum((x2 - x1) * (y2 - y1) for x1, y1, x2, y2 in (a, b)) - both)


def _is_twin(a: Found, b: Found) -> bool:
    if a.name != b.name or _overlap(box_of(a.shape), box_of(b.shape)) < SAME_BOX:
        return False
    outlines = [shape.get("polygon") for shape in (a.shape, b.shape)]
    if not all(outlines):
        return not any(outlines)
    smaller, larger = sorted(outline_area(outline) for outline in outlines)
    return smaller >= SAME_AREA * larger


def _tidy(found: Iterable[Found]) -> list[Found]:
    """The surest first. What two prompts found for one label is kept once, because api-core only compares with what it has stored already."""
    kept: list[Found] = []
    for one in sorted(found, key=lambda one: -(one.shape.get("confidence") or 0)):
        x_min, y_min, x_max, y_max = box_of(one.shape)
        if x_max > x_min and y_max > y_min and not any(_is_twin(one, other) for other in kept):
            kept.append(one)
    return kept


def _shapes(answer: dict[str, Any], sent: Sent, as_boxes: bool) -> list[dict[str, Any]]:
    if as_boxes and answer.get("boxes"):
        answer = {**answer, "masks": []}
    return list(model_shapes(answer, sent.width, sent.height))


Wanted = dict[str, dict[str, Any] | None]


def wanted_labels(
    prompts: list[str] | dict[str, str], labels: Labels, needs_labels: bool
) -> Wanted:
    """Each prompt with its label, or with none when it is only for looking."""
    wanted: Wanted = {}
    pairs = prompts.items() if isinstance(prompts, dict) else [(name, None) for name in prompts]
    for words, name in pairs:
        words = words.strip()
        if not words:
            raise ToolError("A prompt is empty")
        try:
            wanted[words] = labels.find(name or words)
        except ToolError as error:
            if name:
                raise
            if needs_labels:
                raise ToolError(
                    f'{error}. Say which label it stands for, as in {{"{words}": "…"}}, or add it with save_labels'
                ) from error
            wanted[words] = None
    return wanted


async def _ask_sam3(
    api: Api, sent: Sent, wanted: Wanted, threshold: float, as_boxes: bool
) -> list[Found]:
    """SAM3 takes a prompt as the description of one kind of thing, so it is asked once for each."""
    found = []
    for words, label in wanted.items():
        answer = await api.sam3("text", sent.data, {"text_prompt": words, "threshold": threshold})
        name = label["name"] if label else words
        found += [Found(shape, name, label) for shape in _shapes(answer, sent, as_boxes)]
    return _tidy(found)


def _question(wanted: Wanted, threshold: float) -> dict[str, Any]:
    """What a run remembers. `prompt` and `threshold` are what the web app keeps too."""
    return {
        "prompt": ", ".join(wanted),
        "threshold": threshold,
        "labels": {words: label["name"] for words, label in wanted.items() if label},
    }


# --- Storing what was found ---


def _run(run_id: UUID, model_id: str, model_name: str, settings: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(run_id),
        "model_id": model_id,
        "model_name": model_name[:255],
        "settings": settings,
    }


@dataclass
class Stored:
    new: list[dict[str, Any]]
    known: int = 0
    rejected_before: int = 0


async def _store(api: Api, image_id: UUID, run: dict[str, Any], found: Sequence[Found]) -> Stored:
    stored = Stored([])
    items = [{**one.shape, "label_id": one.label["id"]} for one in found if one.label]
    for start in range(0, len(items), MAX_ITEMS):
        answer = await api.post(
            f"/images/{image_id}/predictions",
            {"run": run, "items": items[start : start + MAX_ITEMS]},
        )
        stored.new += answer["predictions"]
        stored.known += answer["known"]
        stored.rejected_before += answer["rejected_before"]
    return stored


def _check_allowed(allowed: list[str] | None, model_id: str, name: str) -> None:
    """None and an empty list both mean every model, as in the web app."""
    if allowed and model_id not in allowed:
        raise ToolError(
            f"This project does not allow {name}. list_models with its project_id shows which it does"
        )


async def _check_open(api: Api, job: dict[str, Any]) -> None:
    """Refuse before any work is done, not on every image: api-core takes suggestions and decisions from annotators, and once a job is approved only from maintainers."""
    role = (await api.get(f"/projects/{job['project_id']}"))["user_role"]
    if role == "viewer":
        raise ToolError("You are a viewer of this project, which may not change suggestions")
    if job["status"] == "approved" and role not in ("owner", "maintainer"):
        raise ToolError(
            f"Job {job['id']} is approved and therefore closed. A maintainer can reopen it"
        )


# --- One image ---


Histogram = Annotated[
    dict[str, int], Field(description="How many per confidence in percent, empty steps left out")
]


def _histogram(by_percent: list[int]) -> dict[str, int]:
    steps = {
        f"{low}-{100 if low == 90 else low + 9}": sum(
            by_percent[low : 101 if low == 90 else low + 10]
        )
        for low in range(90, -1, -10)
    }
    return {step: count for step, count in steps.items() if count}


class FoundObject(BaseModel):
    number: int = Field(description="As on the picture")
    label: str
    percent: int | None = Field(description="Confidence")
    box: list[float] = Field(description="x_min, y_min, x_max, y_max")


class FoundObjects(BaseModel):
    image_id: UUID = Field(description="Its id in the job")
    job_id: int
    found: int
    by_label: dict[str, int]
    by_percent: Histogram
    objects: list[FoundObject]
    not_listed: int = Field(description=f"Drawn, but not in objects, which has the surest {LISTED}")
    saved: bool = Field(description="False: nothing was stored, this was only a look")
    new: int | None = Field(None, description="Suggestions that are new on the image")
    known: int | None = Field(
        None, description="Not stored: there already, as a label or an open suggestion"
    )
    rejected_before: int | None = Field(
        None, description="Not stored: somebody rejected them on this image"
    )


async def _show(
    api: Api, image: JobImage, picture: Image.Image, found: Sequence[Found], stored: Stored | None
) -> CallToolResult:
    marks = [
        Mark(
            one.shape,
            f"{n} {one.name}" if len(found) <= NAMED else str(n),
            one.label["color"] if one.label else "#E11D48",
            dashed=True,
        )
        for n, one in enumerate(found, 1)
    ]
    percents = Counter(at for one in found if (at := percent_of(one.shape)) is not None)
    drawn = await asyncio.to_thread(draw_large, picture, marks, api.settings.max_image_side)
    answer = FoundObjects(
        image_id=image.id,
        job_id=image.job_id,
        found=len(found),
        by_label=dict(Counter(one.name for one in found)),
        by_percent=_histogram([percents[at] for at in range(101)]),
        objects=[
            FoundObject(
                number=n,
                label=one.name,
                percent=percent_of(one.shape),
                box=[round(at, 3) for at in box_of(one.shape)],
            )
            for n, one in enumerate(found[:LISTED], 1)
        ],
        not_listed=max(len(found) - LISTED, 0),
        saved=stored is not None,
        new=len(stored.new) if stored else None,
        known=stored.known if stored else None,
        rejected_before=stored.rejected_before if stored else None,
    )
    return with_pictures(answer, image_content(drawn))


async def _open(
    api: Api, image_id: UUID, job_id: int | None, model: tuple[str, str] | None, save: bool
) -> tuple[JobImage, Labels, bytes]:
    """The image, its labels and its file, once it is clear that the model may be used and the result be stored."""
    image = await find_image(api, image_id, job_id)
    job = await job_of(api, image.job_id)
    if model:
        _check_allowed(job.get("allowed_model_ids"), *model)
    if save:
        await _check_open(api, job)
    return image, Labels(job["labels"]), await job_picture_bytes(api, image)


class Example(Box):
    is_like: bool = Field(True, description="False for a thing that should not be found")


SaveFlag = Annotated[bool, Field(description="Store what is found as suggestions")]


@toolset.tool("Find objects on an image", "write", idempotent=True)
async def find_objects(
    api: ApiDep,
    image_id: UUID,
    prompts: Prompts | None = None,
    examples: Annotated[
        list[Example] | None,
        Field(
            min_length=1,
            max_length=20,
            description="Instead of prompts: boxes around things on this image, to find all that look like them",
        ),
    ] = None,
    label: Annotated[str | None, Field(description="The label for what examples find")] = None,
    threshold: Threshold = 0.5,
    save: SaveFlag = False,
    as_boxes: AsBoxes = False,
    job_id: JobOfImage = None,
) -> Annotated[CallToolResult, FoundObjects]:
    """Have SAM3 find every object of some kinds on one image, by words or by examples, and look at the result. Try prompts here before auto_label_job; for one single object use outline_object."""
    if (prompts is None) == (examples is None):
        raise ToolError("Give either prompts or examples")
    if examples and not any(example.is_like for example in examples):
        raise ToolError("At least one example has to show what to look for")
    if examples and save and not label:
        raise ToolError("Say with label what the examples show, so that it can be saved")
    image, labels, data = await _open(api, image_id, job_id, (SAM3, SAM3_NAME), save)
    if prompts:
        wanted = wanted_labels(prompts, labels, needs_labels=save)
        sent, picture = await _prepare(data)
        found = await _ask_sam3(api, sent, wanted, threshold, as_boxes)
        settings = _question(wanted, threshold)
    else:
        row = labels.find(label) if label else None
        sent, picture = await _prepare(data)
        found = await _ask_with_boxes(api, sent, examples or [], row, threshold, as_boxes)
        settings = {"prompt": "boxes", "threshold": threshold}
    stored = None
    if save:
        stored = await _store(api, image.id, _run(uuid4(), SAM3, SAM3_NAME, settings), found)
    return await _show(api, image, picture, found, stored)


async def _prepare(data: bytes) -> tuple[Sent, Image.Image]:
    """For the model and for showing."""
    return await asyncio.gather(
        asyncio.to_thread(for_model, data), asyncio.to_thread(open_image, data)
    )


async def _ask_with_boxes(
    api: Api,
    sent: Sent,
    boxes: Sequence[Example],
    label: dict[str, Any] | None,
    threshold: float,
    as_boxes: bool,
) -> list[Found]:
    pixels = [[*box.pixels(sent.width, sent.height), int(box.is_like)] for box in boxes]
    answer = await api.sam3(
        "bbox", sent.data, {"bounding_boxes": json.dumps(pixels), "threshold": threshold}
    )
    name = label["name"] if label else "object"
    return _tidy(Found(shape, name, label) for shape in _shapes(answer, sent, as_boxes))


class Point(BaseModel):
    model_config = ConfigDict(extra="forbid")

    x: Share
    y: Share
    is_on_object: bool = Field(
        True, description="False for a place that was wrongly taken for a part of the object"
    )


@toolset.tool("Outline one object", "write", idempotent=True)
async def outline_object(
    api: ApiDep,
    image_id: UUID,
    points: Annotated[
        list[Point] | None, Field(min_length=1, max_length=20, description="Places on the object")
    ] = None,
    box: Annotated[Box | None, Field(description="Instead of points: roughly around it")] = None,
    label: Annotated[str | None, Field(description="Needed to save")] = None,
    save: SaveFlag = False,
    as_boxes: AsBoxes = False,
    job_id: JobOfImage = None,
) -> Annotated[CallToolResult, FoundObjects]:
    """Have SAM3 draw the exact outline of the one object at some points or in a rough box. Add points to correct the outline."""
    if (points is None) == (box is None):
        raise ToolError("Give either points or a box")
    if points and not any(point.is_on_object for point in points):
        raise ToolError("At least one point has to be on the object")
    if save and not label:
        raise ToolError("Say with label what it is, so that it can be saved")
    image, labels, data = await _open(api, image_id, job_id, (SAM3, SAM3_NAME), save)
    row = labels.find(label) if label else None
    sent, picture = await _prepare(data)
    if box:
        # SAM3 finds everything like the content of a box, of which only the content itself is wanted
        example = Example(**box.model_dump())
        alike = await _ask_with_boxes(api, sent, [example], row, 0.3, as_boxes)
        rough = (box.x_min, box.y_min, box.x_max, box.y_max)
        closest = max(alike, key=lambda one: _overlap(box_of(one.shape), rough), default=None)
        fits = closest and _overlap(box_of(closest.shape), rough) >= MEANT_BOX
        found = [closest] if closest and fits else []
    else:
        answer = await api.sam3(
            "point",
            sent.data,
            {
                "points": json.dumps([[p.x * sent.width, p.y * sent.height] for p in points or []]),
                "point_labels": json.dumps([int(p.is_on_object) for p in points or []]),
            },
        )
        name = row["name"] if row else "object"
        found = _tidy(Found(shape, name, row) for shape in _shapes(answer, sent, as_boxes))
    stored = None
    if save:
        run = _run(uuid4(), SAM3, SAM3_NAME, {"prompt": "box" if box else "points"})
        stored = await _store(api, image.id, run, found)
    return await _show(api, image, picture, found, stored)


class SeenObject(BaseModel):
    """Something you see on the image: a box, or an outline with a polygon."""

    model_config = ConfigDict(extra="forbid")

    label: str = Field(description="Name or id of a label of the project")
    box: Box | None = None
    polygon: list[Annotated[list[Share], Field(min_length=2, max_length=2)]] | None = Field(
        None, min_length=3, max_length=500, description="Corners as [x, y]"
    )
    confidence: Share | None = Field(None, description="How sure you are, honestly")

    @model_validator(mode="after")
    def _is_one_shape(self) -> "SeenObject":
        if (self.box is None) == (self.polygon is None):
            raise ValueError("Give either a box or a polygon")
        if self.polygon and outline_area(self.polygon) == 0:
            raise ValueError("This polygon covers nothing")
        return self


@toolset.tool("Suggest what you see", "write", idempotent=True)
async def suggest_annotations(
    api: ApiDep,
    image_id: UUID,
    items: Annotated[list[SeenObject], Field(min_length=1, max_length=200)],
    model_name: Annotated[
        str, Field(min_length=1, max_length=100, description="Your own name and version")
    ],
    job_id: JobOfImage = None,
) -> Annotated[CallToolResult, FoundObjects]:
    """Store what you yourself see on an image as suggestions, for a person to decide about. Check on the picture that comes back whether your shapes are in the right places; outline_object gives exact outlines."""
    image, labels, data = await _open(api, image_id, job_id, None, save=True)
    found = []
    for item in items:
        row = labels.find(item.label)
        shape = item.box.model_dump() if item.box else {"polygon": item.polygon}
        found.append(Found({**shape, "confidence": item.confidence}, row["name"], row))
    slug = re.sub(r"[^a-z0-9.]+", "-", model_name.lower()).strip("-") or "unnamed"
    run = _run(uuid4(), f"agent-{slug}"[:64], model_name, {"prompt": "seen by the agent"})
    found = _tidy(found)
    stored = await _store(api, image.id, run, found)
    return await _show(api, image, await asyncio.to_thread(open_image, data), found, stored)


# --- Many images ---


class FailedImage(BaseModel):
    image_id: UUID
    filename: str
    reason: str


class LabelledImages(BaseModel):
    job_id: int
    images_done: int
    images_left: int
    next_cursor: str | None = Field(description="To go on with the images left")
    stopped: str | None = Field(None, description="Why it ended before max_images")
    new: int = Field(description="Suggestions stored")
    new_by_label: dict[str, int]
    known: int = Field(description="Were there already, as labels or open suggestions")
    rejected_before: int = Field(description="Somebody rejected them before")
    images_without_objects: int
    failed: list[FailedImage] = Field(description="Not done, and not tried again by next_cursor")
    skipped_classes: dict[str, int] | None = Field(
        None, description="What the model found that has no label, and how often"
    )


#: Refusals that every other image would get as well: signed out, no right, job closed, too many requests, service away.
HOPELESS = {401, 403, 409, 429, 503}


def _concerns_all(error: ToolError) -> bool:
    if isinstance(error, ApiError):
        return error.status in HOPELESS
    cause = error.__cause__
    return isinstance(cause, httpx.HTTPError) and not isinstance(cause, httpx.TimeoutException)


def _read_cursor(cursor: str | None) -> tuple[UUID, UUID | None]:
    """The seed of the run id, and the image to go on after."""
    if cursor is None:
        return uuid4(), None
    try:
        seed, _, after = cursor.partition(".")
        return UUID(seed), UUID(after)
    except ValueError as error:
        raise ToolError("This is not a cursor. Give next_cursor as it came") from error


async def _in_job(api: Api, job_id: int, wanted: Sequence[UUID]) -> list[dict[str, Any]]:
    """These images of a job, by either of their ids."""
    left = set(ids(wanted))
    rows = []
    async for row in job_images(api, job_id):
        if match := left & {str(row["id"]), str(row.get("shared_image_id"))}:
            left -= match
            rows.append(row)
        if not left:
            return rows
    raise ToolError(f"Not in job {job_id}: {', '.join(sorted(left)[:10])}")


async def _label_images(
    ctx: Context,
    api: Api,
    job: dict[str, Any],
    ask: Callable[[Sent], Awaitable[list[Found]]],
    model: tuple[str, str],
    settings: dict[str, Any],
    only_unannotated: bool,
    max_images: int,
    cursor: str | None,
    image_ids: Sequence[UUID] | None = None,
) -> LabelledImages:
    """Ask a model about one image after the other and store each answer at once, so that nothing is lost when it ends early."""
    seed, after = _read_cursor(cursor)
    if image_ids:
        rows = await _in_job(api, job["id"], image_ids)
    else:
        rows = [row async for row in job_images(api, job["id"])]
    if after:
        # Looked up in the whole job, because the image may have got labels since
        places = [place for place, row in enumerate(rows) if row["id"] == str(after)]
        if not places:
            raise ToolError("The image that this cursor goes on after is not among these")
        rows = rows[places[0] + 1 :]
    if only_unannotated and not image_ids:
        rows = [row for row in rows if not row["is_annotated"]]
    queue = [as_job_image(row, job["project_id"]) for row in rows]
    batch = queue[:max_images]

    # One run for one question: the same through all calls that a cursor connects, another one when the question changes
    question = json.dumps([job["id"], model[0], settings], sort_keys=True)
    run = _run(uuid5(seed, question), *model, settings)
    names = Labels(job["labels"])
    done = LabelledImages(
        job_id=job["id"],
        images_done=0,
        images_left=len(queue),
        next_cursor=None,
        new=0,
        new_by_label={},
        known=0,
        rejected_before=0,
        images_without_objects=0,
        failed=[],
    )
    new: Counter[str] = Counter()
    began, tried, in_a_row = time.monotonic(), 0, 0
    for image in batch:
        if tried and time.monotonic() - began > BUDGET:
            done.stopped = "The time for one call is over"
            break
        try:
            data = await job_picture_bytes(api, image)
            found = await ask(await asyncio.to_thread(for_model, data))
            stored = await _store(api, image.id, run, found)
        except ToolError as error:
            if _concerns_all(error):
                if not tried:
                    raise
                done.stopped = str(error)
                break
            done.failed.append(
                FailedImage(image_id=image.id, filename=image.filename, reason=str(error)[:300])
            )
            in_a_row += 1
            said = "failed"
        else:
            in_a_row = 0
            done.images_done += 1
            done.images_without_objects += not found
            done.known += stored.known
            done.rejected_before += stored.rejected_before
            here = Counter(names.name_of(row["label_id"]) for row in stored.new)
            new += here
            said = ", ".join(f"{count} {name}" for name, count in here.most_common()) or "none new"
        tried += 1
        await ctx.report_progress(tried, len(batch), f"{image.filename}: {said}")
        if in_a_row == FAILURES_IN_A_ROW and tried < len(batch):
            done.stopped = f"{FAILURES_IN_A_ROW} images in a row failed"
            break
    done.new, done.new_by_label = new.total(), dict(new.most_common())
    done.images_left = len(queue) - tried
    if tried and done.images_left:
        done.next_cursor = f"{seed.hex}.{queue[tried - 1].id.hex}"
    return done


@toolset.tool("Label a job with SAM3", "write", idempotent=True)
async def auto_label_job(
    ctx: Context,
    api: ApiDep,
    job_id: JobId,
    prompts: Prompts,
    threshold: Threshold = 0.5,
    only_unannotated: Annotated[bool, Field(description="Leave out images with labels")] = True,
    as_boxes: AsBoxes = False,
    max_images: MaxImages = 20,
    cursor: Cursor = None,
) -> LabelledImages:
    """Have SAM3 look for objects on the images of a job and store them as suggestions. Try the prompts with find_objects on an image or two first, and go on with next_cursor until it is null. Then see get_suggestions. For many images of a project, maintainers have start_auto_label_run."""
    job = await job_of(api, job_id)
    _check_allowed(job.get("allowed_model_ids"), SAM3, SAM3_NAME)
    await _check_open(api, job)
    wanted = wanted_labels(prompts, Labels(job["labels"]), needs_labels=True)

    async def ask(sent: Sent) -> list[Found]:
        return await _ask_sam3(api, sent, wanted, threshold, as_boxes)

    settings = _question(wanted, threshold)
    return await _label_images(
        ctx,
        api,
        job,
        ask,
        (SAM3, SAM3_NAME),
        settings,
        only_unannotated,
        max_images,
        cursor,
    )


# --- Models of the registry ---


Skill = Literal["find_by_words", "find_by_examples", "outline_by_points", "find_its_classes"]


class Model(BaseModel):
    id: str
    name: str
    description: str | None
    can: list[Skill]
    use: str | None = Field(description="The tools that run it. Null: only the web app can")
    classes: list[str] = Field(description="What it knows by name, the first 100")
    class_count: int
    healthy: bool = Field(description="At its last check")
    allowed: bool | None = Field(description="In the project that was asked about")


class ModelList(BaseModel):
    models: list[Model]


def _skills(model: dict[str, Any]) -> list[Skill]:
    can = model["capabilities"]
    if can is None:
        return ["find_its_classes"]  # As the web app takes it
    has: dict[Skill, bool] = {
        "find_by_words": can["supports_text_prompt"],
        "find_its_classes": can["supports_auto_detect"],
    }
    return [skill for skill, is_there in has.items() if is_there]


def _is_moondream(model: dict[str, Any]) -> bool:
    """Moondream has an API of its own (`detectProvider` in the web app goes by the same signs)."""
    if model["api_format"] in ("openai_chat", "standard"):
        return False
    own = ("query", "detect", "segment", "ocr", "caption", "point")
    can = model["capabilities"] or {}
    return "moondream" in model["endpoint_url"] or any(can.get(f"supports_{it}") for it in own)


async def registered_models(api: Api) -> list[dict[str, Any]]:
    return [row for row in (await api.get("/models"))["models"] if row["is_active"]]


@toolset.tool("List the models", "read")
async def list_models(
    api: ApiDep,
    project_id: Annotated[int | None, Field(description="To see which of them it allows")] = None,
) -> ModelList:
    """SAM3 and the registered models: what each can do, which tool runs it, and whether it is healthy."""

    async def allowed_ones() -> list[str] | None:
        if project_id is None:
            return None
        return (await api.get(f"/projects/{project_id}"))["allowed_model_ids"]

    registered, health, allowed = await asyncio.gather(
        registered_models(api),
        api.health(f"{api.settings.sam3_url}/api/v1/sam3/health"),
        allowed_ones(),
    )

    def is_allowed(model_id: str) -> bool | None:
        return None if project_id is None else not allowed or model_id in allowed

    models = [
        Model(
            id=SAM3,
            name=SAM3_NAME,
            description="Finds and outlines anything that can be described or shown",
            can=["find_by_words", "find_by_examples", "outline_by_points"],
            use="find_objects, outline_object, auto_label_job, start_auto_label_run",
            classes=[],
            class_count=0,
            healthy=health.get("status") == "healthy",
            allowed=is_allowed(SAM3),
        )
    ]
    for row in registered:
        can = [] if _is_moondream(row) else _skills(row)
        classes = (row["capabilities"] or {}).get("classes") or []
        models.append(
            Model(
                id=row["id"],
                name=row["name"],
                description=(row["description"] or "")[:200] or None,
                can=can,
                use="run_model" if can else None,
                classes=classes[:100],
                class_count=len(classes),
                healthy=row["is_healthy"],
                allowed=is_allowed(row["id"]),
            )
        )
    return ModelList(models=models)


ClassMap = dict[str, dict[str, Any] | None]


def _class_map(known: list[str], given: dict[str, str | None], labels: Labels) -> ClassMap:
    """The label of each class of a model, by class in lower case. None is a class to skip."""
    by_name = {row["name"].strip().casefold(): row for row in labels.rows}
    mapping: ClassMap = dict(by_name)
    names = {name.strip().casefold() for name in known}
    for name, label in given.items():
        if names and name.strip().casefold() not in names:
            raise ToolError(f"The model has no class {name!r}. It has: {', '.join(known[:60])}")
        mapping[name.strip().casefold()] = labels.find(label) if label else None
    if names and not any(mapping.get(name) for name in names):
        raise ToolError(
            f"No class of the model is also a label. Say with classes which label each stands for. It has: {', '.join(known[:60])}"
        )
    return mapping


@toolset.tool("Run a registered model", "write", idempotent=True)
async def run_model(
    ctx: Context,
    api: ApiDep,
    model: Annotated[str, Field(description="Name or id from list_models")],
    job_id: JobId,
    image_ids: Annotated[
        list[UUID] | None,
        Field(min_length=1, max_length=100, description="Only these images of the job"),
    ] = None,
    classes: Annotated[
        dict[str, str | None] | None,
        Field(
            description='Labels for classes of the model, such as {"truck": "Car"}; null skips a class. The others get the label of the same name, or are skipped'
        ),
    ] = None,
    prompts: Annotated[
        Prompts | None, Field(description="For a model that finds by words, as in find_objects")
    ] = None,
    label: Annotated[
        str | None, Field(description="For what a model finds without naming it")
    ] = None,
    threshold: Threshold = 0.5,
    only_unannotated: Annotated[
        bool, Field(description="Leave out images with labels, unless image_ids names them")
    ] = True,
    as_boxes: AsBoxes = False,
    max_images: MaxImages = 20,
    cursor: Cursor = None,
) -> LabelledImages:
    """Run a registered model on images of a job and store what it finds as suggestions. For SAM3 use auto_label_job."""
    if model.strip().casefold() in (SAM3, SAM3_NAME.casefold()):
        raise ToolError("SAM3 is run with auto_label_job, or with find_objects on one image")
    job, rows = await asyncio.gather(job_of(api, job_id), registered_models(api))
    row = pick("model", model, rows)
    _check_allowed(job.get("allowed_model_ids"), row["id"], row["name"])
    await _check_open(api, job)
    labels, skills = Labels(job["labels"]), [] if _is_moondream(row) else _skills(row)
    needed: Skill = "find_by_words" if prompts else "find_its_classes"
    if needed not in skills:
        if "find_by_words" in skills:
            raise ToolError(f"{row['name']} has to be told with prompts what to look for")
        if "find_its_classes" in skills:
            raise ToolError(f"{row['name']} finds its own classes and takes no prompts")
        raise ToolError(
            f"{row['name']} cannot find objects here. The web app may have a use for it"
        )

    known = (row["capabilities"] or {}).get("classes") or []
    unnamed = labels.find(label) if label else None
    skipped: Counter[str] = Counter()

    async def send(kind: str, sent: Sent, **fields: Any) -> dict[str, Any]:
        return await api.call(
            "POST",
            f"/inference/{kind}",
            data={"model_id": row["id"], "threshold": str(threshold), **fields},
            files={"image": ("image", sent.data, sent.mime)},
            timeout=api.settings.inference_timeout,
        )

    def is_sure(one: Found) -> bool:
        """Not every model heeds the threshold."""
        confidence = one.shape.get("confidence")
        return confidence is None or confidence >= threshold - 1e-6

    if prompts:
        wanted = wanted_labels(prompts, labels, needs_labels=True)
        settings = _question(wanted, threshold)

        async def ask(sent: Sent) -> list[Found]:
            found = []
            for words, meant in wanted.items():
                answer = await send("text", sent, text_prompt=words)
                found += [
                    Found(shape, meant["name"], meant) for shape in _shapes(answer, sent, as_boxes)
                ]
            return _tidy(filter(is_sure, found))

    else:
        # A model without names gives everything the one label
        mapping = _class_map([] if unnamed else known, classes or {}, labels)
        settings = {"threshold": threshold, "classes": classes or {}}

        async def ask(sent: Sent) -> list[Found]:
            answer = await send("auto", sent)
            names, found = answer.get("labels") or [], []
            count = max(len(answer["boxes"]), len(answer.get("masks") or []))
            if not names and not unnamed and count:
                if len(known) != 1:
                    raise ToolError("The model does not name what it finds. Give label")
                names = known * count
            for at in range(count):
                # One by one, so that a shape left out does not shift the names of the others
                one = {key: (answer.get(key) or [])[at : at + 1] for key in PARALLEL}
                name = names[at] if at < len(names) else None
                meant = mapping.get(name.strip().casefold()) if name else unnamed
                shapes = [Found(shape, name or "", meant) for shape in _shapes(one, sent, as_boxes)]
                for shape in filter(is_sure, shapes):
                    if meant:
                        found.append(Found(shape.shape, meant["name"], meant))
                    else:
                        skipped[name or "without a name"] += 1
            return _tidy(found)

    done = await _label_images(
        ctx,
        api,
        job,
        ask,
        (row["id"], row["name"]),
        settings,
        only_unannotated,
        max_images,
        cursor,
        image_ids,
    )
    done.skipped_classes = dict(skipped.most_common(50)) or None
    return done


# --- Looking at what waits ---


class OpenOfLabel(BaseModel):
    label: str
    open: int
    by_percent: Histogram


class OpenOfModel(BaseModel):
    model: str
    id: str
    open: int


class OpenOnImage(BaseModel):
    image_id: UUID
    filename: str
    open: int


class OpenSuggestions(BaseModel):
    job_id: int
    open: int = Field(description="Nobody has decided about them yet")
    without_confidence: int = Field(description="min_percent never matches these")
    by_percent: Histogram
    labels: list[OpenOfLabel]
    models: list[OpenOfModel]
    images: int = Field(description="Images with open suggestions")
    images_with_most: list[OpenOnImage]


@toolset.tool("Count the open suggestions", "read")
async def get_suggestions(
    api: ApiDep, job_id: JobId, most: Annotated[int, Field(ge=0, le=50)] = 10
) -> OpenSuggestions:
    """How many suggestions of a job wait for a decision, per confidence, label, model and image. Next, view_suggestions shows where to draw the line."""
    job, summary = await asyncio.gather(job_of(api, job_id), api.get(f"/jobs/{job_id}/predictions"))
    labels = Labels(job["labels"])
    ranked = sorted(summary["images"].items(), key=lambda pair: (-pair[1], pair[0]))[:most]
    images = await _each([image_id for image_id, _ in ranked], lambda i: api.get(f"/images/{i}"))
    return OpenSuggestions(
        job_id=job_id,
        open=summary["open"],
        without_confidence=summary["without_confidence"],
        by_percent=_histogram(summary["by_percent"]),
        labels=[
            OpenOfLabel(
                label=labels.name_of(row["label_id"]),
                open=row["open"],
                by_percent=_histogram(row["by_percent"]),
            )
            for row in summary["labels"]
        ],
        models=[
            OpenOfModel(model=row["model_name"], id=row["model_id"], open=row["open"])
            for row in summary["models"]
        ],
        images=len(summary["images"]),
        images_with_most=[
            OpenOnImage(image_id=image_id, filename=image["filename"], open=count)
            for (image_id, count), image in zip(ranked, images, strict=True)
        ],
    )


async def _each[T](things: Sequence[str], get: Callable[[str], Awaitable[T]]) -> list[T]:
    """One request for each, a few at a time, in the order of the things."""
    limiter = anyio.CapacityLimiter(AT_ONCE)

    async def one(thing: str) -> T:
        async with limiter:
            return await get(thing)

    return await asyncio.gather(*map(one, things))


class NearSuggestion(BaseModel):
    number: int = Field(description="As on the pictures")
    id: UUID
    label: str
    percent: int
    image_id: UUID | None = Field(None, description="Null when the job is too large to look it up")
    filename: str | None = None


class SuggestionsNear(BaseModel):
    job_id: int
    min_percent: int
    at_or_above: int = Field(description="Open suggestions that accepting from here would take")
    on_images: int = Field(description="Images they are on")
    below: int
    without_confidence: int = Field(description="On neither side")
    above: list[NearSuggestion] = Field(description="The nearest above, on the first picture")
    under: list[NearSuggestion] = Field(description="The nearest below, on the next picture")


@toolset.tool("Look at suggestions around a confidence", "read")
async def view_suggestions(
    api: ApiDep,
    job_id: JobId,
    min_percent: Annotated[int, Field(ge=0, le=100, description="The line to judge")] = 80,
    labels: LabelNames = None,
) -> Annotated[CallToolResult, SuggestionsNear]:
    """See the suggestions just above and just below a confidence, up close. The line is right when those above are correct and those below are not; try others until it is, then propose decide_suggestions to the user."""
    job, summary = await asyncio.gather(job_of(api, job_id), api.get(f"/jobs/{job_id}/predictions"))
    known = Labels(job["labels"])
    label_ids = [known.id_of(name) for name in labels] if labels else None
    path = f"/jobs/{job_id}/predictions"
    near = await api.get(f"{path}/examples", min_percent=min_percent, label_id=label_ids)
    # Surest first on both sides, so that the pictures read as one row
    sides = [near["above"][::-1], near["below"]]
    both = [*sides[0], *sides[1]]
    crops = await _each([row["id"] for row in both], lambda i: api.fetch(f"{path}/{i}/crop"))

    # The API does not say on which images they are
    places: dict[str, dict[str, Any]] = {}
    if both and len(summary["images"]) <= COUNTABLE:
        images = [row async for row in job_images(api, job_id) if row["id"] in summary["images"]]
        details = await _each(
            [row["id"] for row in images], lambda i: api.get(f"/images/{i}/annotations")
        )
        places = {
            shape["id"]: {"image_id": row["id"], "filename": row["filename"]}
            for row, detail in zip(images, details, strict=True)
            for shape in detail["predictions"]
        }

    def side(rows: list[dict[str, Any]], start: int) -> tuple[list[NearSuggestion], list[Tile]]:
        listed, tiles = [], []
        for number, row in enumerate(rows, start):
            name, percent = known.name_of(row["label_id"]), percent_of(row) or 0
            listed.append(
                NearSuggestion(
                    number=number,
                    id=row["id"],
                    label=name,
                    percent=percent,
                    **places.get(row["id"], {}),
                )
            )
            mark = Mark({"polygon": row["outline"]}, color=known.color_of(row["label_id"]))
            crop = open_image(crops[number - 1])
            # Small crops are enlarged, all others are made smaller anyway
            crop = crop.resize((TILE, TILE), Image.Resampling.LANCZOS)
            tiles.append(Tile(crop, f"{number} {name} {percent}%", [mark]))
        return listed, tiles

    above, tiles_above = side(sides[0], 1)
    under, tiles_under = side(sides[1], len(above) + 1)
    pictures = [
        image_content(contact_sheet(tiles, 3, TILE), api.settings.max_image_side)
        for tiles in (tiles_above, tiles_under)
        if tiles
    ]
    rows = [row for row in summary["labels"] if not label_ids or row["label_id"] in label_ids]
    at_or_above = sum(sum(row["by_percent"][min_percent:]) for row in rows)
    with_confidence = sum(sum(row["by_percent"]) for row in rows)
    answer = SuggestionsNear(
        job_id=job_id,
        min_percent=min_percent,
        at_or_above=at_or_above,
        on_images=near["images"],
        below=with_confidence - at_or_above,
        without_confidence=sum(row["open"] for row in rows) - with_confidence,
        above=above,
        under=under,
    )
    return with_pictures(answer, *pictures)


# --- Deciding ---


async def decide_singly(
    api: Api, job_id: int, images: dict[str, tuple[list[dict[str, Any]], Sequence[UUID | str]]]
) -> None:
    """Accept suggestions and reject others, by the image they are on. All in one request, as the web app saves: accepting is a new label that names its suggestion."""
    changes = {}
    for image_id, (accepted, rejected) in images.items():
        of_image: dict[str, Any] = {}
        for shape in accepted:
            label = {
                "label_id": shape["label_id"],
                "confidence": shape["confidence"],
                "source": f"model:{shape['model_id']}"[:50],
                "attributes": {"isAutoGenerated": True},
                "prediction_id": shape["id"],
            }
            if shape["polygon"]:
                kind, place = "segmentations", {"polygon": shape["polygon"]}
            else:
                corners = ("x_min", "y_min", "x_max", "y_max")
                kind, place = "detections", {corner: shape[corner] for corner in corners}
            of_image.setdefault(kind, {"created": []})["created"].append(label | place)
        if rejected:
            of_image["predictions"] = {"rejected": [str(one) for one in rejected]}
        if of_image:
            changes[image_id] = of_image
    if changes:
        await api.post(f"/jobs/{job_id}/annotations/sync", {"images": changes})


@dataclass
class Choice:
    """The suggestions a decision is about, as api-core reads it and as a person does."""

    conditions: dict[str, Any]
    count: int
    images: int | None
    is_exact: bool
    words: str
    single: dict[str, list[dict[str, Any]]] | None = None


async def _single(
    api: Api, job: dict[str, Any], image_ids: list[UUID], wanted: list[UUID]
) -> Choice:
    """These suggestions and no others. All of them have to be open still."""
    places = [str(row["id"]) for row in await _in_job(api, job["id"], image_ids)]
    details = await _each(places, lambda i: api.get(f"/images/{i}/annotations"))
    chosen = {
        place: [row for row in detail["predictions"] if UUID(row["id"]) in wanted]
        for place, detail in zip(places, details, strict=True)
    }
    chosen = {place: rows for place, rows in chosen.items() if rows}
    rows = [row for of_image in chosen.values() for row in of_image]
    if lacking := set(ids(wanted)) - {row["id"] for row in rows}:
        raise ToolError(
            f"Not open on these images: {', '.join(sorted(lacking)[:10])}. Nothing was changed. view_image shows what is open"
        )
    known = Labels(job["labels"])
    by_label = Counter(quoted(known.name_of(row["label_id"])) for row in rows)
    listed = ", ".join(f"{count} {name}" for name, count in by_label.most_common())
    words = f"{len(rows)} chosen suggestion{'s'[: len(rows) != 1]} ({listed}) on {len(chosen)} image{'s'[: len(chosen) != 1]} of job {job['id']}"
    return Choice(
        {"ids": sorted(row["id"] for row in rows)}, len(rows), len(chosen), True, words, chosen
    )


async def _choice(
    api: ApiDep,
    job_id: int,
    min_percent: int | None,
    labels: list[str] | None,
    image_ids: list[UUID] | None,
    model: str | None,
    suggestion_ids: list[UUID] | None,
) -> Choice:
    if suggestion_ids is not None and (labels or model or min_percent is not None or not image_ids):
        raise ToolError(
            "suggestion_ids goes with image_ids, the images they are on, and with no other condition"
        )
    job, summary = await asyncio.gather(job_of(api, job_id), api.get(f"/jobs/{job_id}/predictions"))
    await _check_open(api, job)
    if suggestion_ids is not None:
        return await _single(api, job, image_ids or [], suggestion_ids)
    known = Labels(job["labels"])
    label_ids = [known.id_of(name) for name in labels] if labels else None
    chosen_model = None
    if model:
        rows = [{"id": row["model_id"], "name": row["model_name"]} for row in summary["models"]]
        chosen_model = pick("model with open suggestions", model, rows)
    on: dict[str, int] = summary["images"]
    chosen_images = ids(image_ids) if image_ids else None
    if image_ids and not set(chosen_images or []) <= on.keys():
        chosen_images = [str(row["id"]) for row in await _in_job(api, job_id, image_ids)]
    conditions = {
        "min_percent": min_percent,
        "model_id": chosen_model["id"] if chosen_model else None,
        "label_ids": label_ids,
        "image_ids": chosen_images,
    }

    rows = [row for row in summary["labels"] if not label_ids or row["label_id"] in label_ids]
    count = sum(
        row["open"] if min_percent is None else sum(row["by_percent"][min_percent:]) for row in rows
    )
    images: int | None = None
    is_exact = True
    if chosen_images is None and (chosen_model is None or len(summary["models"]) == 1):
        if min_percent is None and label_ids is None:
            images = len(on)
        elif min_percent is not None or not summary["without_confidence"]:
            near = await api.get(
                f"/jobs/{job_id}/predictions/examples",
                min_percent=min_percent or 0,
                label_id=label_ids,
            )
            images = near["images"]
    else:
        # The summary does not count combinations, so the suggestions are counted one by one, or estimated from above
        places = [i for i in on if chosen_images is None or i in chosen_images]
        if len(places) <= COUNTABLE:
            details = await _each(places, lambda i: api.get(f"/images/{i}/annotations"))
            per_image = [
                sum(_is_meant(row, conditions) for row in detail["predictions"])
                for detail in details
            ]
            count, images = sum(per_image), sum(map(bool, per_image))
        else:
            is_exact = False
            count = min(count, sum(on[i] for i in places))
            if chosen_model:
                count = min(
                    count,
                    next(
                        row["open"]
                        for row in summary["models"]
                        if row["model_id"] == chosen_model["id"]
                    ),
                )
    if not count:
        raise ToolError(
            f"No open suggestion of job {job_id} fits. get_suggestions shows what there is"
        )

    parts = ["" if is_exact else "up to ", f"{count} suggestion{'s'[: count != 1]}"]
    if labels:
        parts.append(f" of {', '.join(quoted(known.find(name)['name']) for name in labels)}")
    if min_percent is not None:
        parts.append(f" from {min_percent}% confidence up")
    if chosen_model:
        parts.append(f" by the model {quoted(chosen_model['name'])}")
    if images is not None:
        parts.append(f" on {images} image{'s'[: images != 1]}")
    elif chosen_images:
        parts.append(f" on {len(chosen_images)} chosen images")
    parts.append(f" of job {job_id}")
    return Choice(conditions, count, images, is_exact, "".join(parts))


def _is_meant(row: dict[str, Any], conditions: dict[str, Any]) -> bool:
    least, percent = conditions["min_percent"], percent_of(row)
    return (
        (least is None or (percent is not None and percent >= least))
        and conditions["model_id"] in (None, row["model_id"])
        and (conditions["label_ids"] is None or row["label_id"] in conditions["label_ids"])
    )


ChoiceDep = Annotated[Choice, Resolve(_choice)]
Action = Literal["accept", "reject"]


async def _agree_to_decide(
    ctx: Context, choice: ChoiceDep, action: Action, confirm: str | None
) -> Confirmation | Elicit[Confirmation]:
    follows = (
        "They become labels."
        if action == "accept"
        else "They disappear and are not suggested there again."
    )
    question = f"{action.capitalize()} {choice.words}? {follows}"
    return ask_user(ctx, question, confirm)


class Decided(BaseModel):
    action: Action
    suggestions: int
    images: int
    undo_id: str | None = Field(
        description="For reopen_suggestions. Good until this server restarts"
    )


#: Decisions that can be taken back, with their suggestions, the oldest first. An id is short, the suggestions can be thousands, so the agent carries the one and the server the others. It gives no rights: api-core checks who takes something back.
_undoable: OrderedDict[str, tuple[int, Action, list[str]]] = OrderedDict()
UNDOABLE = 200


@toolset.tool("Accept or reject suggestions", "destructive")
async def decide_suggestions(
    api: ApiDep,
    job_id: JobId,
    action: Action,
    choice: ChoiceDep,
    answer: Annotated[Answer, Resolve(_agree_to_decide)],
    min_percent: Annotated[
        int | None,
        Field(
            ge=0,
            le=100,
            description="From this confidence UP, also when rejecting. To reject the rest, accept from a confidence first and then reject without one",
        ),
    ] = None,
    labels: LabelNames = None,
    image_ids: Annotated[
        list[UUID] | None, Field(min_length=1, max_length=500, description="Only on these images")
    ] = None,
    model: Annotated[str | None, Field(description="Only by this model, by name or id")] = None,
    suggestion_ids: Annotated[
        list[UUID] | None,
        Field(
            min_length=1,
            max_length=500,
            description="Exactly these, by the id from view_image or view_suggestions. Give the images they are on in image_ids",
        ),
    ] = None,
    confirm: ConfirmFlag = None,
) -> Decided:
    """Accept or reject all open suggestions of a job that meet every condition given; without any, all of them. Where no confidence separates right from wrong, name single ones with suggestion_ids. The user is asked first, so look with view_suggestions before and tell them what you saw."""
    require(answer)
    check_unchanged(
        choice, await _choice(api, job_id, min_percent, labels, image_ids, model, suggestion_ids)
    )
    if choice.single is not None:
        accepts = action == "accept"
        await decide_singly(
            api,
            job_id,
            {
                image_id: (rows, []) if accepts else ([], [row["id"] for row in rows])
                for image_id, rows in choice.single.items()
            },
        )
        chosen = [row["id"] for rows in choice.single.values() for row in rows]
        decided = {"ids": chosen, "image_ids": list(choice.single)}
    else:
        decided = await api.call(
            "POST",
            f"/jobs/{job_id}/predictions/decide",
            json={"action": action, **choice.conditions},
            timeout=DECIDING,
        )
    undo_id = None
    if decided["ids"]:
        undo_id = secrets.token_urlsafe(6)
        _undoable[undo_id] = (job_id, action, decided["ids"])
        while len(_undoable) > UNDOABLE:
            _undoable.popitem(last=False)
    return Decided(
        action=action,
        suggestions=len(decided["ids"]),
        images=len(decided["image_ids"]),
        undo_id=undo_id,
    )


class Reopened(BaseModel):
    job_id: int
    reopened: int = Field(description="Open again. Labels made from them are gone")
    kept: int = Field(description="Left as they are, because somebody has worked on them since")
    images: int


def _decision(undo_id: str) -> tuple[int, Action, list[str]]:
    if undo_id not in _undoable:
        raise ToolError(
            "This decision cannot be taken back here: it was already, or the server has restarted since. A person can still correct the labels in the web app"
        )
    return _undoable[undo_id]


def _agree_to_reopen(
    ctx: Context, undo_id: str, confirm: str | None
) -> Confirmation | Elicit[Confirmation]:
    job_id, action, suggestions = _decision(undo_id)
    if action == "reject":
        return Confirmation(confirm=True)
    count = len(suggestions)
    question = f"Take back that {count} suggestion{'s'[: count != 1]} of job {job_id} {'was' if count == 1 else 'were'} accepted? The labels made from them are deleted, except those somebody has changed since."
    return ask_user(ctx, question, confirm)


@toolset.tool("Take back a decision", "destructive")
async def reopen_suggestions(
    api: ApiDep,
    undo_id: Annotated[str, Field(description="From decide_suggestions")],
    answer: Annotated[Answer, Resolve(_agree_to_reopen)],
    confirm: ConfirmFlag = None,
) -> Reopened:
    """Undo a decide_suggestions: its suggestions wait for a decision again. The user is asked first when that deletes labels."""
    require(answer)
    job_id, _, suggestions = _decision(undo_id)
    reopened, images = 0, set()
    for start in range(0, len(suggestions), 100_000):
        opened = await api.call(
            "POST",
            f"/jobs/{job_id}/predictions/reopen",
            json={"ids": suggestions[start : start + 100_000]},
            timeout=DECIDING,
        )
        reopened += len(opened["ids"])
        images |= set(opened["image_ids"])
    # Once is enough: what is decided after this was decided by somebody anew
    _undoable.pop(undo_id, None)
    return Reopened(
        job_id=job_id, reopened=reopened, kept=len(suggestions) - reopened, images=len(images)
    )
