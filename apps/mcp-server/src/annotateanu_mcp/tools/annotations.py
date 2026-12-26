"""Labels on images: adding, changing and deleting them, and finding those that look like mistakes."""

import asyncio
import math
from collections import Counter, defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from statistics import median
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

import anyio
from mcp.server.mcpserver import Context, Elicit, Resolve
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import CallToolResult
from PIL import Image, ImageChops, ImageDraw
from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..client import Api, ids
from ..geometry import Box, Share, box_of, outline_area
from ..lookups import JobImage, Labels, as_job_image, find_image, job_images, job_of
from ..pictures import AT_ONCE, annotations_of, job_picture, marks_of
from ..render import Mark, draw, image_content
from ..toolkit import (
    Answer,
    ApiDep,
    Confirmation,
    ConfirmFlag,
    Toolset,
    ask_user,
    quoted,
    require,
    with_pictures,
)

toolset = Toolset("annotations")

#: Who made a label, in the form that the web app shows as made by AI. "manual" would say that a person drew it.
AGENT = "model:agent"
#: Shapes with one label that overlap this much mark the same object. The API and the web app compare suggestions in the same way.
SAME_BOX, SAME_AREA = 0.85, 0.8
KINDS = {
    "detections": "box",
    "segmentations": "outline",
    "tags": "whole image",
    "keypoints": "keypoints",
}

ImageId = Annotated[UUID, Field(description="Of the image in the pool or in a job")]
JobId = Annotated[int | None, Field(ge=1, description="Needed when the image is in several jobs")]
LabelName = Annotated[str, Field(min_length=1, description="Name or id of a label of the project")]
Outline = Annotated[
    list[Annotated[list[Share], Field(min_length=2, max_length=2)]],
    Field(min_length=3, max_length=2000, description="Corners in order as [x, y] shares"),
]
Corners = tuple[float, float, float, float]


class NewAnnotation(BaseModel):
    """A label with exactly one of `box`, `polygon` and `whole_image`."""

    model_config = ConfigDict(extra="forbid")

    label: LabelName
    box: Box | None = None
    polygon: Outline | None = None
    whole_image: bool = Field(False, description="The label is about the picture as a whole")

    @model_validator(mode="after")
    def _is_in_one_place(self) -> "NewAnnotation":
        if (self.box is not None) + (self.polygon is not None) + self.whole_image != 1:
            raise ValueError("Give exactly one of box, polygon and whole_image=true")
        return self


class Annotation(BaseModel):
    number: int = Field(description="As on the picture. Labels of the whole image are not drawn")
    annotation_id: UUID | None = Field(description="Null for labels of the whole image")
    label: str
    kind: str = Field(description="box, outline or whole image")


class Added(BaseModel):
    job_id: int
    image_id: UUID = Field(description="In this job")
    filename: str
    added: list[Annotation]
    already_there: list[int] = Field(
        description="Positions in `items`, from 0, of those left out because the image has them"
    )
    also_suggested: list[int] = Field(
        description="Positions of those added although an open suggestion marks the same. Tell the user to reject these suggestions: accepted, they would be a second label"
    )


def _require_open(job: dict[str, Any]) -> None:
    """The API lets maintainers change approved work. An agent should not do so unseen."""
    if job["status"] == "approved":
        raise ToolError(
            f"Job {job['id']} is approved, so its labels stay as they are. If they have to change, ask the user to send the job back first"
        )


async def _picture(api: Api, image: JobImage) -> Image.Image | None:
    """The picture, or nothing: a label is as good without it, and failing would look as if nothing was saved."""
    try:
        return await job_picture(api, image)
    except ToolError:
        return None


async def _save(api: Api, image: JobImage, changes: dict[str, dict[str, list]]) -> dict[str, Any]:
    """Create, change and delete labels of any kind in one transaction."""
    return await api.post(
        f"/jobs/{image.job_id}/annotations/sync", {"images": {str(image.id): changes}}
    )


def _shape(box: Box | None, polygon: list[list[float]] | None) -> dict[str, Any]:
    if polygon is None:
        return box.model_dump() if box else {}
    if not _crossing(polygon) and outline_area(polygon) == 0:
        raise ToolError("This polygon encloses nothing")
    return {"format": "polygon", "polygon": polygon}


