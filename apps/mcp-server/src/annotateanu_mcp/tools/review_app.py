"""Deciding about suggestions in the chat: a page that the client shows, and the tools behind it.

A client that shows pages is asked to keep the page's own tools away from the model, but not every client does. The one that decides asks nobody, so it only works with a ticket. `open_review` puts that in the `_meta` of its answer, which goes to the page and not to the model, and only when the client says that it shows pages.
"""

import hmac
import secrets
import time
from hashlib import sha256
from typing import Annotated, Any
from uuid import UUID

from mcp.server.apps import client_supports_apps
from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import CallToolResult, TextContent
from pydantic import BaseModel, Field

from ..client import ids
from ..config import Settings
from ..geometry import box_of
from ..lookups import Labels, as_job_image, find_image, job_images, job_of
from ..pictures import annotations_of, job_picture, marks_of
from ..pictures import percent as percent_of
from ..render import draw, draw_large, image_content
from ..toolkit import ApiDep, Toolset, with_pictures
from .suggestions import decide_singly

toolset = Toolset("review_app")

PAGE = "ui://annotateanu/review.html"
#: Where the page finds what the model does not get.
META = "annotateanu/review"

#: Suggestions of one image that the model reads, and that the page shows.
LISTED, SHOWN = 40, 500
#: Images the page can go through without being opened again.
QUEUE = 1000
#: Corners of an outline on the page. More cannot be told apart there.
CORNERS = 160

#: Used when the settings have no key. Tickets then end with this process.
_OWN_KEY = secrets.token_bytes(32)
TICKET_HOURS = 24


def _seal(settings: Settings, job_id: int, ends: int) -> str:
    key = settings.state_key.get_secret_value().encode() if settings.state_key else _OWN_KEY
    return hmac.new(key, f"review:{job_id}:{ends}".encode(), sha256).hexdigest()


def _ticket(settings: Settings, job_id: int) -> str:
    ends = int(time.time()) + TICKET_HOURS * 3600
    return f"{job_id}.{ends}.{_seal(settings, job_id, ends)}"


def _job_of_ticket(settings: Settings, ticket: str) -> int:
    """The job that the ticket is for."""
    try:
        job_id, ends, seal = ticket.split(".")
        good = hmac.compare_digest(seal.encode(), _seal(settings, int(job_id), int(ends)).encode())
    except ValueError:
        good = False
    if not good:
        raise ToolError(
            "This review page has ended. Ask for the review again. Without the page use decide_suggestions, which asks the user"
        )
    if int(ends) < time.time():
        raise ToolError("This review page is too old. Ask for the review again")
    return int(job_id)


class Suggestion(BaseModel):
    number: int = Field(description="As on the picture")
    label: str
    percent: int | None = Field(description="Confidence of the model")


class Review(BaseModel):
    job_id: int
    image_id: UUID
    filename: str
    suggestions: list[Suggestion] = Field(description="The first of this image, the surest first")
    open_in_image: int
    open_in_job: int
    images_with_suggestions: int
    link: str = Field(description="The same image in the web app, for a person")
    next_step: str


@toolset.tool("Review suggestions with the user", "read", app=PAGE)
async def open_review(
    ctx: Context,
    api: ApiDep,
    job_id: Annotated[int, Field(ge=1)],
    image_id: Annotated[
        UUID | None,
        Field(description="Start with this image. Left out, the first with suggestions"),
    ] = None,
) -> Annotated[CallToolResult, Review]:
    """Let the user decide about the open suggestions of a job, one by one, on a page in the chat. Use it when a person should look at each. Without a page in this client it shows one image with numbered suggestions."""
    summary = await api.get(f"/jobs/{job_id}/predictions")
    waiting = set(summary["images"])
    if not waiting:
        raise ToolError(
            f"Job {job_id} has no open suggestions. find_objects, suggest_annotations and auto_label_job make some"
        )
    rows = []
    async for row in job_images(api, job_id):
        if row["id"] in waiting:
            rows.append(row)
            if len(rows) == min(len(waiting), QUEUE):
                break
    job = await job_of(api, job_id)
    if image_id is not None:
        image = await find_image(api, image_id, job_id)
    elif rows:
        image = as_job_image(rows[0], job["project_id"])
    else:
        raise ToolError(f"The images of job {job_id} have changed. Try again")
    labels = Labels(job["labels"])
    shapes = (await annotations_of(api, image))["predictions"]
    picture = draw_large(
        await job_picture(api, image), marks_of(shapes, labels), _side(api.settings)
    )

    has_page = client_supports_apps(ctx)
    answer = Review(
        job_id=job_id,
        image_id=image.id,
        filename=image.filename,
        suggestions=[
            Suggestion(
                number=number, label=labels.name_of(shape["label_id"]), percent=percent_of(shape)
            )
            for number, shape in enumerate(shapes[:LISTED], 1)
        ],
        open_in_image=len(shapes),
        open_in_job=summary["open"],
        images_with_suggestions=len(waiting),
        link=api.web_link(f"/annotation?jobId={job_id}&imageId={image.id}"),
        next_step=_next_step(api.settings, has_page),
    )
    result = with_pictures(answer, image_content(picture))
    if has_page:
        result.meta = {
            META: {
                "ticket": _ticket(api.settings, job_id),
                "queue": [row["id"] for row in rows],
                "can_decide": not api.settings.read_only,
            }
        }
    return result


