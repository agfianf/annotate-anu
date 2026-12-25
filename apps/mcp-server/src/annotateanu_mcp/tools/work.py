"""Tasks and jobs: putting images to work, seeing what there is to do, and moving a job from start to approval."""

import asyncio
from collections import Counter
from collections.abc import Awaitable, Iterable
from typing import Annotated, Any, Literal
from uuid import UUID

import anyio
from mcp.server.mcpserver import Context, Elicit, Resolve
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, Field

from ..client import Api, ApiError
from ..lookups import job_of
from ..pictures import AT_ONCE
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
from .files import share_path
from .projects import ProjectId

toolset = Toolset("work")

JobId = Annotated[int, Field(description="From list_jobs", ge=1)]
TaskStatus = Literal["pending", "in_progress", "completed", "review", "approved"]
JobStatus = Literal[
    "pending", "assigned", "in_progress", "completed", "review", "curate", "approved", "rejected"
]
Action = Literal["start", "complete", "assign", "unassign", "approve", "return"]
Split = Literal["train", "val", "test"]

#: Work that still waits for somebody. "rejected" is a job that a reviewer returned.
OPEN = ("pending", "assigned", "in_progress", "rejected")
#: What comes first in a list: returned work, then what was begun, then what was handed out.
URGENCY = {
    status: place
    for place, status in enumerate(
        (
            "rejected",
            "in_progress",
            "assigned",
            "pending",
            "completed",
            "review",
            "curate",
            "approved",
        )
    )
}
#: What each role may do with a job of a status, as the routes of api-core allow it.
BY_ANNOTATORS: dict[str, list[Action]] = {
    "pending": ["start"],
    "assigned": ["start"],
    "in_progress": ["complete"],
    "rejected": ["start"],
}
BY_MAINTAINERS: dict[str, list[Action]] = {
    "pending": ["assign", "unassign"],
    "assigned": ["assign", "unassign"],
    "in_progress": ["assign"],
    "completed": ["approve", "return", "assign"],
    "review": ["approve", "return", "assign"],
    "curate": ["assign"],
    "approved": ["return"],
    "rejected": ["assign"],
}
#: api-core takes no more for one task.
MAX_IMAGES = 10_000
#: Tasks whose jobs are read for one list.
MAX_TASKS = 200


async def _gather[T](requests: Iterable[Awaitable[T]]) -> list[T]:
    limiter = anyio.CapacityLimiter(AT_ONCE)

    async def one(request: Awaitable[T]) -> T:
        async with limiter:
            return await request

    return await asyncio.gather(*(one(request) for request in requests))


def _name(person: dict[str, Any] | None) -> str | None:
    return person["username"] if person else None


async def _member(api: Api, project_id: int, username: str) -> tuple[str, str]:
    """The id of a member and the name as it is written."""
    members, me = await asyncio.gather(
        api.get(f"/projects/{project_id}/members"), api.get("/auth/me")
    )
    people = {member["user"]["username"]: member["user_id"] for member in members if member["user"]}
    # An owner does not have to be a member. For anybody else api-core refuses
    everybody = {**people, me["username"]: me["id"]}
    wanted = username.strip().casefold()
    for name, user_id in everybody.items():
        if name.casefold() == wanted:
            return user_id, name
    raise ToolError(
        f"{username!r} is not a member of this project. Members: {', '.join(sorted(people))}"
    )


class TaskRow(BaseModel):
    id: int
    name: str
    status: str
    split: Split | None
    images: int
    annotated_images: int
    jobs: dict[str, int] = Field(description="Number of jobs per status")
    assignees: list[str]
    is_archived: bool


class TaskList(BaseModel):
    tasks: list[TaskRow]
    total: int


