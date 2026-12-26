"""Images: finding them, looking at them, and tagging them. This is how the agent sees."""

import asyncio
import math
from collections import Counter
from collections.abc import Awaitable, Iterable, Sequence
from dataclasses import dataclass
from typing import Annotated, Any, Literal
from urllib.parse import quote
from uuid import UUID

import anyio
from mcp.server.mcpserver import Context, Elicit, Resolve
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import CallToolResult
from PIL import Image, ImageDraw, ImageFont, ImageOps
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from ..client import Api, ApiError, ids
from ..filters import ImageFilter
from ..geometry import Box, box_of, clamp
from ..lookups import JobImage, Labels, find_image, project_labels, project_tags, tag_ids
from ..pictures import AT_ONCE, annotations_of, job_picture, marks_of, pool_thumbnail
from ..pictures import percent as percent_of
from ..render import LEAST_SIDE, WHOLE, Mark, Tile, contact_sheet, draw, image_content, open_image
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
from .projects import Color, ProjectId

toolset = Toolset("images")

#: The most shapes of an image that api-core lists in a search.
MOST_BOXES, MOST_OUTLINES = 500, 200
#: With more shapes than this, or on a narrower picture, names hide too much, so only the numbers are drawn.
NAMED_SHAPES, NAMED_WIDTH = 15, 400
#: A region smaller than this many pixels is a blur without anything around it.
LEAST_REGION = 64

ImageId = Annotated[UUID, Field(description="From search_images, or the image's id in a job")]
Page = Annotated[int, Field(ge=1)]
Show = Annotated[
    Literal["both", "labels", "suggestions", "none"],
    Field(description="What to draw. Suggestions are what models found and nobody accepted yet"),
]


class FoundImage(BaseModel):
    id: UUID = Field(description="Every tool takes it as image_id")
    filename: str
    width: int | None
    height: int | None
    labels: dict[str, int] = Field(
        description="Boxes and outlines per label, over all jobs of the project"
    )
    shapes: int = Field(description="Boxes and outlines in all, also when `labels` stops at 500")
    open_suggestions: int
    tags: list[str]


def _found(row: dict[str, Any]) -> dict[str, Any]:
    summary = row.get("annotation_summary") or {}
    # `bboxes` has the box of every outline too, after the drawn boxes, so each shape is in it once
    counts = Counter(box["label_name"] or "unknown label" for box in summary.get("bboxes") or [])
    return {
        "id": row["id"],
        "filename": row["filename"],
        "width": row["width"],
        "height": row["height"],
        "labels": dict(counts.most_common()),
        "shapes": summary.get("detection_count", 0) + summary.get("segmentation_count", 0),
        "open_suggestions": (summary.get("suggestions") or {}).get("count", 0),
        "tags": [tag["name"] for tag in row["tags"]],
    }


async def _explore(
    api: Api, project_id: int, outlines: bool = False, boxes: bool = True, **query: Any
) -> dict:
    return await api.get(
        f"/projects/{project_id}/explore",
        include_bboxes=boxes,
        include_polygons=outlines,
        max_bboxes_per_image=MOST_BOXES,
        max_polygons_per_image=MOST_OUTLINES,
        **query,
    )


async def _images_by_id(
    api: Api, project_id: int, image_ids: Sequence[UUID], shapes: bool = False
) -> list[dict[str, Any]]:
    """Images of the project by either of their ids, each once, in the order given."""
    wanted = list(dict.fromkeys(ids(image_ids)))

    async def look(pool_ids: list[str]) -> dict[str, dict[str, Any]]:
        if not pool_ids:
            return {}
        page = await _explore(
            api, project_id, shapes, shapes, image_uids=pool_ids, page_size=len(pool_ids)
        )
        return {row["id"]: row for row in page["images"]}

    at_once = anyio.CapacityLimiter(AT_ONCE)

    async def pool_id(job_image_id: str) -> str | None:
        async with at_once:
            try:
                return (await api.get(f"/images/{job_image_id}"))["shared_image_id"]
            except ApiError as error:
                if error.status != 404:
                    raise
                return None

    rows = await look(wanted)
    others = [image_id for image_id in wanted if image_id not in rows]
    in_pool = dict(zip(others, await asyncio.gather(*map(pool_id, others)), strict=True))
    rows |= await look([found for found in in_pool.values() if found and found not in rows])
    found = {image_id: rows.get(in_pool.get(image_id) or image_id) for image_id in wanted}
    if unknown := [image_id for image_id, row in found.items() if row is None]:
        raise ToolError(f"Not among the images of project {project_id}: {', '.join(unknown)}")
    return list({row["id"]: row for row in found.values() if row}.values())


