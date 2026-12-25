"""Auto-label runs: a model looks at many images of a project on the server, while nobody has to wait for it."""

import asyncio
from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from mcp.server.mcpserver import Context, Elicit, Resolve
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, Field

from ..client import Api, ApiError
from ..filters import ImageFilter
from ..lookups import pick, project_labels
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
)
from .suggestions import SAM3, SAM3_NAME, Prompts, Threshold, registered_models, wanted_labels

toolset = Toolset("auto_label")

ACTIVE = ("waiting", "running")

ProjectId = Annotated[int, Field(ge=1)]
RunId = Annotated[UUID, Field(description="From start_auto_label_run or list_auto_label_runs")]
Status = Literal["waiting", "running", "done", "stopped", "failed"]
Action = Literal["stop", "continue", "retry_failed", "remove_open"]


class Run(BaseModel):
    run_id: UUID
    model: str
    looks_for: dict[str, str] = Field(description="What it looks for, and the label that gets")
    min_percent: int = Field(description="Less sure finds are left out")
    status: Status
    error: str | None = Field(description="Why it failed")
    runs_ahead: int | None = Field(
        description="While it waits: one run works at a time, in all projects together"
    )
    images: int
    images_done: int
    images_failed: int
    seconds_left: int | None = Field(description="While it works")
    suggested: int
    known: int = Field(description="Were there already, as labels or open suggestions")
    started_by: str | None
    created_at: datetime


def _run(row: dict[str, Any], label_names: dict[str, str]) -> dict[str, Any]:
    counts = row["images"]
    return {
        "run_id": row["id"],
        "model": row["model_name"],
        "looks_for": {
            item["name"]: label_names.get(item["label_id"], "a label that was deleted")
            for item in row["names"]
        },
        "min_percent": row["percent"],
        "status": row["status"],
        "error": row["error"],
        "runs_ahead": row["ahead"],
        "images": counts["total"],
        "images_done": counts["done"],
        "images_failed": counts["failed"],
        "seconds_left": row["seconds_left"],
        "suggested": row["suggested"],
        "known": row["known"],
        "started_by": row["created_by"],
        "created_at": row["created_at"],
    }


async def _label_names(api: Api, project_id: int) -> dict[str, str]:
    return {row["id"]: row["name"] for row in (await project_labels(api, project_id)).rows}


# --- Starting ---


class Sample(BaseModel):
    image_id: UUID
    filename: str


class StartedRun(BaseModel):
    images: int = Field(description="That the model looks at")
    left_out_in_no_task: int = Field(description="Suggestions belong to a job")
    left_out_in_approved_jobs: int
    samples: list[Sample] = Field(description="Some of the images, to try the prompts on")
    run: Run | None = Field(description="Null after a dry run")
    link: str = Field(description="The auto-label page of the project")


@toolset.tool("Label many images on the server", "write")
async def start_auto_label_run(
    api: ApiDep,
    project_id: ProjectId,
    prompts: Annotated[
        Prompts,
        Field(
            description='What to look for, one kind of thing each. A list of label names, or words with the label they stand for: {"delivery van": "Car"}. For a model that finds its own classes, the classes to keep'
        ),
    ],
    model: Annotated[str, Field(description="Name or id from list_models")] = SAM3,
    filter: Annotated[
        ImageFilter | None,
        Field(
            description="Left out, every image without labels. {} is every image, labelled ones too"
        ),
    ] = None,
    threshold: Threshold = 0.5,
    dry_run: Annotated[bool, Field(description="Only count the images")] = False,
) -> StartedRun:
    """Send SAM3 or a registered model over many images of a project. It works in the background, one run after the other, and what it finds waits as suggestions. Try the prompts with find_objects on some of the samples of a dry run first, then follow it with get_auto_label_run. Only for maintainers; for one job use auto_label_job."""
    labels, rows = await asyncio.gather(project_labels(api, project_id), registered_models(api))
    model_id = SAM3
    if model.strip().casefold() not in (SAM3, SAM3_NAME.casefold()):
        model_id = pick("model", model, rows)["id"]
    wanted = wanted_labels(prompts, labels, needs_labels=True)
    if filter is None:
        choice: dict[str, Any] = {"which": "unlabelled"}
    elif query := await filter.params(api, project_id):
        choice = {"which": "chosen", "scope": {"filters": query}}
    else:
        choice = {"which": "all"}

    path = f"/projects/{project_id}/auto-label"
    try:
        found = await api.post(f"{path}/selection", {"images": choice})
    except ApiError as error:
        if error.status != 403:
            raise
        raise ToolError(
            "Only maintainers of the whole project can start such a run. auto_label_job labels one job"
        ) from error
    started = StartedRun(
        images=found["count"],
        left_out_in_no_task=found["in_no_task"],
        left_out_in_approved_jobs=found["in_approved_jobs"],
        samples=[Sample(image_id=row["id"], filename=row["filename"]) for row in found["samples"]],
        run=None,
        link=api.web_link(f"/dashboard/projects/{project_id}?tab=auto-label"),
    )
    if dry_run:
        return started
    if not started.images:
        raise ToolError(
            f"No image to look at. Left out: {started.left_out_in_no_task} in no task, {started.left_out_in_approved_jobs} in approved jobs"
        )
    row = await api.post(
        f"{path}/runs",
        {
            "model_id": model_id,
            "names": [
                {"name": words, "label_id": label["id"]} for words, label in wanted.items() if label
            ],
            "images": choice,
            "percent": round(threshold * 100),
        },
    )
    started.run = Run(**_run(row, {str(label["id"]): label["name"] for label in labels.rows}))
    return started


# --- Following ---