def _answer(
    api: Api, answer: BaseModel, picture: Image.Image | None, marks: list[Mark]
) -> CallToolResult:
    side = min(api.settings.max_image_side, 1024)
    shown = [image_content(draw(picture, marks, side))] if picture else []
    return with_pictures(answer, *shown)


@toolset.tool("Add labels", "write", idempotent=True)
async def add_annotations(
    api: ApiDep,
    image_id: ImageId,
    items: Annotated[list[NewAnnotation], Field(min_length=1, max_length=200)],
    job_id: JobId = None,
) -> Annotated[CallToolResult, Added]:
    """Write labels directly: they count at once, without anybody accepting them. Usually use suggest_annotations instead, and this only when the user asked for finished labels. They are marked as made by AI, and what the image already has is not added twice."""
    image = await find_image(api, image_id, job_id)
    job, there, picture = await asyncio.gather(
        job_of(api, image.job_id), annotations_of(api, image), _picture(api, image)
    )
    _require_open(job)
    labels = Labels(job["labels"])

    created: dict[str, dict[str, list]] = defaultdict(lambda: {"created": []})
    new, already_there, also_suggested = [], [], []
    for position, item in enumerate(items):
        row = {"label_id": labels.id_of(item.label), "source": AGENT}
        row |= _shape(item.box, item.polygon)
        kind = "segmentations" if item.polygon else "detections" if item.box else "tags"
        same = [other for other in there[kind] if other["label_id"] == row["label_id"]]
        if any(kind == "tags" or _overlap(row, other) for other in same):
            already_there.append(position)
            continue
        if kind != "tags" and any(
            other["label_id"] == row["label_id"] and _overlap(row, other)
            for other in there["predictions"]
        ):
            also_suggested.append(position)
        key = f"agent-{uuid4().hex}"
        # The answer names what was stored by this key, and the web app shows the label as made by AI
        row["attributes"] = {"isAutoGenerated": True, "frontendId": key}
        there[kind].append(row)
        created[kind]["created"].append(row)
        new.append((kind, key, row))

    stored = (await _save(api, image, created))["created_ids"] if new else {}
    before = [
        Mark(shape, color=labels.color_of(shape["label_id"]))
        for shape in there["detections"] + there["segmentations"]
        if "id" in shape and (shape.get("polygon") or "x_min" in shape)
    ]
    answer = Added(
        job_id=image.job_id,
        image_id=image.id,
        filename=image.filename,
        added=[
            Annotation(
                number=number,
                annotation_id=stored.get(key),
                label=labels.name_of(row["label_id"]),
                kind=KINDS[kind],
            )
            for number, (kind, key, row) in enumerate(new, 1)
        ],
        already_there=already_there,
        also_suggested=also_suggested,
    )
    return _answer(api, answer, picture, before + marks_of([row for *_, row in new], labels))


class Changed(BaseModel):
    job_id: int
    image_id: UUID = Field(description="In this job")
    annotation_id: UUID
    kind: str
    label: str
    label_before: str
    box_before: Box | None = Field(description="Around the shape it had, when that changed")


def _find(there: dict[str, list[dict]], annotation_id: UUID) -> tuple[str, dict[str, Any]]:
    for kind in KINDS:
        for row in there[kind]:
            if row["id"] == str(annotation_id):
                return kind, row
    if any(row["id"] == str(annotation_id) for row in there["predictions"]):
        raise ToolError(f"{annotation_id} is a suggestion that nobody accepted yet, not a label")
    raise ToolError(f"This image has no annotation {annotation_id}. view_image lists those it has")