class FoundImages(BaseModel):
    images: list[FoundImage]
    total: int = Field(description="Images that match, on all pages")
    next_page: int | None


@toolset.tool("Search images", "read")
async def search_images(
    api: ApiDep,
    project_id: ProjectId,
    filter: ImageFilter | None = None,
    page: Page = 1,
    limit: Annotated[int, Field(ge=1, le=100)] = 20,
) -> FoundImages:
    """Find images of a project by label, tag, name, quality or progress, with what is on each. For a question about how many, `total` with limit 1 is enough. view_images shows the same search as pictures."""
    query = await (filter or ImageFilter()).params(api, project_id)
    answer = await _explore(api, project_id, **query, page=page, page_size=limit)
    return FoundImages(
        images=[FoundImage(**_found(row)) for row in answer["images"]],
        total=answer["total"],
        next_page=page + 1 if page * limit < answer["total"] else None,
    )


class Shape(BaseModel):
    number: str = Field(description="As drawn. S1, S2 are suggestions")
    id: UUID
    kind: Literal["box", "outline"]
    label: str
    box: list[float] | None = Field(description="x_min, y_min, x_max, y_max")
    percent: int | None = Field(description="Confidence")
    source: str = Field(description="manual, or the model that found it")


class ViewedImage(BaseModel):
    image_id: UUID
    job_id: int | None
    filename: str
    width: int | None
    height: int | None
    region: Box | None = Field(description="The part that is shown. Null is all of it")
    labels: int = Field(description="Boxes and outlines on the whole image")
    suggestions: int = Field(description="Open suggestions on the whole image")
    whole_image_labels: list[str] = Field(description="Labels given to the image as a whole")
    shapes: list[Shape]
    note: str | None = None


def _points(outline: Iterable[Sequence[float]] | None) -> list[list[float]]:
    # Nothing checks that a stored point has two numbers
    return [list(point[:2]) for point in outline or [] if len(point) >= 2]


def _touches(box: tuple[float, float, float, float], region: Box) -> bool:
    x_min, y_min, x_max, y_max = box
    return (
        x_min < region.x_max
        and x_max > region.x_min
        and y_min < region.y_max
        and y_max > region.y_min
    )


def _large_enough(region: Box, picture: Image.Image) -> Box:
    """The region, with some of what is around it if it has only a few pixels."""

    def side(low: float, high: float, pixels: int) -> tuple[float, float]:
        need = min(1.0, LEAST_REGION / pixels)
        if high - low >= need:
            return low, high
        low = min(clamp((low + high - need) / 2), 1 - need)
        return round(low, 4), round(clamp(low + need), 4)

    x_min, x_max = side(region.x_min, region.x_max, picture.width)
    y_min, y_max = side(region.y_min, region.y_max, picture.height)
    return Box(x_min=x_min, y_min=y_min, x_max=x_max, y_max=y_max)


async def _in_a_job(api: Api, image_id: UUID, job_id: int | None) -> JobImage | None:
    """The image as part of its job, or None when it is in no job. Several jobs, or the wrong one, are for the agent to sort out."""
    try:
        return await find_image(api, image_id, job_id)
    except ApiError:
        raise
    except ToolError:
        if job_id is None:
            jobs = await api.get(f"/shared-images/{image_id}/jobs")
            if not jobs:
                return None
            if len(jobs) == 1:
                # Archived, which matters for changes but not for looking
                return await find_image(api, image_id, jobs[0]["job_id"])
        raise


async def _pool_picture(api: Api, path: str) -> Image.Image:
    data = await api.fetch(f"/share/original/{quote(path)}")
    return await asyncio.to_thread(open_image, data)


async def _or_copy(
    api: Api, picture: Awaitable[Image.Image], path: str
) -> tuple[Image.Image, str | None]:
    """The picture, or a smaller copy and a note about it when the file is too large or of a kind that cannot be shown."""
    try:
        return await picture, None
    except ToolError as error:
        try:
            copy = await pool_thumbnail(api, path, "4x")
        except ToolError:
            raise error from None
        return copy, "The file cannot be shown, so this is a smaller copy without fine detail."