class RunList(BaseModel):
    active: list[Run] = Field(description="Those that work or wait, in their order")
    earlier: list[Run] = Field(description="Newest first")
    total_earlier: int
    next_page: int | None


@toolset.tool("List auto-label runs", "read")
async def list_auto_label_runs(
    api: ApiDep,
    project_id: ProjectId,
    page: Annotated[int, Field(ge=1)] = 1,
    limit: Annotated[int, Field(ge=1, le=100)] = 10,
) -> RunList:
    """The auto-label runs of a project: those at work or in line, and earlier ones."""
    found, names = await asyncio.gather(
        api.get(f"/projects/{project_id}/auto-label/runs", limit=limit, offset=(page - 1) * limit),
        _label_names(api, project_id),
    )
    return RunList(
        active=[Run(**_run(row, names)) for row in found["active"]],
        earlier=[Run(**_run(row, names)) for row in found["earlier"]],
        total_earlier=found["total_earlier"],
        next_page=page + 1 if page * limit < found["total_earlier"] else None,
    )


class Outcome(BaseModel):
    label: str
    suggested: int
    decided: int
    right: int = Field(description="Of the decided ones, how many had the right label")


class JobToReview(BaseModel):
    job_id: int
    task: str
    open: int


class Failure(BaseModel):
    filename: str
    reason: str | None


class RunDetails(Run):
    open: int = Field(description="Suggestions that nobody has decided about yet")
    accepted: int
    corrected: int = Field(description="Accepted after somebody changed them")
    rejected: int
    labels: list[Outcome]
    jobs: list[JobToReview] = Field(description="Those with the most open suggestions")
    jobs_with_open: int
    failures: list[Failure] = Field(description="Some of the images that failed")


async def _read_run(api: Api, project_id: int, run_id: UUID) -> RunDetails:
    path = f"/projects/{project_id}/auto-label/runs/{run_id}"
    row, details, names = await asyncio.gather(
        api.get(path), api.get(f"{path}/details"), _label_names(api, project_id)
    )
    return RunDetails(
        **_run(row, names),
        **{key: details[key] for key in ("open", "accepted", "corrected", "rejected")},
        labels=[
            Outcome(
                label=one["name"],
                suggested=one["suggested"],
                decided=one["decided"],
                right=one["right"],
            )
            for one in details["labels"]
        ],
        jobs=[
            JobToReview(job_id=one["job_id"], task=one["task_name"], open=one["open"])
            for one in details["jobs"][:20]
        ],
        jobs_with_open=details["job_count"],
        failures=[
            Failure(filename=one["filename"], reason=one["error"])
            for one in details["failures"][:20]
        ],
    )


@toolset.tool("Follow an auto-label run", "read")
async def get_auto_label_run(api: ApiDep, project_id: ProjectId, run_id: RunId) -> RunDetails:
    """How far an auto-label run is, what people decided about its suggestions so far, and which jobs have open ones. A long run goes on by itself: tell the user how long it takes instead of asking again and again. Then view_suggestions and decide_suggestions work on each job."""
    return await _read_run(api, project_id, run_id)


# --- Steering ---


def _question(run: RunDetails, action: Action) -> str | None:
    """What to ask, or None. What cannot be done is refused before the user is asked about it."""
    is_active = run.status in ACTIVE
    if action == "stop" and not is_active:
        raise ToolError(f"This run is over already: {run.status}")
    if action in ("continue", "retry_failed") and is_active:
        raise ToolError(f"This run is {run.status} already")
    if action != "remove_open":
        return None
    if is_active:
        raise ToolError(f"This run is still {run.status}. Stop it first")
    if not run.open:
        raise ToolError("This run has no open suggestions")
    things = ", ".join(map(quoted, list(run.looks_for)[:5]))
    more = f" and {len(run.looks_for) - 5} more" if len(run.looks_for) > 5 else ""
    return f"Delete the {run.open} open suggestions of the run of {run.model} for {things}{more}, in {run.jobs_with_open} jobs? What was accepted stays. This cannot be undone."


def _agree(
    ctx: Context,
    run: Annotated[RunDetails, Resolve(get_auto_label_run)],
    action: Action,
    confirm: str | None,
) -> Confirmation | Elicit[Confirmation]:
    question = _question(run, action)
    return ask_user(ctx, question, confirm) if question else Confirmation(confirm=True)


class ChangedRun(BaseModel):
    run_id: UUID
    status: Status
    removed: int | None = Field(description="Suggestions that remove_open deleted")


@toolset.tool("Stop, continue or clear an auto-label run", "destructive")
async def change_auto_label_run(
    api: ApiDep,
    project_id: ProjectId,
    run_id: RunId,
    action: Action,
    run: Annotated[RunDetails, Resolve(get_auto_label_run)],
    answer: Annotated[Answer, Resolve(_agree)],
    confirm: ConfirmFlag = None,
) -> ChangedRun:
    """Stop an auto-label run or let it go on. `stop` keeps what was found, `continue` goes on with the images that are left, and `retry_failed` also with those that failed. `remove_open` deletes its suggestions that nobody has decided about, for example after wrong prompts; the user is asked first."""
    require(answer)
    path = f"/projects/{project_id}/auto-label/runs/{run_id}"
    if asked := _question(run, action):
        check_unchanged(asked, _question(await _read_run(api, project_id, run_id), action))
        gone = await api.delete(f"{path}/open")
        return ChangedRun(run_id=run_id, status=run.status, removed=gone["removed"])
    if action == "stop":
        changed = await api.post(f"{path}/stop")
    else:
        changed = await api.post(f"{path}/continue", {"retry_failed": action == "retry_failed"})
    return ChangedRun(run_id=run_id, status=changed["status"], removed=None)