async def _agree_to_redraw(
    ctx: Context,
    api: ApiDep,
    image_id: UUID,
    annotation_id: UUID,
    box: Box | None,
    polygon: list[list[float]] | None,
    job_id: int | None,
    confirm: str | None,
) -> Confirmation | Elicit[Confirmation]:
    """Asks only when the work of a person would be lost. A label can be given back, and a model can draw again."""
    if (box is None) == (polygon is None):
        return Confirmation(confirm=True)
    image = await find_image(api, image_id, job_id)
    job, there = await asyncio.gather(job_of(api, image.job_id), annotations_of(api, image))
    _require_open(job)
    kind, row = _find(there, annotation_id)
    # A shape of another kind is refused later, so there is nothing to ask about
    fits = kind == ("detections" if box else "segmentations")
    if row["source"] != "manual" or not fits:
        return Confirmation(confirm=True)
    name = Labels(job["labels"]).name_of(row["label_id"])
    question = f"Replace the {KINDS[kind]} of {quoted(name)} that a person drew on {quoted(image.filename)} in job {image.job_id}? The old shape is lost."
    return ask_user(ctx, question, confirm)


@toolset.tool("Change a label", "destructive", idempotent=True)
async def change_annotation(
    api: ApiDep,
    image_id: ImageId,
    annotation_id: UUID,
    answer: Annotated[Answer, Resolve(_agree_to_redraw)],
    label: Annotated[LabelName | None, Field(description="Another label")] = None,
    box: Annotated[Box | None, Field(description="A new place, if it is a box")] = None,
    polygon: Annotated[Outline | None, Field(description="A new outline, if it is one")] = None,
    job_id: JobId = None,
    confirm: ConfirmFlag = None,
) -> Annotated[CallToolResult, Changed]:
    """Give one annotation another label, box or outline. This changes the label itself; to only propose something use suggest_annotations. A new shape marks it as made by AI, and the user is asked first when a person drew the old one."""
    require(answer)
    if (label is None and box is None and polygon is None) or (box and polygon):
        raise ToolError("Give a label, or a box or a polygon, or a label and one of the two")
    image = await find_image(api, image_id, job_id)
    job, there, picture = await asyncio.gather(
        job_of(api, image.job_id), annotations_of(api, image), _picture(api, image)
    )
    _require_open(job)
    labels = Labels(job["labels"])
    kind, old = _find(there, annotation_id)
    fits = {"detections": box, "segmentations": polygon}
    if (box or polygon) and not fits.get(kind):
        raise ToolError(
            f"This annotation is of the kind {KINDS[kind]!r}, which cannot become another kind. Add a new one and delete this one"
        )

    # The API replaces the whole row, with its defaults for what is missing
    row = {name: value for name, value in old.items() if value is not None}
    if label is not None:
        row["label_id"] = labels.id_of(label)
        others = [tag["label_id"] for tag in there["tags"] if tag is not old]
        if kind == "tags" and row["label_id"] in others:
            raise ToolError(f"The image already has the label {label!r}. Delete this one instead")
    if box or polygon:
        for name in ("rotation", "area", "rle", "confidence"):
            row.pop(name, None)
        row |= _shape(box, polygon)
        row["source"] = AGENT
        row["attributes"] = {**row.get("attributes", {}), "isAutoGenerated": True}
    await _save(api, image, {kind: {"updated": [row]}})

    had_shape = old.get("polygon") or old.get("x_min") is not None
    corners = box_of(old) if (box or polygon) and had_shape else None
    answer = Changed(
        job_id=image.job_id,
        image_id=image.id,
        annotation_id=annotation_id,
        kind=KINDS[kind],
        label=labels.name_of(row["label_id"]),
        label_before=labels.name_of(old["label_id"]),
        # What was stored can be a box that would be refused today
        box_before=Box.model_construct(
            **dict(zip(("x_min", "y_min", "x_max", "y_max"), corners, strict=True))
        )
        if corners
        else None,
    )
    return _answer(api, answer, picture, marks_of([row], labels))


AnnotationIds = Annotated[list[UUID], Field(min_length=1, max_length=500)]


async def _chosen(
    api: Api, image_id: UUID, annotation_ids: list[UUID], job_id: int | None
) -> tuple[JobImage, Labels, dict[str, list[dict]]]:
    image = await find_image(api, image_id, job_id)
    job, there = await asyncio.gather(job_of(api, image.job_id), annotations_of(api, image))
    _require_open(job)
    chosen: dict[str, list[dict]] = defaultdict(list)
    for annotation_id in dict.fromkeys(annotation_ids):
        kind, row = _find(there, annotation_id)
        chosen[kind].append(row)
    return image, Labels(job["labels"]), chosen


