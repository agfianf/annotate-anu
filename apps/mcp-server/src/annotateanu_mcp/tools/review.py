"""Quality reviews: judging finished labels, by whole images or by single objects."""

import asyncio
from collections import Counter
from math import ceil, sqrt
from typing import Annotated, Any, Literal
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

import anyio
from mcp.server.mcpserver import Context, Elicit, Resolve
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import CallToolResult
from PIL import Image, ImageOps
from pydantic import BaseModel, ConfigDict, Field

from ..client import Api
from ..geometry import Box, box_of, clamp
from ..lookups import find_image, job_of, project_labels
from ..pictures import AT_ONCE, annotations_of, job_picture, pool_thumbnail
from ..render import Mark, Tile, contact_sheet, draw, image_content, open_image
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

toolset = Toolset("review")

Mode = Literal["whole_images", "single_objects"]
Verdict = Literal["good", "refine", "bad"]
#: What the API calls the two ways to review.
API_MODES = {"whole_images": "instance", "single_objects": "roi"}
MODES = {api_mode: mode for mode, api_mode in API_MODES.items()}
#: The reasons that the web app offers. Results are grouped by them, so they have to be spelled alike.
REASONS = ("Loose outline", "Missing object", "Wrong label", "Extra object")
NEEDS_WORK = ("refine", "bad", "disputed")
SHEET_WIDTH = 1536
#: A cut-out shows at least so many pixels of the picture, or it is a blur.
LEAST_CUT = 40
#: With more shapes than this on a small picture their names would hide it.
NAMED_SHAPES = 12
NO_LABEL = "no label"

SessionId = Annotated[UUID, Field(description="From list_reviews or start_review")]
Item = Annotated[UUID, Field(description="The `item` that view_review_items gave")]


class Progress(BaseModel):
    judged: int = Field(description="Items with a verdict of anybody")
    total: int
    verdicts: dict[str, int] = Field(
        description="Items by the verdict of most reviewers: good, refine, bad, or disputed when they disagree"
    )
    waiting_for_more_votes: int = Field(
        description="Judged, but with fewer votes than each item needs, or without agreement yet"
    )


class Review(Progress):
    session_id: UUID
    name: str
    mode: Mode
    project_id: int
    job_id: int | None = Field(description="Null when it covers the whole project")
    votes_per_item: int


def _counts(session: dict[str, Any], stats: dict[str, Any]) -> dict[str, Any]:
    total = session["total_crops"] if session["mode"] == "roi" else session["total_items"]
    return {
        "judged": stats["reviewed"],
        # Labels can be deleted after they were judged
        "total": max(total or 0, stats["reviewed"]),
        "verdicts": stats["by_verdict"],
        "waiting_for_more_votes": stats["reviewed"] - stats["settled"],
    }


def _about(session: dict[str, Any]) -> dict[str, Any]:
    return {
        "session_id": session["id"],
        "name": session["name"],
        "mode": MODES[session["mode"]],
        "project_id": session["project_id"],
        "job_id": session["job_id"],
        "votes_per_item": (session["config"] or {}).get("replicas", 1),
        **_counts(session, session["stats"]),
    }


async def _session(api: Api, session_id: UUID) -> dict[str, Any]:
    return await api.get(f"/qc/sessions/{session_id}")


class ReviewList(BaseModel):
    reviews: list[Review]
    total: int


@toolset.tool("List quality reviews", "read")
async def list_reviews(
    api: ApiDep,
    project_id: Annotated[int, Field(ge=1)],
    limit: Annotated[int, Field(ge=1, le=100)] = 25,
) -> ReviewList:
    """The quality reviews of a project with their progress, newest first."""
    sessions = await api.get("/qc/sessions", project_id=project_id)
    return ReviewList(
        reviews=[Review(**_about(session)) for session in sessions[:limit]], total=len(sessions)
    )


class Started(Review):
    note: str | None = None