@toolset.tool("Look at an image", "read")
async def view_image(
    api: ApiDep,
    image_id: ImageId,
    job_id: Annotated[int | None, Field(description="Needed if it is in several jobs")] = None,
    region: Annotated[
        Box | None, Field(description="Zoom into this part. Leave some room around an object")
    ] = None,
    show: Show = "both",
    labels: Annotated[
        list[str] | None, Field(min_length=1, description="Draw only these, to see more clearly")
    ] = None,
    limit: Annotated[int, Field(ge=1, le=200, description="Shapes to number and list")] = 60,
) -> Annotated[CallToolResult, ViewedImage]:
    """Look at one image with its labels and suggestions drawn and numbered, and a list of what the numbers are. Use region to check small objects and edges in full resolution; the numbers stay the same."""
    image = await _in_a_job(api, image_id, job_id)
    notes: list[str | None] = []
    if image:
        (picture, note), there, known = await asyncio.gather(
            _or_copy(api, job_picture(api, image), image.path),
            annotations_of(api, image),
            project_labels(api, image.project_id),
        )
        facts = image.model_dump()
    else:
        facts = {"job_id": None, **await api.get(f"/shared-images/{image_id}")}
        path = facts["file_path"]
        picture, note = await _or_copy(api, _pool_picture(api, path), path)
        there, known = {}, Labels([])
        notes.append("It is in no job you can open, so it has no labels to draw.")
    notes.append(note)
    if poses := len(there.get("keypoints", [])):
        notes.append(f"Keypoint annotations, which are not drawn: {poses}.")

    labelled = [*there.get("detections", []), *there.get("segmentations", [])]
    # The API has no order. With the oldest first, a number stays the same when labels are added
    labelled.sort(key=lambda shape: (shape["created_at"], shape["id"]))
    suggested = there.get("predictions", [])
    chosen = [
        (f"{prefix}{number}", shape | {"polygon": _points(shape.get("polygon"))})
        for kind, prefix, shapes in (("labels", "", labelled), ("suggestions", "S", suggested))
        if show in ("both", kind)
        for number, shape in enumerate(shapes, 1)
    ]
    if labels:
        wanted = {known.id_of(name) for name in labels}
        others = len(chosen)
        chosen = [(number, shape) for number, shape in chosen if shape["label_id"] in wanted]
        if others := others - len(chosen):
            notes.append(f"Shapes with other labels: {others}.")
    if region:
        region = _large_enough(region, picture)
        inside = [
            (number, shape)
            for number, shape in chosen
            if (box := _box(shape)) and _touches(box, region)
        ]
        if outside := len(chosen) - len(inside):
            notes.append(f"Shapes outside this region: {outside}.")
        chosen = inside
    if (unlisted := len(chosen) - limit) > 0:
        notes.append(
            f"Drawn without a number and not listed: {unlisted} more. Look at a region, or raise limit."
        )

    part = region or WHOLE
    left, top, right, bottom = part.pixels(*picture.size)
    longest = max(right - left, bottom - top)
    side = min(api.settings.max_image_side, max(math.ceil(longest), LEAST_SIDE))
    with_names = len(chosen) <= NAMED_SHAPES and (right - left) / longest * side >= NAMED_WIDTH
    marks = []
    for place, (number, shape) in enumerate(chosen):
        for mark in marks_of([shape], known):
            text = f"{number} {known.name_of(shape['label_id'])}" if with_names else number
            mark.text = text if place < limit else ""
            marks.append(mark)
    shown = await asyncio.to_thread(draw, picture, _small_ones_last(marks), side, part)
    answer = ViewedImage(
        image_id=facts["id"],
        job_id=facts["job_id"],
        filename=facts["filename"],
        width=facts["width"],
        height=facts["height"],
        region=region,
        labels=len(labelled),
        suggestions=len(suggested),
        whole_image_labels=[known.name_of(tag["label_id"]) for tag in there.get("tags", [])],
        shapes=[
            Shape(
                number=number,
                id=shape["id"],
                kind="outline" if shape["polygon"] or "x_min" not in shape else "box",
                label=known.name_of(shape["label_id"]),
                box=[round(share, 3) for share in _box(shape) or []] or None,
                percent=percent_of(shape),
                source=shape.get("model_name") or shape["source"],
            )
            for number, shape in chosen[:limit]
        ],
        note=" ".join(filter(None, notes)) or None,
    )
    return with_pictures(answer, image_content(shown))