async def _agree_to_delete(
    ctx: Context,
    api: ApiDep,
    image_id: UUID,
    annotation_ids: AnnotationIds,
    job_id: int | None,
    confirm: str | None,
) -> Confirmation | Elicit[Confirmation]:
    image, labels, chosen = await _chosen(api, image_id, annotation_ids, job_id)
    rows = [row for of_kind in chosen.values() for row in of_kind]
    by_label = Counter(quoted(labels.name_of(row["label_id"])) for row in rows)
    counts = ", ".join(f"{count} {name}" for name, count in by_label.most_common())
    by_hand = sum(row["source"] == "manual" for row in rows)
    drawn = f" Drawn by a person: {by_hand}." if by_hand else ""
    question = f"Delete {len(rows)} label{'s'[: len(rows) != 1]} from {quoted(image.filename)} in job {image.job_id} ({counts})?{drawn} This cannot be undone."
    return ask_user(ctx, question, confirm)


class DeletedAnnotations(BaseModel):
    job_id: int
    deleted: int


@toolset.tool("Delete labels", "destructive")
async def delete_annotations(
    api: ApiDep,
    image_id: ImageId,
    annotation_ids: AnnotationIds,
    answer: Annotated[Answer, Resolve(_agree_to_delete)],
    job_id: JobId = None,
    confirm: ConfirmFlag = None,
) -> DeletedAnnotations:
    """Delete boxes, outlines or labels of the whole image from one image. The user is asked first."""
    require(answer)
    image, _, chosen = await _chosen(api, image_id, annotation_ids, job_id)
    changes = {kind: {"deleted": ids(row["id"] for row in rows)} for kind, rows in chosen.items()}
    done = await _save(api, image, changes)
    return DeletedAnnotations(job_id=image.job_id, deleted=done["total_operations"])


# ---------------------------------------------------------------------- checking

#: Every kind of mistake, the most certain ones first.
Mistake = Literal[
    "broken",
    "outside",
    "duplicate",
    "crosses_itself",
    "two_labels",
    "tiny",
    "edge_sliver",
    "thin",
    "covers_all",
]
MISTAKES: tuple[str, ...] = Mistake.__args__
IMAGES_PER_CALL = 100
#: So often on the same objects, two labels are meant to go together.
MEANT_TOGETHER = 5
#: From so many shapes with a label on, what is usual for it counts.
ENOUGH_TO_COMPARE = 4


@dataclass
class _Checked:
    """A box or an outline with what the checks need to know, in pixels."""

    id: str
    label_id: str
    source: str
    created_at: str
    row: dict[str, Any]
    image: JobImage
    corners: Corners

    @property
    def width(self) -> float:
        return self.corners[2] - self.corners[0]

    @property
    def height(self) -> float:
        return self.corners[3] - self.corners[1]

    @property
    def stretch(self) -> float:
        """How many times longer than wide."""
        sides = sorted((self.width, self.height))
        return sides[1] / max(sides[0], 0.5)

    @property
    def cover(self) -> float:
        """Its share of the picture."""
        if polygon := self.row.get("polygon"):
            return outline_area(polygon)
        return self.width * self.height / (self.image.width * self.image.height)


def _box_overlap(a: Corners, b: Corners) -> float:
    width = min(a[2], b[2]) - max(a[0], b[0])
    height = min(a[3], b[3]) - max(a[1], b[1])
    if width <= 0 or height <= 0:
        return 0
    areas = sum((c[2] - c[0]) * (c[3] - c[1]) for c in (a, b))
    return width * height / (areas - width * height)