def _next_step(settings: Settings, has_page: bool) -> str:
    if settings.read_only:
        return "This server only reads, so nothing can be decided here. The user decides in the web app, at the link"
    if has_page:
        return "The user sees a page and decides there. Do not decide for them; ask them to tell you when they are done"
    step = "This client shows no review page. Show the user the picture and ask. "
    if settings.toolsets and "suggestions" not in settings.toolsets:
        return f"{step}They decide in the web app, at the link"
    return f"{step}decide_suggestions takes a confidence, labels or whole images; to decide about single numbers the user opens the link"


def _side(settings: Settings) -> int:
    return min(settings.max_image_side, 1280)


class PageShape(BaseModel):
    label: str
    color: str
    points: list[tuple[float, float]] = Field(description="Corners, as shares of the picture")


class PageSuggestion(PageShape):
    id: UUID
    number: int
    percent: int | None
    model: str


class PageImage(BaseModel):
    image_id: UUID
    filename: str
    width: int
    height: int
    suggestions: list[PageSuggestion]
    more: int = Field(description="Suggestions left out because there are too many to show")
    labels: list[PageShape]
    link: str


def _points(shape: dict[str, Any]) -> list[tuple[float, float]]:
    x_min, y_min, x_max, y_max = box_of(shape)
    outline = shape.get("polygon") or [
        (x_min, y_min),
        (x_max, y_min),
        (x_max, y_max),
        (x_min, y_max),
    ]
    step = -(-len(outline) // CORNERS)
    return [(round(x, 4), round(y, 4)) for x, y in outline[::step]]


Ticket = Annotated[str, Field(description="Only the review page has it")]


@toolset.tool("Picture for the review page", "read", app=PAGE, visibility=("app",))
async def review_page_image(
    api: ApiDep, ticket: Ticket, image_id: UUID
) -> Annotated[CallToolResult, PageImage]:
    """For the review page only. To look at suggestions yourself use view_suggestions."""
    image = await find_image(api, image_id, _job_of_ticket(api.settings, ticket))
    labels = Labels((await job_of(api, image.job_id))["labels"])
    there = await annotations_of(api, image)
    drawn = [
        shape
        for shape in [*there["detections"], *there["segmentations"]]
        if shape.get("polygon") or shape.get("x_min") is not None
    ]
    open_ones = there["predictions"]
    page = PageImage(
        image_id=image.id,
        filename=image.filename,
        width=image.width,
        height=image.height,
        suggestions=[
            PageSuggestion(
                id=shape["id"],
                number=number,
                percent=percent_of(shape),
                model=shape["model_name"],
                label=labels.name_of(shape["label_id"]),
                color=labels.color_of(shape["label_id"]),
                points=_points(shape),
            )
            for number, shape in enumerate(open_ones[:SHOWN], 1)
        ],
        more=max(0, len(open_ones) - SHOWN),
        labels=[
            PageShape(
                label=labels.name_of(shape["label_id"]),
                color=labels.color_of(shape["label_id"]),
                points=_points(shape),
            )
            for shape in drawn[:SHOWN]
        ],
        link=api.web_link(f"/annotation?jobId={image.job_id}&imageId={image.id}"),
    )
    picture = draw(await job_picture(api, image), [], _side(api.settings))
    # The page reads the structured content, so the text does not repeat it
    text = TextContent(type="text", text=f"{image.filename}: {len(open_ones)} open suggestions")
    return CallToolResult(
        content=[image_content(picture), text], structured_content=page.model_dump(mode="json")
    )


class PageDecision(BaseModel):
    accepted: list[UUID]
    rejected: list[UUID]
    reopened: list[UUID]
    skipped: list[UUID] = Field(description="Left alone, because they are not as the page thought")


Chosen = Annotated[list[UUID], Field(max_length=SHOWN)]


@toolset.tool("Decide on the review page", "write", app=PAGE, visibility=("app",))
async def review_page_decide(
    api: ApiDep,
    ticket: Ticket,
    image_id: UUID,
    accept: Chosen = [],
    reject: Chosen = [],
    reopen: Chosen = [],
) -> PageDecision:
    """For the review page only, where a person decides. Use decide_suggestions, which asks the user."""
    image = await find_image(api, image_id, _job_of_ticket(api.settings, ticket))
    if set(accept) & set(reject):
        raise ToolError("A suggestion cannot be accepted and rejected at once")
    done = PageDecision(accepted=[], rejected=[], reopened=[], skipped=[])
    if reopen:
        answer = await api.post(f"/jobs/{image.job_id}/predictions/reopen", {"ids": ids(reopen)})
        done.reopened = [UUID(one) for one in answer["ids"]]
    if accept or reject:
        there = (await annotations_of(api, image))["predictions"]
        still_open = {UUID(shape["id"]): shape for shape in there}
        done.accepted = [one for one in accept if one in still_open]
        done.rejected = [one for one in reject if one in still_open]
        accepted = [still_open[one] for one in done.accepted]
        await decide_singly(api, image.job_id, {str(image.id): (accepted, done.rejected)})
    changed = {*done.accepted, *done.rejected, *done.reopened}
    done.skipped = [one for one in (*accept, *reject, *reopen) if one not in changed]
    return done
