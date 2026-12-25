"""Finding things by what an agent has at hand: labels by name, images by either of their ids."""

from collections.abc import AsyncIterator, Iterable
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel

from .client import Api, ApiError

PAGE = 200


def pick(kind: str, wanted: str, rows: list[dict[str, Any]]) -> dict[str, Any]:
    """A row by id or name. Upper and lower case only matter when two names differ in nothing else."""
    text = wanted.strip()
    for matches in (
        [row for row in rows if str(row["id"]) == text.lower()],
        [row for row in rows if row["name"] == text],
        [row for row in rows if row["name"].casefold() == text.casefold()],
    ):
        if len(matches) == 1:
            return matches[0]
        if matches:
            raise ToolError(f"Several {kind}s are called {wanted!r}. Give the id instead")
    names = ", ".join(sorted(row["name"] for row in rows)[:60]) or "none"
    raise ToolError(f"There is no {kind} {wanted!r}. Those there are: {names}")


class Labels:
    """The labels of a project, by id and by name."""

    def __init__(self, rows: Iterable[dict[str, Any]]) -> None:
        self.rows = list(rows)
        self._by_id = {str(row["id"]): row for row in self.rows}

    def find(self, wanted: str) -> dict[str, Any]:
        return pick("label", wanted, self.rows)

    def id_of(self, wanted: str) -> str:
        return str(self.find(wanted)["id"])

    def name_of(self, label_id: str | UUID) -> str:
        row = self._by_id.get(str(label_id))
        return row["name"] if row else "unknown label"

    def color_of(self, label_id: str | UUID) -> str:
        row = self._by_id.get(str(label_id))
        return row["color"] if row else "#64748B"


async def project_labels(api: Api, project_id: int) -> Labels:
    return Labels(await api.get(f"/projects/{project_id}/labels"))


async def project_tags(api: Api, project_id: int) -> list[dict[str, Any]]:
    return await api.get(f"/projects/{project_id}/tags")


async def tag_ids(api: Api, project_id: int, wanted: Iterable[str]) -> list[str]:
    """Tags by name or id."""
    names = list(wanted)
    if not names:
        return []
    rows = await project_tags(api, project_id)
    return [str(pick("tag", name, rows)["id"]) for name in names]


@dataclass
class WholeImageUse:
    """Labels that images have as a whole. The overview of labels counts only boxes and outlines."""

    images: dict[str, int]
    #: False if some images have several and count for only one of them, so that the others can have more
    is_all: bool


async def whole_image_use(api: Api, project_id: int) -> WholeImageUse | None:
    """How many images as a whole have each label, by name, or None if that cannot be told.

    api-core has no count of its own for this, only the preview of an export of classes. Such an export gives an image one class. Newer versions of the preview count that one and warn when an image has several.
    """
    request = {
        "export_mode": "classification",
        "output_format": "manifest_csv",
        "filter_snapshot": {},
    }
    try:
        found = await api.post(f"/projects/{project_id}/exports/preview", request)
    except ApiError as error:
        if error.status != 403:
            raise
        return None
    return WholeImageUse(
        images={name: count for name, count in found["class_counts"].items() if count},
        is_all=not any("several classes" in warning for warning in found.get("warnings", ())),
    )


class JobImage(BaseModel):
    """An image as part of a job, which is where its labels and suggestions belong."""

    id: UUID
    job_id: int
    project_id: int
    pool_id: UUID | None
    filename: str
    path: str
    width: int
    height: int


async def job_of(api: Api, job_id: int) -> dict[str, Any]:
    """A job with its project's labels."""
    job = await api.get(f"/jobs/{job_id}")
    if job.get("project_id") is None:
        raise ToolError(f"Job {job_id} belongs to no project")
    return job


def as_job_image(row: dict[str, Any], project_id: int) -> JobImage:
    return JobImage(
        id=row["id"],
        job_id=row["job_id"],
        project_id=project_id,
        pool_id=row.get("shared_image_id"),
        filename=row["filename"],
        path=row["s3_key"],
        width=row["width"],
        height=row["height"],
    )


async def job_images(
    api: Api, job_id: int, annotated: bool | None = None
) -> AsyncIterator[dict[str, Any]]:
    """Every image of a job, in order."""
    page = 1
    while True:
        answer = await api.get(
            f"/jobs/{job_id}/images", page=page, page_size=PAGE, annotated_only=annotated
        )
        for row in answer["images"]:
            yield row
        if page * PAGE >= answer["total"] or not answer["images"]:
            return
        page += 1


def _listed(jobs: list[dict[str, Any]]) -> str:
    return ", ".join(
        f"{job['job_id']} (project {job['project_id']}, task {job['task_name']!r}{', archived' if job['job_is_archived'] else ''})"
        for job in jobs
    )


async def find_image(api: Api, image_id: UUID, job_id: int | None = None) -> JobImage:
    """The image of a job, by its id there or by its id in the pool.

    The same picture has one id in the pool, which searching gives, and another in every job it is part of. Agents cannot tell the two apart, so every tool takes either.
    """
    try:
        row = await api.get(f"/images/{image_id}")
    except ApiError as error:
        if error.status != 404:
            raise
        row = None
    if row:
        if job_id is not None and row["job_id"] != job_id:
            raise ToolError(f"This image is in job {row['job_id']}, not in job {job_id}")
        return as_job_image(row, (await job_of(api, row["job_id"]))["project_id"])

    every = await api.get(f"/shared-images/{image_id}/jobs")
    if job_id is not None:
        jobs = [job for job in every if job["job_id"] == job_id]
    else:
        jobs = [job for job in every if not job["job_is_archived"]]
        if not jobs and every:
            raise ToolError(
                f"This image is only in archived jobs: {_listed(every)}. To use one of them, say which with job_id"
            )
        # The agent may have found the image in the project of an archived job, and mean that one
        if len(jobs) == 1 and any(job["project_id"] != jobs[0]["project_id"] for job in every):
            jobs = every
    if not jobs:
        where = f"job {job_id}" if job_id is not None else "any job you can open"
        raise ToolError(f"This image is not in {where}. Images get labels once they are in a task")
    if len(jobs) > 1:
        raise ToolError(f"This image is in several jobs: {_listed(jobs)}. Say which with job_id")
    found = jobs[0]["job_id"]
    async for row in job_images(api, found):
        if row.get("shared_image_id") == str(image_id):
            return as_job_image(row, (await job_of(api, found))["project_id"])
    raise ToolError(f"This image is no longer in job {found}")