def _outline_overlap(a: Sequence, b: Sequence) -> float:
    """How much of two outlines is common, by filling both in. That also works for outlines that cross themselves."""
    side = 160
    xs, ys = zip(*a, *b, strict=True)
    left, top = min(xs), min(ys)
    scale_x, scale_y = side / (max(xs) - left or 1), side / (max(ys) - top or 1)
    filled = []
    for outline in (a, b):
        mask = Image.new("1", (side + 1, side + 1))
        points = [((x - left) * scale_x, (y - top) * scale_y) for x, y in outline]
        ImageDraw.Draw(mask).polygon(points, fill=1)
        filled.append(mask)
    common = ImageChops.logical_and(*filled).histogram()[255]
    return common / max(ImageChops.logical_or(*filled).histogram()[255], 1)


def _overlap(a: dict[str, Any], b: dict[str, Any]) -> float:
    """How much two shapes of one kind overlap, or 0 when they mark different things."""
    if bool(a.get("polygon")) != bool(b.get("polygon")):
        return 0
    if (share := _box_overlap(box_of(a), box_of(b))) < SAME_BOX:
        return 0
    if not a.get("polygon"):
        return share
    share = _outline_overlap(a["polygon"], b["polygon"])
    return share if share >= SAME_AREA else 0


def _crossing(outline: Sequence[Sequence[float]]) -> float:
    """How large the smaller part is, as a share of both, when an outline crosses itself. Loops of a few pixels, as masks have them, come out near 0."""
    points = [p for i, p in enumerate(outline) if tuple(p) != tuple(outline[i - 1])]
    count = len(points)
    if count < 4:
        return 0

    def side(a: Sequence[float], b: Sequence[float], c: Sequence[float]) -> float:
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

    lines = []
    for index, start in enumerate(points):
        end = points[(index + 1) % count]
        lines.append((min(start[0], end[0]), max(start[0], end[0]), index, start, end))
    lines.sort(key=lambda line: line[:3])
    worst, near = 0.0, []
    # From left to right, so that only lines above each other are compared
    for line in lines:
        near = [other for other in near if other[1] >= line[0]]
        _, _, index, c, d = line
        for _, _, other, a, b in near:
            if (index - other) % count in (1, count - 1):
                continue
            c_side, d_side = side(a, b, c), side(a, b, d)
            if c_side * d_side >= 0 or side(c, d, a) * side(c, d, b) >= 0:
                continue
            share = c_side / (c_side - d_side)
            meet = (c[0] + (d[0] - c[0]) * share, c[1] + (d[1] - c[1]) * share)
            first, last = sorted((index, other))
            loops = (
                [meet, *points[first + 1 : last + 1]],
                [meet, *points[last + 1 :], *points[: first + 1]],
            )
            small, large = sorted(outline_area(loop) for loop in loops)
            worst = max(worst, small / (small + large or 1))
        near.append(line)
    return worst


def _checked(rows: Iterable[dict[str, Any]], image: JobImage) -> list[_Checked]:
    """The shapes among the rows, those to keep first when two are the same: drawn by a person before made by a model, then the older."""
    shapes = []
    for row in rows:
        if not row.get("polygon") and row.get("x_min") is None:
            continue
        left, top, right, bottom = box_of(row)
        corners = (
            left * image.width,
            top * image.height,
            right * image.width,
            bottom * image.height,
        )
        shapes.append(
            _Checked(
                row["id"], row["label_id"], row["source"], row["created_at"], row, image, corners
            )
        )
    return sorted(shapes, key=lambda shape: (shape.source != "manual", shape.created_at))


@dataclass
class _Found:
    kind: str
    weight: float
    shapes: list[_Checked]
    why: str


def _repeated(shapes: list[_Checked]) -> list[_Found]:
    """The same object labelled twice, with the same label or with two."""
    kept: list[tuple[_Checked, list[_Checked], float]] = []
    for shape in shapes:
        for index, (first, copies, least) in enumerate(kept):
            if first.label_id == shape.label_id and (share := _overlap(first.row, shape.row)):
                kept[index] = (first, [*copies, shape], min(least, share))
                break
        else:
            kept.append((shape, [], 1))
    found = [
        _Found(
            "duplicate",
            share,
            [first, *copies],
            f"{len(copies) + 1} on the same object, overlapping {share:.0%}. From {', '.join('a person' if shape.source == 'manual' else shape.source for shape in (first, *copies))}",
        )
        for first, copies, share in kept
        if copies
    ]
    alone = [first for first, _, _ in kept]
    for index, first in enumerate(alone):
        for second in alone[index + 1 :]:
            if first.label_id == second.label_id:
                continue
            share = _box_overlap(first.corners, second.corners)
            if share >= 0.9 and first.row.get("polygon") and second.row.get("polygon"):
                share = _outline_overlap(first.row["polygon"], second.row["polygon"])
            if share >= 0.9:
                why = f"Two labels on the same object, overlapping {share:.0%}"
                found.append(_Found("two_labels", share, [first, second], why))
    return found