@toolset.tool("Start a quality review", "write")
async def start_review(
    api: ApiDep,
    project_id: Annotated[int, Field(ge=1)],
    name: Annotated[str, Field(min_length=1, max_length=255)],
    mode: Annotated[
        Mode,
        Field(
            description="whole_images: is everything on an image labelled well? single_objects: cut-outs of outlined objects, to spot wrong labels. Boxes have no cut-outs"
        ),
    ],
    job_id: Annotated[
        int | None, Field(ge=1, description="Only this job. Left out, the whole project")
    ] = None,
    votes_per_item: Annotated[
        int,
        Field(
            ge=1,
            le=5,
            description="Different accounts that have to judge an item. With 1 your own verdict decides. Choose 2 or more for people to judge as well",
        ),
    ] = 1,
) -> Started:
    """Start a quality review of finished labels. See list_reviews first for one to continue, then judge with view_review_items and judge_items."""
    body = {"project_id": project_id, "name": name, "mode": API_MODES[mode], "job_id": job_id}
    if votes_per_item > 1:
        body["config"] = {
            "replicas": votes_per_item,
            "agreement_threshold": 0.66,
            "max_votes": max(3, votes_per_item),
        }
    created = await api.post("/qc/sessions", body)
    about = _about(await _session(api, created["id"]))
    note = None
    if not about["total"]:
        what = "outlines" if mode == "single_objects" else "boxes or outlines"
        note = f"There is nothing to judge yet: no {what} here"
        if mode == "single_objects":
            note += ". If there are boxes, review whole_images instead"
    return Started(**about, note=note)


class ReviewItem(BaseModel):
    number: int = Field(description="As on the picture")
    item: UUID = Field(description="For judge_items")
    filename: str
    labels: dict[str, int] = Field(description="What it is labelled as, and how often")
    image_id: UUID | None = Field(None, description="The image a single object is on")


class ReviewItems(BaseModel):
    session_id: UUID
    mode: Mode
    items: list[ReviewItem]
    left_for_you: int = Field(description="Not judged by this account yet, these included")
    labels: dict[str, int] | None = Field(
        None, description="Objects per label in the whole review, for `label`"
    )


def _marks(shapes: list[dict[str, Any]]) -> list[Mark]:
    """The shapes of an image, each with its label, or with many shapes only the first of each label: that explains its color."""
    marks, named = [], set()
    for shape in shapes:
        where = {"polygon": shape.get("polygon")}
        if shape["type"] == "bbox":
            where = dict(zip(("x_min", "y_min", "x_max", "y_max"), shape["bbox"], strict=True))
        elif not where["polygon"]:
            continue
        name = shape["label_name"] or NO_LABEL
        text = name if len(shapes) <= NAMED_SHAPES or name not in named else ""
        named.add(name)
        marks.append(Mark(where, text, shape["label_color"] or "#64748B"))
    return marks


async def _whole_image(api: Api, row: dict[str, Any], side: int) -> Image.Image:
    if row["thumbnail_url"]:
        size = "2x" if side <= 512 else "3x" if side <= 768 else "4x"
        return await pool_thumbnail(api, row["s3_key"], size)
    # Older images are not in the pool
    data = await api.fetch(f"/jobs/{row['job_id']}/images/{row['image_id']}/file")
    return await asyncio.to_thread(open_image, data)


async def _outlined(
    api: Api, image_id: str, rows: list[dict[str, Any]], side: int
) -> dict[str, Image.Image]:
    """Objects of one image, cut out with what is around them and with their outline drawn: whether it is loose cannot be judged without it."""
    image = await find_image(api, UUID(image_id))
    picture, there = await asyncio.gather(job_picture(api, image), annotations_of(api, image))
    shapes = {shape["id"]: shape for shape in there["segmentations"] if shape.get("polygon")}
    cut = {}
    for row in rows:
        if shape := shapes.get(row["item_key"]):
            region = _around(shape, picture)
            mark = Mark(shape, color=row.get("label_color") or "#E11D48")
            cut[row["item_key"]] = await asyncio.to_thread(draw, picture, [mark], side, region)
    return cut