def _box(shape: dict[str, Any]) -> tuple[float, float, float, float] | None:
    """Its box, if it has a position at all: an outline can also be stored as a mask that is not drawn."""
    return box_of(shape) if shape["polygon"] or shape.get("x_min") is not None else None


def _small_ones_last(marks: Iterable[Mark]) -> list[Mark]:
    """In the order to draw them, so that no small shape or its number disappears under a large one."""

    def size(mark: Mark) -> float:
        x_min, y_min, x_max, y_max = box_of(mark.shape)
        return (x_max - x_min) * (y_max - y_min)

    return sorted(marks, key=size, reverse=True)


class _Numbered(BaseModel):
    number: int = Field(description="As written under the picture")


class SheetImage(FoundImage, _Numbered):  # In this order the number comes first
    pass


class ViewedImages(BaseModel):
    images: list[SheetImage]
    total: int = Field(description="Images that match, on all pages")
    next_page: int | None
    note: str | None = None


#: What `contact_sheet` puts around and below a picture.
GAP, BAR = 6, 22
THUMBNAILS = {256: "1x", 512: "2x", 768: "3x"}


@toolset.tool("Look over many images", "read")
async def view_images(
    api: ApiDep,
    project_id: ProjectId,
    filter: ImageFilter | None = None,
    image_ids: Annotated[
        list[UUID] | None, Field(min_length=1, max_length=16, description="Instead of a filter")
    ] = None,
    page: Page = 1,
    columns: Annotated[
        int,
        Field(ge=1, le=4, description="4 shows up to 16 images at once, 3 shows 9, 2 shows 4"),
    ] = 4,
    show: Show = "both",
) -> Annotated[CallToolResult, ViewedImages]:
    """Look over many images at once: numbered small pictures with their labels drawn in the color of the label, and which image each number is. The cheap way to get to know a dataset or to check labels; view_image shows one in detail."""
    if filter and image_ids:
        raise ToolError("Give either a filter or image_ids, not both")
    at_once = columns * columns
    if image_ids:
        found = await _images_by_id(api, project_id, image_ids, shapes=True)
        total, rows = len(found), found[(page - 1) * at_once : page * at_once]
    else:
        query = await (filter or ImageFilter()).params(api, project_id)
        answer = await _explore(api, project_id, True, **query, page=page, page_size=at_once)
        total, rows = answer["total"], answer["images"]

    first = (page - 1) * at_once + 1
    result = ViewedImages(
        images=[SheetImage(number=n, **_found(row)) for n, row in enumerate(rows, first)],
        total=total,
        next_page=page + 1 if page * at_once < total else None,
    )
    if not rows:
        result.note = "There are no images to show here."
        return with_pictures(result)

    if cut := [
        image.number for image, row in zip(result.images, rows, strict=True) if _is_cut(row)
    ]:
        result.note = f"Not all shapes are drawn on {', '.join(map(str, cut))}."
    shapes = [_previews(row, show) for row in rows]
    most = api.settings.max_image_side
    legend = _legend([shape for of_image in shapes for shape in of_image], most)
    columns = min(columns, math.ceil(math.sqrt(len(rows))))
    lines = math.ceil(len(rows) / columns)
    room = most - GAP - (legend.height if legend else 0)
    side = max(min((most - GAP) // columns - GAP, room // lines - GAP - BAR), 32)
    size = next((name for longest, name in THUMBNAILS.items() if side <= longest), "4x")
    limiter = anyio.CapacityLimiter(AT_ONCE)

    async def tile(image: SheetImage, row: dict[str, Any], marks: list[Mark]) -> Tile:
        async with limiter:
            try:
                picture = await pool_thumbnail(api, row["file_path"], size)
                picture = ImageOps.contain(picture, (side, side), Image.Resampling.LANCZOS)
            except ToolError:
                blank = Image.new("RGB", (side, side), "#CBD5E1")
                return Tile(blank, f"{image.number} (cannot be shown) {image.filename}")
        return Tile(picture, f"{image.number} {image.filename}", marks)

    tiles = await asyncio.gather(*map(tile, result.images, rows, map(_plain_marks, shapes)))
    sheet = await asyncio.to_thread(contact_sheet, tiles, columns, side)
    if legend:
        whole = Image.new("RGB", (most, sheet.height + legend.height), "#FFFFFF")
        whole.paste(legend, (0, 0))
        whole.paste(sheet, (0, legend.height))
        sheet = whole
    return with_pictures(result, image_content(sheet))


@dataclass
class _Preview:
    """A shape as searching gives it, with the name and the color of its label."""

    shape: dict[str, Any]
    is_suggestion: bool


def _previews(row: dict[str, Any], show: str) -> list[_Preview]:
    summary = row.get("annotation_summary") or {}
    suggested = summary.get("suggestions") or {}
    # The boxes of the outlines come after those that were drawn as boxes
    boxes = (summary.get("bboxes") or [])[: summary.get("detection_count", 0)]
    found = []
    if show in ("both", "labels"):
        found += [_Preview(shape, False) for shape in (*boxes, *(summary.get("polygons") or []))]
    if show in ("both", "suggestions"):
        of_models = (*(suggested.get("bboxes") or []), *(suggested.get("polygons") or []))
        found += [_Preview(shape, True) for shape in of_models]
    for one in found:
        one.shape = one.shape | {"polygon": _points(one.shape.get("points"))}
    return [one for one in found if _box(one.shape)]


def _is_cut(row: dict[str, Any]) -> bool:
    summary = row.get("annotation_summary") or {}
    return (
        summary.get("detection_count", 0) > MOST_BOXES
        or summary.get("segmentation_count", 0) > MOST_OUTLINES
        or (summary.get("suggestions") or {}).get("truncated", False)
    )


def _plain_marks(found: Iterable[_Preview]) -> list[Mark]:
    """Without words, which at this size would hide the picture."""
    return _small_ones_last(
        Mark(one.shape, color=one.shape["label_color"], dashed=one.is_suggestion) for one in found
    )


def _legend(found: Sequence[_Preview], width: int) -> Image.Image | None:
    """Which color is which label, for the top of a contact sheet."""
    if not found:
        return None
    used = Counter((one.shape["label_name"], one.shape["label_color"]) for one in found)
    entries = [(name or "unknown label", color) for (name, color), _ in used.most_common(24)]
    if len(used) > len(entries):
        entries.append((f"and {len(used) - len(entries)} more labels", None))
    if any(one.is_suggestion for one in found):
        entries.append(("dashed: a suggestion", None))

    font, line, swatch = ImageFont.load_default(15), 24, 14
    strip = Image.new("RGB", (width, line * len(entries) + GAP), "#FFFFFF")
    pen = ImageDraw.Draw(strip)
    x, y = GAP, GAP
    for text, color in entries:
        needed = (swatch + 5 if color else 0) + pen.textlength(text, font=font) + 18
        if x > GAP and x + needed > width:
            x, y = GAP, y + line
        if color:
            pen.rectangle((x, y + 2, x + swatch, y + 2 + swatch), fill=color)
            x += swatch + 5
            needed -= swatch + 5
        pen.text((x, y), text, fill="#0F172A", font=font)
        x += needed
    return strip.crop((0, 0, width, y + line))


class Tag(BaseModel):
    name: str
    category: str | None = Field(
        description="An image has at most one tag of a category. Null is a tag without a category"
    )
    images: int = Field(description="Images that have it")
    id: UUID | None = Field(None, description="Given when another tag has the same name")


class TagList(BaseModel):
    tags: list[Tag]
    total: int
    categories: list[str]


#: The category of tags that belong to none. api-core gives every project one of this name.
FREE = "uncategorized"


async def _tag_categories(api: Api, project_id: int) -> list[dict[str, Any]]:
    return await api.get(f"/projects/{project_id}/tag-categories")


def _category_name(category: dict[str, Any]) -> str:
    return category["display_name"] or category["name"]


@toolset.tool("List tags", "read")
async def list_tags(
    api: ApiDep,
    project_id: ProjectId,
    search: Annotated[str | None, Field(max_length=100, description="Part of the name")] = None,
    limit: Annotated[int, Field(ge=1, le=500)] = 100,
) -> TagList:
    """The tags images of a project can have, most used first. Tags describe a whole image, such as night or blurred; what is on an image are labels, which get_project lists."""
    rows, categories = await asyncio.gather(
        api.get(f"/projects/{project_id}/tags", include_usage_count=True),
        _tag_categories(api, project_id),
    )
    names = {row["id"]: _category_name(row) for row in categories if row["name"] != FREE}
    same = Counter(row["name"].casefold() for row in rows)
    found = [
        Tag(
            name=row["name"],
            category=names.get(row["category_id"]),
            images=row["usage_count"] or 0,
            id=row["id"] if same[row["name"].casefold()] > 1 else None,
        )
        for row in rows
        if (search or "").casefold() in row["name"].casefold()
    ]
    found.sort(key=lambda tag: -tag.images)
    return TagList(tags=found[:limit], total=len(found), categories=list(names.values()))


ShortName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class NewTag(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: ShortName
    category: ShortName | None = Field(
        None,
        description="Such as weather, for tags that rule each other out. Created if it is missing. Left out, the tag has no category",
    )
    color: Color | None = None


class SavedTags(BaseModel):
    created: list[str]
    unchanged: list[str]
    new_categories: list[str]


@toolset.tool("Add tags to a project", "write", idempotent=True)
async def save_tags(
    api: ApiDep,
    project_id: ProjectId,
    tags: Annotated[list[NewTag], Field(min_length=1, max_length=50)],
) -> SavedTags:
    """Add tags that images of the project can then get with tag_images. One that exists by that name, in that category if you name one, is not added again."""
    rows, category_rows = await asyncio.gather(
        project_tags(api, project_id), _tag_categories(api, project_id)
    )
    categories = {_category_name(row).casefold(): row["id"] for row in category_rows}
    categories |= {row["name"].casefold(): row["id"] for row in category_rows}
    there = {(row["name"].casefold(), row["category_id"]) for row in rows}
    done = SavedTags(created=[], unchanged=[], new_categories=[])
    for tag in tags:
        name = tag.name.casefold()
        if tag.category is None:
            category_id = None
            known = any(name == other for other, _ in there)
        else:
            if tag.category.casefold() not in categories:
                new = await api.post(
                    f"/projects/{project_id}/tag-categories", {"name": tag.category}
                )
                categories[tag.category.casefold()] = new["id"]
                done.new_categories.append(tag.category)
            category_id = categories[tag.category.casefold()]
            known = (name, category_id) in there
        if known:
            done.unchanged.append(tag.name)
            continue
        body = {"name": tag.name, "category_id": category_id, "color": tag.color}
        row = await api.post(
            f"/projects/{project_id}/tags",
            {field: value for field, value in body.items() if value is not None},
        )
        there.add((name, row["category_id"]))
        done.created.append(tag.name)
    return done


@dataclass
class _Tagging:
    """What a call of tag_images is about to do."""

    #: Which images, and which tags, as the bulk routes want it.
    body: dict[str, Any]
    names: list[str]
    images: int
    #: Tags the images would lose, by the name of the tag or of its category.
    lost: dict[str, int]


async def _plan_tagging(
    api: ApiDep,
    project_id: int,
    tags: list[str],
    image_ids: list[UUID] | None,
    filter: ImageFilter | None,
    remove: bool,
) -> _Tagging:
    if (image_ids is None) == (filter is None):
        raise ToolError("Give either image_ids or a filter. An empty filter is every image")
    wanted = list(dict.fromkeys(await tag_ids(api, project_id, tags)))
    rows, categories = await asyncio.gather(
        project_tags(api, project_id), _tag_categories(api, project_id)
    )
    by_id = {str(row["id"]): row for row in rows}
    category_of = {row["id"]: _category_name(row) for row in categories if row["name"] != FREE}
    # Two categories can have a tag of the same name, so the user has to see which one it is
    name_of = {
        tag_id: f"{row['name']} ({category})"
        if (category := category_of.get(row["category_id"]))
        else row["name"]
        for tag_id, row in by_id.items()
    }
    names = [name_of[tag_id] for tag_id in wanted]

    if image_ids is not None:
        pool_ids = [row["id"] for row in await _images_by_id(api, project_id, image_ids)]
        query: dict[str, Any] = {"image_uids": pool_ids}
        body: dict[str, Any] = {"shared_image_ids": pool_ids}
    else:
        query = await filter.params(api, project_id)
        body = {"scope": {"filters": query}}
    body["tag_ids"] = wanted

    if remove:
        # Counts how many of these images have each tag. The preview of the API is only about adding
        seen = await api.get(f"/projects/{project_id}/explore/sidebar", **query)
        lost = {
            name_of[tag["id"]]: tag["count"]
            for tag in seen["tags"]
            if tag["id"] in wanted and tag["count"]
        }
        if not lost:
            raise ToolError(
                f"None of these {seen['filtered_images']} images has {_quoted(names)}. Nothing to remove"
            )
        return _Tagging(body, names, seen["filtered_images"], lost)

    for category_id, category in category_of.items():
        rivals = [name_of[one] for one in wanted if by_id[one]["category_id"] == category_id]
        if len(rivals) > 1:
            raise ToolError(
                f"An image can have only one tag of the category {category!r}. Choose one of {_quoted(rivals)}"
            )
    preview = await api.post(f"/projects/{project_id}/images/bulk-tag/preview", body)
    return _Tagging(body, names, preview["total_images"], preview["conflicts_by_label"])


def _quoted(names: Iterable[str]) -> str:
    return ", ".join(map(quoted, names))


def _tagging_question(plan: _Tagging, image_ids: list[UUID] | None, remove: bool) -> str | None:
    """What to ask, or None when nothing is lost and the agent named every image."""
    # In a fixed order, so that the question is the same when the call is resumed
    lost = sorted(plan.lost.items())
    if remove:
        losses = ", ".join(f"{quoted(name)} from {count}" for name, count in lost)
        return f"Remove tags from images: {losses}?"
    if image_ids is not None and not plan.lost:
        return None
    question = f"Tag {plan.images} images with {_quoted(plan.names)}?"
    if plan.lost:
        losses = ", ".join(f"{count} of {quoted(name)}" for name, count in lost)
        question += f" This replaces tags they have now, because an image has one tag per category: {losses}."
    return question


def _agree_to_tag(
    ctx: Context,
    plan: Annotated[_Tagging, Resolve(_plan_tagging)],
    image_ids: list[UUID] | None,
    remove: bool,
    confirm: str | None,
) -> Confirmation | Elicit[Confirmation]:
    question = _tagging_question(plan, image_ids, remove)
    return ask_user(ctx, question, confirm) if question else Confirmation(confirm=True)


class TaggedImages(BaseModel):
    images: int = Field(description="Images this was about, also those that needed no change")
    tags: list[str]
    replaced: int = Field(description="Other tags of the same category that were taken off")
    removed: int


@toolset.tool("Tag images", "destructive", idempotent=True)
async def tag_images(
    api: ApiDep,
    project_id: ProjectId,
    tags: Annotated[
        list[str],
        Field(min_length=1, max_length=20, description="By name. save_tags adds new ones"),
    ],
    plan: Annotated[_Tagging, Resolve(_plan_tagging)],
    answer: Annotated[Answer, Resolve(_agree_to_tag)],
    image_ids: Annotated[list[UUID] | None, Field(min_length=1, max_length=200)] = None,
    filter: Annotated[
        ImageFilter | None, Field(description="Every image that matches, instead of image_ids")
    ] = None,
    remove: Annotated[bool, Field(description="Take the tags off instead")] = False,
    confirm: ConfirmFlag = None,
) -> TaggedImages:
    """Put tags on images, or take them off. The user is asked first when a filter chooses the images, and when tags would be lost: an image keeps one tag per category."""
    require(answer)
    now = await _plan_tagging(api, project_id, tags, image_ids, filter, remove)
    check_unchanged(
        _tagging_question(plan, image_ids, remove), _tagging_question(now, image_ids, remove)
    )
    path = f"/projects/{project_id}/images/bulk-tag"
    if remove:
        done = await api.delete(path, plan.body)
        # Older versions of the API report what they removed as added
        removed = done.get("tags_removed", done["tags_added"])
        return TaggedImages(
            images=done["images_affected"], tags=plan.names, replaced=0, removed=removed
        )
    done = await api.post(path, plan.body)
    return TaggedImages(
        images=done["images_affected"], tags=plan.names, replaced=done["tags_replaced"], removed=0
    )