def _odd_shape(shape: _Checked, usual: dict[str, float]) -> _Found | None:
    """What is wrong with one shape by itself. `usual` has medians for its label: what all of them do is no mistake."""
    width, height, image = shape.width, shape.height, shape.image
    size = f"{max(width, 0):.0f} x {max(height, 0):.0f} pixels"

    def found(kind: str, weight: float, why: str) -> _Found:
        return _Found(kind, weight, [shape], why)

    polygon = shape.row.get("polygon")
    crossing = _crossing(polygon) if polygon else 0
    if width <= 0 or height <= 0 or (polygon and not crossing and outline_area(polygon) == 0):
        return found("broken", 1, "It encloses nothing")
    left, top, right, bottom = shape.corners
    beyond = max(-left, -top, right - image.width, bottom - image.height)
    if beyond > 2:
        return found("outside", beyond, f"It reaches {beyond:.0f} pixels out of the picture")
    if crossing >= 0.02:
        return found("crosses_itself", crossing, "The outline crosses itself")
    if max(width, height) < 8 and usual.get("length", 99) >= 16:
        return found("tiny", 1 / max(width, height), f"Only {size}, as from a stray click")
    short, long = sorted((width, height))
    if usual.get("stretch", 1) < 6:
        depth, reach = (width, height) if width < height else (height, width)
        at_edge = (
            (left <= 1 or right >= image.width - 1)
            if width < height
            else (top <= 1 or bottom >= image.height - 1)
        )
        if at_edge and depth <= 6 and reach >= 6 * depth:
            return found("edge_sliver", reach / depth, f"A strip of {size} along the edge")
        if short < 6 and long >= 12 * short:
            return found("thin", long / short, f"Thin as a needle: {size}")
    if shape.cover >= 0.95 and usual.get("cover", 0) < 0.8:
        return found("covers_all", shape.cover, f"It covers {shape.cover:.0%} of the picture")
    return None


def _look_at(shapes: list[list[_Checked]]) -> list[_Found]:
    by_label: dict[str, list[_Checked]] = defaultdict(list)
    for shape in (shape for of_image in shapes for shape in of_image):
        by_label[shape.label_id].append(shape)
    usual = {
        label: {
            "length": median(max(shape.width, shape.height) for shape in same),
            "stretch": median(shape.stretch for shape in same),
            "cover": median(shape.cover for shape in same),
        }
        for label, same in by_label.items()
        if len(same) >= ENOUGH_TO_COMPARE
    }
    found = [one for of_image in shapes for one in _repeated(of_image)]
    for shape in (shape for of_image in shapes for shape in of_image):
        if odd := _odd_shape(shape, usual.get(shape.label_id, {})):
            found.append(odd)
    return found


class Finding(BaseModel):
    kind: Mistake
    image_id: UUID
    filename: str
    annotation_ids: list[UUID] = Field(
        description="Of duplicates the one to keep comes first: made by a person, then the oldest"
    )
    labels: list[str]
    why: str


class Check(BaseModel):
    job_id: int
    images_checked: int = Field(description="Those with labels")
    shapes_checked: int
    found: dict[str, int] = Field(description="How often each kind of mistake was found")
    findings: list[Finding] = Field(description="The most certain ones first")
    note: str | None = None
    next_cursor: int | None = Field(description="Call again with it for the images that follow")