@toolset.tool("List tasks", "read")
async def list_tasks(
    api: ApiDep,
    project_id: ProjectId,
    status: TaskStatus | None = None,
    include_archived: bool = False,
    limit: Annotated[int, Field(ge=1, le=100)] = 25,
) -> TaskList:
    """The tasks of a project, newest first, with their progress, split, people and jobs per status. For the jobs themselves use list_jobs."""
    tasks = await api.get(
        f"/projects/{project_id}/tasks", task_status=status, include_archived=include_archived
    )
    shown = tasks[:limit]
    jobs = await _gather(
        api.get(f"/tasks/{task['id']}/jobs", include_archived=include_archived) for task in shown
    )
    return TaskList(
        tasks=[
            TaskRow(
                id=task["id"],
                name=task["name"],
                status=task["status"],
                split=task["split"],
                images=task["total_images"],
                annotated_images=task["annotated_images"],
                jobs=Counter(job["status"] for job in of_task),
                assignees=sorted(
                    {_name(person) for person in [task["assignee"], *task["job_assignees"]]}
                    - {None}
                ),
                is_archived=task["is_archived"],
            )
            for task, of_task in zip(shown, jobs, strict=True)
        ],
        total=len(tasks),
    )


class NewTask(BaseModel):
    task_id: int | None = Field(description="Null after a dry run")
    images: int
    already_in_project: int | None = Field(
        None,
        description="After a dry run: how many of these the project has in its pool. They would come into work a second time, without the labels they have in other jobs. Null when these are too many paths to tell",
    )
    jobs: int
    job_ids: list[int] = Field(description="The first 20")
    unreadable: list[str] = Field(
        description="Files that were left out because they are not pictures inside. The first 20"
    )
    unreadable_total: int
    link: str | None = Field(description="For a person to open")


async def _in_pool(api: Api, project_id: int, paths: list[str], files: list[str]) -> int | None:
    """How many images at these paths, files or folders, the project has."""
    # In a pattern `*` and `?` stand for other signs, so such a path would count too much
    if len(paths) > 20 or any(set(path) & set("*?[") for path in paths):
        return None
    patterns = [path if path in files else f"{path}/*".lstrip("/") for path in paths]
    found = await asyncio.gather(
        *(
            api.get(
                f"/projects/{project_id}/explore",
                filepath_pattern=pattern,
                page_size=1,
                include_bboxes=False,
                include_polygons=False,
            )
            for pattern in patterns
        )
    )
    # A folder and a file in it can both be given
    return min(sum(page["total"] for page in found), len(files))