def _around(shape: dict[str, Any], picture: Image.Image) -> Box:
    """A square around a shape, with a fifth of its size on each side and never less than a few pixels."""
    left, top, right, bottom = box_of(shape)
    width, height = picture.size
    length = max((right - left) * width, (bottom - top) * height, LEAST_CUT) * 1.4
    x, y = (left + right) / 2, (top + bottom) / 2
    across, down = length / width / 2, length / height / 2
    return Box(
        x_min=clamp(x - across),
        y_min=clamp(y - down),
        x_max=clamp(x + across),
        y_max=clamp(y + down),
    )


async def _crop(api: Api, row: dict[str, Any], side: int) -> Image.Image:
    # The token in the address opens the picture to anybody, so it stays in here
    [token] = parse_qs(urlsplit(row["crop_url"]).query)["token"]
    data = await api.fetch(f"/qc/crop/{row['item_key']}", token=token)
    # Small objects come in their own few pixels, too small to see on a sheet
    return ImageOps.contain(await asyncio.to_thread(open_image, data), (side, side))


@toolset.tool("See what to judge next", "read")
async def view_review_items(
    api: ApiDep,
    session_id: SessionId,
    label: Annotated[
        str | None, Field(description="Only objects with this label. For reviews of single_objects")
    ] = None,
    limit: Annotated[int, Field(ge=1, le=24, description="Fewer are shown larger")] = 9,
) -> Annotated[CallToolResult, ReviewItems]:
    """The next items of a quality review that this account has not judged, as one numbered picture: images with their labels drawn, or cut-outs of single objects with their outline. Judge them with judge_items; until then the same ones come again. Use view_image to look closer."""
    session = await _session(api, session_id)
    path = f"/qc/sessions/{session_id}"
    is_objects = session["mode"] == "roi"
    counts = None
    if is_objects:
        label_id = None
        if label is not None:
            label_id = (await project_labels(api, session["project_id"])).id_of(label)
        page = await api.get(f"{path}/roi-tiles", limit=limit, label_id=label_id)
        rows, get_picture = page["tiles"], _crop
        counts = {row["label_name"] or NO_LABEL: row["count"] for row in page["classes"]}
    elif label is not None:
        raise ToolError("This review is about whole_images, which cannot be picked by label")
    else:
        page = await api.get(f"{path}/queue", limit=limit)
        rows, get_picture = page["items"], _whole_image

    columns = min(ceil(sqrt(1.5 * len(rows))), len(rows), 6 if is_objects else 5) or 1
    # The API makes cut-outs of at most 320 pixels
    side = min(SHEET_WIDTH // columns, 320 if is_objects else 1024)
    limiter = anyio.CapacityLimiter(AT_ONCE)
    outlined: dict[str, Image.Image] = {}

    async def cut(image_id: str) -> None:
        try:
            async with limiter:
                of_image = [row for row in rows if row["image_id"] == image_id]
                outlined.update(await _outlined(api, image_id, of_image, side))
        except (ToolError, ValueError):
            # The cut-out that the API makes, without an outline, is better than none
            pass

    if is_objects:
        await asyncio.gather(*map(cut, {row["image_id"] for row in rows}))

    async def tile(number: int, row: dict[str, Any]) -> Tile:
        caption = f"{number}  {row['label_name'] or NO_LABEL if is_objects else row['filename']}"
        if is_objects and (picture := outlined.get(row["item_key"])):
            return Tile(picture, caption, [])
        try:
            async with limiter:
                picture = await get_picture(api, row, side)
        except ToolError:
            return Tile(Image.new("RGB", (side, side), "#CBD5E1"), f"{caption} (no picture)")
        return Tile(picture, caption, _marks(row.get("shapes", [])))

    tiles = await asyncio.gather(*(tile(number, row) for number, row in enumerate(rows, 1)))
    answer = ReviewItems(
        session_id=session_id,
        mode=MODES[session["mode"]],
        items=[
            ReviewItem(
                number=number,
                item=row["item_key"],
                filename=row["filename"],
                labels=Counter(
                    shape["label_name"] or NO_LABEL
                    for shape in ([row] if is_objects else row["shapes"])
                ),
                image_id=row["image_id"] if is_objects else None,
            )
            for number, row in enumerate(rows, 1)
        ],
        left_for_you=page["remaining"],
        labels=counts,
    )
    if not tiles:
        return with_pictures(answer)
    sheet = await asyncio.to_thread(contact_sheet, tiles, columns, side)
    return with_pictures(answer, image_content(sheet, api.settings.max_image_side))


class ItemVerdict(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item: Item
    verdict: Verdict = Field(
        description="good: keep. refine: right, but has to be corrected. bad: unusable"
    )
    reason: str | None = Field(
        None,
        max_length=255,
        description=f"Why it is not good. If one fits, use: {', '.join(REASONS)}",
    )
    corrected_label: str | None = Field(
        None, description="What a single object really is. A label of the project, by name or id"
    )


class Judged(Progress):
    recorded: int
    already_judged: list[UUID] = Field(
        description="Left out, as this account has judged them before. Replace those only if the user wants it"
    )


async def _own_verdicts(api: Api, session_id: UUID) -> dict[str, str]:
    """What this account said so far, by item."""
    me, manifest = await asyncio.gather(
        api.get("/auth/me"), api.get(f"/qc/sessions/{session_id}/manifest")
    )
    return {
        entry["item"]: entry["votes"][me["id"]]
        for entry in manifest["entries"]
        if me["id"] in (entry["votes"] or {})
    }


async def _agree_to_replace(
    ctx: Context,
    api: ApiDep,
    session_id: UUID,
    verdicts: list[ItemVerdict],
    replace: bool,
    confirm: str | None,
) -> Confirmation | Elicit[Confirmation]:
    """The user judges with the same account, so an earlier verdict can be theirs."""
    if not replace:
        return Confirmation(confirm=True)
    session, own = await asyncio.gather(_session(api, session_id), _own_verdicts(api, session_id))
    count = len({str(one.item) for one in verdicts} & own.keys())
    if not count:
        return Confirmation(confirm=True)
    question = f"Replace {count} verdict{'s'[: count != 1]} that your account gave before in the review {quoted(session['name'])}? They can be your own."
    return ask_user(ctx, question, confirm)


@toolset.tool("Judge items of a review", "write", idempotent=True)
async def judge_items(
    api: ApiDep,
    session_id: SessionId,
    verdicts: Annotated[list[ItemVerdict], Field(min_length=1, max_length=100)],
    answer: Annotated[Answer, Resolve(_agree_to_replace)],
    replace: Annotated[
        bool,
        Field(description="Also change verdicts this account gave before. The user is asked first"),
    ] = False,
    confirm: ConfirmFlag = None,
) -> Judged:
    """Give verdicts on items of a quality review you have looked at with view_review_items. Your verdict is the vote of the signed-in account and weighs as much as a person's: where one vote per item is enough it decides alone, otherwise the majority does. A corrected_label is used by apply_review whatever the others voted."""
    require(answer)
    wanted = {str(one.item): one for one in verdicts}
    if len(wanted) < len(verdicts):
        raise ToolError("An item is in the list twice. Give one verdict for each")
    session, own = await asyncio.gather(_session(api, session_id), _own_verdicts(api, session_id))
    is_objects = session["mode"] == "roi"
    corrected = {key: one.corrected_label for key, one in wanted.items() if one.corrected_label}
    if corrected and not is_objects:
        raise ToolError(
            "corrected_label only works in reviews of single_objects. Here use refine with the reason Wrong label"
        )
    if any(wanted[key].verdict == "good" for key in corrected):
        raise ToolError("An item with a corrected_label is not good. Use refine")
    labels = await project_labels(api, session["project_id"]) if corrected else None
    label_ids = {key: labels.id_of(name) for key, name in corrected.items()} if labels else {}

    already = [] if replace else [key for key in wanted if key in own]
    keys = [key for key in wanted if key not in already]
    # In a review of images the item is the image. The API takes any other key without a word, so look the objects up
    image_of = {key: key for key in keys}
    if is_objects and keys:
        page = await api.get(f"/qc/sessions/{session_id}/roi-tiles", item_key=keys)
        image_of = {tile["item_key"]: tile["image_id"] for tile in page["tiles"]}
        if missing := [key for key in keys if key not in image_of]:
            raise ToolError(
                f"Nothing was recorded, as these are not in the review: {', '.join(missing)}"
            )

    stats = session["stats"]
    if keys:
        spelled = {reason.casefold(): reason for reason in REASONS}
        items = [
            {
                "item_key": key,
                # Without its image a verdict is left out when the review is applied
                "image_id": image_of[key],
                "verdict": wanted[key].verdict,
                "tag": spelled.get(reason.casefold(), reason)
                if (reason := (wanted[key].reason or "").strip())
                else None,
                "corrected_label_id": label_ids.get(key),
            }
            for key in keys
        ]
        done = await api.post(f"/qc/sessions/{session_id}/verdicts/bulk", {"items": items})
        stats = done["stats"]
    return Judged(recorded=len(keys), already_judged=already, **_counts(session, stats))


class Withdrawn(BaseModel):
    withdrawn: str = Field(description="The verdict that was taken back")
    votes_left: int = Field(description="Of other reviewers on this item")
    verdict_now: str | None = Field(description="From the votes that are left")


@toolset.tool("Take back a verdict", "write")
async def undo_verdict(api: ApiDep, session_id: SessionId, item: Item) -> Withdrawn:
    """Take back the verdict this account gave on an item of a quality review, so that it can be judged again. Verdicts of others stay."""
    own = (await _own_verdicts(api, session_id)).get(str(item))
    if own is None:
        raise ToolError("This account has given no verdict on this item")
    left = await api.post(f"/qc/sessions/{session_id}/undo", {"item_key": str(item)})
    now = left["consolidated"]
    return Withdrawn(withdrawn=own, votes_left=now["n_votes"], verdict_now=now["verdict"])


class WorkItem(BaseModel):
    item: str = Field(
        description="For single_objects this is the annotation_id for change_annotation and delete_annotations"
    )
    verdict: str
    reason: str | None
    filename: str | None = Field(description="Null when the image or the object is gone")
    label: str | None = Field(None, description="What a single object is labelled as now")
    image_id: UUID | None
    job_id: int | None


class ReviewResult(Review):
    agreement: float | None = Field(
        description="Mean share of reviewers behind the verdict of an item. 1 says little when each item has one vote"
    )
    reasons: dict[str, int] = Field(description="Why items need work, over all of them")
    needs_work: list[WorkItem]
    needs_work_total: int = Field(description="More than listed: ask with offset")
    link: str = Field(description="For a person to open")


@toolset.tool("See the result of a review", "read")
async def get_review(
    api: ApiDep,
    session_id: SessionId,
    reason: Annotated[
        str | None, Field(max_length=255, description="List only items with this reason")
    ] = None,
    limit: Annotated[int, Field(ge=1, le=100)] = 20,
    offset: Annotated[int, Field(ge=0)] = 0,
) -> ReviewResult:
    """How far a quality review is, how the verdicts are spread, how much reviewers agree, and which items need work and why."""
    path = f"/qc/sessions/{session_id}"
    session, page = await asyncio.gather(
        _session(api, session_id),
        api.get(f"{path}/items", verdict=NEEDS_WORK, limit=limit, offset=offset, tag=reason),
    )
    labels: dict[str, str] = {}
    there = [row["item_key"] for row in page["items"] if row["image_id"]]
    if session["mode"] == "roi" and there:
        tiles = await api.get(f"{path}/roi-tiles", item_key=there)
        labels = {tile["item_key"]: tile["label_name"] or NO_LABEL for tile in tiles["tiles"]}
    return ReviewResult(
        **_about(session),
        agreement=session["stats"]["avg_agreement"] if session["stats"]["reviewed"] else None,
        reasons={row["tag"]: row["count"] for row in page["reasons"]},
        needs_work=[
            WorkItem(
                item=row["item_key"],
                verdict=row["verdict"],
                reason=row["tag"],
                filename=row["filename"],
                label=labels.get(row["item_key"]),
                image_id=row["image_id"],
                job_id=row["job_id"],
            )
            for row in page["items"]
        ],
        needs_work_total=page["total"],
        link=api.web_link(f"/dashboard/qc?sessionId={session_id}"),
    )


JobStatus = Literal["in_progress", "completed", "review", "curate", "approved", "rejected"]


#: Where a job can go from each status, as api-core has it in `services/job_status.py`.
MOVES = {
    "pending": ("assigned", "in_progress"),
    "assigned": ("in_progress", "pending"),
    "in_progress": ("completed", "review", "pending"),
    "completed": ("review", "in_progress"),
    "review": ("curate", "approved", "rejected", "in_progress"),
    "curate": ("review", "approved", "in_progress"),
    "approved": ("review",),
    "rejected": ("in_progress", "review"),
}
#: The only moves that need no maintainer.
ANNOTATOR_MOVES = {
    ("pending", "in_progress"),
    ("assigned", "in_progress"),
    ("in_progress", "completed"),
}


async def _check_move(api: Api, project_id: int, now: str, target: str) -> None:
    """Refuse what the API would refuse, before the user is asked to agree to it."""
    if target not in MOVES.get(now, ()):
        raise ToolError(
            f"A review cannot move a job from {now} to {target}. Possible are: {', '.join(MOVES.get(now, ())) or 'none'}. Or leave job_status out, and use change_job to approve or return the job afterwards"
        )
    if (now, target) not in ANNOTATOR_MOVES:
        role = (await api.get(f"/projects/{project_id}"))["user_role"]
        if role not in ("owner", "maintainer"):
            raise ToolError(f"Only maintainers can move a job from {now} to {target}")


async def _application(api: ApiDep, session_id: UUID, job_status: JobStatus | None) -> str:
    """What applying the review does, as a question."""
    session = await _session(api, session_id)
    about = Review(**_about(session))
    if not about.judged:
        raise ToolError("Nothing is judged in this review yet, so there is nothing to apply")
    if job_status and about.job_id is None:
        raise ToolError(
            "This review covers a whole project, so it has no job to move. Leave job_status out"
        )
    spread = ", ".join(f"{count} {verdict}" for verdict, count in about.verdicts.items())
    what = "objects" if about.mode == "single_objects" else "images"
    question = f"Apply the review {quoted(about.name)}? {about.judged} of {about.total} {what} are judged and get marked with their verdict: {spread}."
    if about.waiting_for_more_votes:
        question += f" {about.waiting_for_more_votes} of them still wait for more votes."
    if about.mode == "single_objects":
        question += " Objects for which a reviewer gave another label get that label. How many those are cannot be told before."
    if job_status:
        now = (await job_of(api, about.job_id))["status"]
        await _check_move(api, about.project_id, now, job_status)
        question += f" Job {about.job_id} goes from {now} to {job_status}."
    return question


Application = Annotated[str, Resolve(_application)]


def _agree_to_apply(
    ctx: Context, asked: Application, confirm: str | None
) -> Confirmation | Elicit[Confirmation]:
    return ask_user(ctx, asked, confirm)


class Applied(BaseModel):
    marked: int = Field(description="Images or objects that carry their verdict now")
    relabelled: int
    job_id: int | None
    job_status: str | None = Field(description="Null when the job was not moved")


@toolset.tool("Apply a review", "destructive")
async def apply_review(
    api: ApiDep,
    session_id: SessionId,
    asked: Application,
    answer: Annotated[Answer, Resolve(_agree_to_apply)],
    job_status: Annotated[
        JobStatus | None,
        Field(
            description="Also move the job of the review, such as to in_progress for more work. approved and rejected are only possible from review; otherwise use change_job afterwards"
        ),
    ] = None,
    confirm: ConfirmFlag = None,
) -> Applied:
    """Write the verdicts of a quality review onto its images or objects, change labels that reviewers corrected, and move its job on if you say where to. Deletes nothing. The user is asked first."""
    require(answer)
    check_unchanged(asked, await _application(api, session_id, job_status))
    done = await api.post(f"/qc/sessions/{session_id}/sync", {"job_status": job_status})
    job = done["job"] or {}
    return Applied(
        marked=done["applied"]["tagged"],
        relabelled=done["applied"]["relabelled"],
        job_id=job.get("id"),
        job_status=job.get("status"),
    )