@toolset.tool("Find mistakes in labels", "read")
async def check_annotations(
    ctx: Context,
    api: ApiDep,
    job_id: Annotated[int | None, Field(ge=1, description="Check a job")] = None,
    image_id: Annotated[UUID | None, Field(description="Check only this image")] = None,
    kinds: Annotated[
        list[Mistake] | None, Field(min_length=1, description="Only these kinds")
    ] = None,
    limit: Annotated[int, Field(ge=1, le=100, description="Findings to list")] = 20,
    cursor: Annotated[int, Field(ge=0, description="next_cursor of the last call")] = 0,
) -> Check:
    """Find labels that are probably mistakes from their shapes alone, without a model: objects labelled twice or with two labels, broken or crossing outlines, slivers and stray clicks. Changes nothing. It cannot see wrong labels or missed objects: look with view_image, and also before you correct a finding."""
    if job_id is None and image_id is None:
        raise ToolError("Give a job_id or an image_id")
    images: list[JobImage] = []
    next_cursor = None
    if image_id is not None:
        images = [await find_image(api, image_id, job_id)]
        job = await job_of(api, images[0].job_id)
    else:
        job = await job_of(api, job_id)
        position = 0
        async for row in job_images(api, job["id"]):
            if position >= cursor and row["is_annotated"]:
                if len(images) == IMAGES_PER_CALL:
                    next_cursor = position
                    break
                images.append(as_job_image(row, job["project_id"]))
            position += 1

    shapes: list[list[_Checked]] = [[] for _ in images]
    limiter, done, unreadable = anyio.CapacityLimiter(AT_ONCE), 0, 0

    async def read(index: int) -> None:
        nonlocal done, unreadable
        async with limiter:
            there = await annotations_of(api, images[index])
        rows = there["detections"] + there["segmentations"]
        shapes[index] = _checked(rows, images[index])
        unreadable += len(rows) - len(shapes[index])
        done += 1
        if done % 10 == 0 or done == len(images):
            await ctx.report_progress(done, len(images), "Images checked")

    await asyncio.gather(*(read(index) for index in range(len(images))))
    found = await asyncio.to_thread(_look_at, shapes)

    labels = Labels(job["labels"])
    found, note = _without_meant_pairs(found, shapes, labels)
    if unreadable:
        skipped = f"Not checked, as they are stored without corners: {unreadable} outlines"
        note = f"{note}. {skipped}" if note else skipped
    if kinds:
        found = [one for one in found if one.kind in kinds]
    found.sort(key=lambda one: (MISTAKES.index(one.kind), -one.weight))
    counts = Counter(one.kind for one in found)
    return Check(
        job_id=job["id"],
        images_checked=len(images),
        shapes_checked=sum(map(len, shapes)),
        found={kind: counts[kind] for kind in MISTAKES if counts[kind]},
        findings=[
            Finding(
                kind=one.kind,
                image_id=one.shapes[0].image.id,
                filename=one.shapes[0].image.filename,
                annotation_ids=[shape.id for shape in one.shapes],
                labels=list(dict.fromkeys(labels.name_of(shape.label_id) for shape in one.shapes)),
                why=one.why,
            )
            for one in found[:limit]
        ],
        note=note,
        next_cursor=next_cursor,
    )


def _without_meant_pairs(
    found: list[_Found], shapes: list[list[_Checked]], labels: Labels
) -> tuple[list[_Found], str | None]:
    """Leave out pairs of labels that go together on most objects, such as vehicle and car, and say so."""
    used = Counter(shape.label_id for of_image in shapes for shape in of_image)
    pairs = Counter(
        frozenset(shape.label_id for shape in one.shapes)
        for one in found
        if one.kind == "two_labels"
    )
    meant = {
        pair: count
        for pair, count in pairs.items()
        if count >= max(MEANT_TOGETHER, math.ceil(min(used[label] for label in pair) / 2))
    }
    if not meant:
        return found, None
    kept = [
        one
        for one in found
        if one.kind != "two_labels"
        or frozenset(shape.label_id for shape in one.shapes) not in meant
    ]
    listed = "; ".join(
        f"{' and '.join(sorted(map(labels.name_of, pair)))} on {count} objects"
        for pair, count in meant.items()
    )
    return kept, f"Not listed, as they seem meant to go together: {listed}"