@toolset.tool("Create a task", "write")
async def create_task(
    api: ApiDep,
    project_id: ProjectId,
    name: Annotated[str, Field(min_length=1, max_length=255)],
    paths: Annotated[
        list[str],
        Field(
            min_length=1,
            max_length=1000,
            description="Images and folders on the server's file share, as browse_files gives them. A folder brings every image below it",
        ),
    ],
    images_per_job: Annotated[int, Field(ge=1, le=500)] = 25,
    split: Annotated[Split | None, Field(description="Part of the dataset")] = None,
    assignee: Annotated[
        str | None, Field(description="Username of a member who gets all of its jobs")
    ] = None,
    random_order: Annotated[
        bool, Field(description="Mix the images before they are divided into jobs")
    ] = False,
    dry_run: Annotated[
        bool, Field(description="Only count the images and jobs, create nothing")
    ] = False,
) -> NewTask:
    """Put images from the file share to work: they join the project's pool and are divided into jobs. Files of other kinds in a folder are passed over. Only an admin can delete a task, so try dry_run on a folder you do not know."""
    wanted = list(dict.fromkeys(share_path(path) for path in paths))
    answer = await api.post("/share/resolve-selection", {"paths": wanted, "recursive": True})
    # browse_files does not show hidden files, so they do not come along unseen either
    files = [
        file
        for file in answer["files"]
        if file in wanted or not any(part.startswith(".") for part in file.split("/"))
    ]
    covered = {""} if files else set()
    for file in files:
        parts = file.split("/")
        covered.update("/".join(parts[:end]) for end in range(1, len(parts) + 1))
    if empty := [path for path in wanted if path not in covered]:
        raise ToolError(
            f"Nothing was created: {len(empty)} of {len(wanted)} paths are missing or have no images: "
            f"{', '.join(repr(path) for path in empty[:20])}. Look with browse_files, then correct them or leave them out"
        )
    if len(files) > MAX_IMAGES:
        raise ToolError(
            f"Nothing was created: these are {len(files)} images and a task takes {MAX_IMAGES}. Make one task per folder"
        )
    assignee_id = (await _member(api, project_id, assignee))[0] if assignee else None
    if dry_run:
        return NewTask(
            task_id=None,
            images=len(files),
            already_in_project=await _in_pool(api, project_id, wanted, files),
            jobs=-(-len(files) // images_per_job),
            job_ids=[],
            unreadable=[],
            unreadable_total=0,
            link=None,
        )
    made = await api.call(
        "POST",
        f"/projects/{project_id}/tasks/create-with-file-paths",
        json={
            "name": name,
            "split": split,
            "assignee_id": assignee_id,
            "chunk_size": images_per_job,
            "distribution_order": "random" if random_order else "sequential",
            "file_paths": files,
        },
        # Every file that is new to AnnotateANU is opened
        timeout=max(300, api.settings.request_timeout),
    )
    task_id = made["task"]["id"]
    return NewTask(
        task_id=task_id,
        images=made["total_images"],
        jobs=len(made["jobs"]),
        job_ids=[job["id"] for job in made["jobs"][:20]],
        # api-core answers with these in the field for duplicates
        unreadable=made["duplicate_filenames"][:20],
        unreadable_total=len(made["duplicate_filenames"]),
        link=api.web_link(f"/dashboard/projects/{project_id}/tasks/{task_id}"),
    )


class JobRow(BaseModel):
    job_id: int
    project_id: int
    task_id: int
    task: str
    status: str
    images: int
    annotated_images: int
    assignee: str | None
    returned_because: str | None = Field(description="What a reviewer wants changed")


class JobList(BaseModel):
    jobs: list[JobRow]
    total: int = Field(description="Jobs that match, of which `jobs` has the first")
    by_status: dict[str, int] = Field(description="Before `status` was applied")
    tasks_not_read: int = Field(
        description="Tasks left out because there are too many. Ask for them with task_id"
    )


@toolset.tool("List jobs", "read")
async def list_jobs(
    api: ApiDep,
    task_id: int | None = None,
    project_id: int | None = None,
    mine: Annotated[
        bool, Field(description="Only jobs assigned to you. Alone, it looks in all projects")
    ] = False,
    status: Annotated[
        JobStatus | Literal["open"] | None,
        Field(
            description="`open` is all that still needs work. `rejected` was returned by a reviewer"
        ),
    ] = None,
    limit: Annotated[int, Field(ge=1, le=200)] = 25,
) -> JobList:
    """What there is to do in a task, in a project, or for you: jobs with their progress and who has them, most urgent first."""
    if task_id is None and project_id is None and not mine:
        raise ToolError("Say where to look: task_id, project_id or mine=true")
    me = (await api.get("/auth/me"))["id"] if mine else None

    if task_id is not None:
        tasks = [await api.get(f"/tasks/{task_id}")]
        if project_id is not None and tasks[0]["project_id"] != project_id:
            raise ToolError(f"Task {task_id} is in project {tasks[0]['project_id']}")
    else:
        projects = [project_id]
        if project_id is None:
            projects = [project["id"] for project in await api.get("/projects")]
        lists = await _gather(api.get(f"/projects/{one}/tasks") for one in projects)
        tasks = [
            task
            for of_project in lists
            for task in of_project
            if me is None or me in {person["id"] for person in task["job_assignees"]}
        ]

    read = tasks[:MAX_TASKS]
    found = [
        (task, job)
        for task, jobs in zip(
            read, await _gather(api.get(f"/tasks/{task['id']}/jobs") for task in read), strict=True
        )
        for job in jobs
        if me is None or job["assignee_id"] == me
    ]
    wanted = OPEN if status == "open" else (status,)
    matching = [(task, job) for task, job in found if status is None or job["status"] in wanted]
    matching.sort(key=lambda pair: URGENCY.get(pair[1]["status"], len(URGENCY)))
    return JobList(
        jobs=[
            JobRow(
                job_id=job["id"],
                project_id=task["project_id"],
                task_id=task["id"],
                task=task["name"],
                status=job["status"],
                images=job["total_images"],
                annotated_images=job["annotated_images"],
                assignee=_name(job["assignee"]),
                returned_because=job["rejection_reason"] if job["status"] in OPEN else None,
            )
            for task, job in matching[:limit]
        ],
        total=len(matching),
        by_status=Counter(job["status"] for _, job in found),
        tasks_not_read=len(tasks) - len(read),
    )


def _possible(status: str, role: str, assignee: str | None) -> list[Action]:
    actions: list[Action] = []
    if role in ("owner", "maintainer", "annotator"):
        actions += BY_ANNOTATORS.get(status, [])
    if role in ("owner", "maintainer"):
        actions += BY_MAINTAINERS.get(status, [])
    return [action for action in actions if action != "unassign" or assignee]


class JobImageRow(BaseModel):
    image_id: UUID
    filename: str
    annotated: bool
    suggestions: int = Field(description="Open ones")


def _image_row(row: dict[str, Any], suggestions: dict[str, int]) -> JobImageRow:
    return JobImageRow(
        image_id=row["id"],
        filename=row["filename"],
        annotated=row["is_annotated"],
        suggestions=suggestions.get(row["id"], 0),
    )


class Job(BaseModel):
    job_id: int
    project_id: int
    task_id: int
    task: str
    status: str
    is_archived: bool
    assignee: str | None
    returned_because: str | None = Field(description="What a reviewer wants changed")
    images: int
    images_without_labels: int
    labels: list[str]
    open_suggestions: dict[str, int] = Field(
        description="Per label. They count as labels only once somebody accepts them"
    )
    next_without_labels: list[JobImageRow] = Field(
        description="The first images to work on. list_job_images has the others"
    )
    your_role: str = Field(description="In the project: owner, maintainer, annotator or viewer")
    next_actions: list[Action] = Field(description="What you may do now with change_job")
    link: str = Field(description="For a person to open the job and label it")


async def _read_job(api: Api, job_id: int) -> Job:
    job = await job_of(api, job_id)
    task, siblings, project, suggested, unlabelled = await asyncio.gather(
        api.get(f"/tasks/{job['task_id']}"),
        # A job by itself does not say who has it, only their id
        api.get(f"/tasks/{job['task_id']}/jobs", include_archived=True),
        api.get(f"/projects/{job['project_id']}"),
        api.get(f"/jobs/{job_id}/predictions"),
        api.get(f"/jobs/{job_id}/images", annotated_only=False, page_size=5),
    )
    names = {label["id"]: label["name"] for label in job["labels"]}
    assignee = next((_name(one["assignee"]) for one in siblings if one["id"] == job_id), None)
    return Job(
        job_id=job_id,
        project_id=job["project_id"],
        task_id=job["task_id"],
        task=task["name"],
        status=job["status"],
        is_archived=job["is_archived"],
        assignee=assignee,
        returned_because=job["rejection_reason"] if job["status"] in OPEN else None,
        images=job["image_count"],
        images_without_labels=unlabelled["total"],
        labels=list(names.values()),
        open_suggestions={
            names.get(label["label_id"], "unknown label"): label["open"]
            for label in suggested["labels"]
        },
        next_without_labels=[_image_row(row, suggested["images"]) for row in unlabelled["images"]],
        your_role=project["user_role"],
        next_actions=_possible(job["status"], project["user_role"], assignee),
        link=api.web_link(f"/annotation?jobId={job_id}"),
    )


@toolset.tool("Open a job", "read")
async def get_job(api: ApiDep, job_id: JobId) -> Job:
    """A job with its progress, labels, open suggestions, the first images without labels, and what you may do with it next."""
    return await _read_job(api, job_id)


class JobImages(BaseModel):
    images: list[JobImageRow]
    total: int
    next_page: int | None


@toolset.tool("List the images of a job", "read")
async def list_job_images(
    api: ApiDep,
    job_id: JobId,
    annotated: Annotated[
        bool | None, Field(description="Only images with labels, or only those without")
    ] = None,
    page: Annotated[int, Field(ge=1)] = 1,
    limit: Annotated[int, Field(ge=1, le=200, description="Images per page")] = 50,
) -> JobImages:
    """The images of a job in order, with the ids to look at and label them. With annotated=false, images leave the list as they get labels, so ask for page 1 again instead of the next."""
    answer, suggested = await asyncio.gather(
        api.get(f"/jobs/{job_id}/images", annotated_only=annotated, page=page, page_size=limit),
        api.get(f"/jobs/{job_id}/predictions"),
    )
    return JobImages(
        images=[_image_row(row, suggested["images"]) for row in answer["images"]],
        total=answer["total"],
        next_page=page + 1 if page * limit < answer["total"] else None,
    )


def _change_question(
    job: Job, action: Action, username: str | None, reason: str | None
) -> str | None:
    """What to ask, or None. What cannot be done is refused before the user is asked about it."""
    if action not in job.next_actions:
        possible = ", ".join(job.next_actions) or "nothing"
        raise ToolError(
            f"Job {job.job_id} is {job.status!r}, and you cannot {action} it now. With your role in the project you can: {possible}"
        )
    if action == "assign" and not username:
        raise ToolError("Say with username who gets the job. get_project lists the members")

    suggestions = sum(job.open_suggestions.values())
    which = f"job {job.job_id} of the task {quoted(job.task)}"
    left = f"Images without labels: {job.images_without_labels} of {job.images}. Suggestions still open: {suggestions}."
    if action == "complete" and (job.images_without_labels or suggestions):
        return f"Hand in {which} as completed? {left}"
    if action == "approve":
        return f"Approve {which}? {left} After that only maintainers can change its labels, until it is returned."
    if action == "return":
        why = f"with the reason {reason!r}" if reason else "without a reason"
        return f"Return {which}, which is {job.status!r}, for more work {why}?"
    return None


def _agree_to_change(
    ctx: Context,
    job: Annotated[Job, Resolve(get_job)],
    action: Action,
    username: str | None,
    reason: str | None,
    confirm: str | None,
) -> Confirmation | Elicit[Confirmation]:
    question = _change_question(job, action, username, reason)
    return ask_user(ctx, question, confirm) if question else Confirmation(confirm=True)


async def _take_up_again(api: Api, job: Job) -> dict[str, Any]:
    """Put a returned job back in progress. Older versions of the API do not start such jobs, and there only maintainers can set the status."""
    path = f"/jobs/{job.job_id}"
    try:
        return await api.post(f"{path}/start")
    except ApiError as error:
        if error.status != 400:
            raise
        if job.your_role == "annotator":
            raise ToolError(
                f"Job {job.job_id} was returned. You can change its labels, but only a maintainer can put it back in progress, and then it can be handed in again"
            ) from error
    return await api.patch(path, {"status": "in_progress"})


class ChangedJob(BaseModel):
    job_id: int
    status: str
    assignee: str | None
    next_actions: list[Action]


@toolset.tool("Start, hand in, assign or review a job", "write")
async def change_job(
    api: ApiDep,
    job_id: JobId,
    action: Action,
    job: Annotated[Job, Resolve(get_job)],
    answer: Annotated[Answer, Resolve(_agree_to_change)],
    username: Annotated[
        str | None, Field(description="For assign: a member of the project")
    ] = None,
    reason: Annotated[
        str | None, Field(max_length=2000, description="For return: what has to be changed")
    ] = None,
    confirm: ConfirmFlag = None,
) -> ChangedJob:
    """Move a job on. `start` also reopens a returned job, `complete` hands it in, `approve` closes it and `return` sends it back. The user is asked about approve and return, and about complete while images are without labels or suggestions are open. get_job says what is possible now."""
    require(answer)
    if asked := _change_question(job, action, username, reason):
        now = await _read_job(api, job_id)
        check_unchanged(asked, _change_question(now, action, username, reason))
    path = f"/jobs/{job_id}"
    assignee = job.assignee
    if action == "start" and job.status == "rejected":
        changed = await _take_up_again(api, job)
    elif action in ("approve", "return"):
        body = {"is_approved": action == "approve", "rejection_reason": reason}
        changed = await api.post(f"{path}/approve", body)
    elif action == "assign":
        person, assignee = await _member(api, job.project_id, username or "")
        changed = await api.post(f"{path}/assign", {"assignee_id": person})
    else:
        changed = await api.post(f"{path}/{action}")
        assignee = None if action == "unassign" else assignee
    return ChangedJob(
        job_id=job_id,
        status=changed["status"],
        assignee=assignee,
        next_actions=_possible(changed["status"], job.your_role, assignee),
    )
