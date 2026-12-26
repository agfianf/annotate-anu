"""Projects: what there is, how far it is, and which labels it uses."""

import asyncio
import re
from secrets import token_hex
from typing import Annotated, Literal
from uuid import UUID

from mcp.server.mcpserver import Context, Elicit, Resolve
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, ConfigDict, Field

from .. import __version__
from ..client import ApiError
from ..lookups import project_labels, whole_image_use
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

toolset = Toolset("projects")

ProjectId = Annotated[int, Field(description="From list_projects", ge=1)]
Color = Annotated[str, Field(pattern=r"^#[0-9A-Fa-f]{6}$", description="Such as #2563EB")]
AnnotationType = Literal["classification", "detection", "segmentation", "keypoint"]

#: Given to new labels in turn. Told apart easily, also side by side on a picture.
PALETTE = [
    "#2563EB",
    "#E11D48",
    "#F59E0B",
    "#7C3AED",
    "#0891B2",
    "#DB2777",
    "#EA580C",
    "#4F46E5",
    "#CA8A04",
    "#0D9488",
]


class Status(BaseModel):
    signed_in_as: str
    role: str = Field(description="admin, member or annotator. A project can give another role")
    core_version: str | None
    server_version: str
    sam3_ready: bool = Field(description="Whether find_objects and auto_label_job can work")
    web_app: str


@toolset.tool("Check the connection", "read")
async def get_status(api: ApiDep) -> Status:
    """Who you are signed in as, and which services answer. Start here."""

    me, core, sam3 = await asyncio.gather(
        api.get("/auth/me"),
        api.health(f"{api.settings.core_url}/health"),
        api.health(f"{api.settings.sam3_url}/api/v1/sam3/health"),
    )
    return Status(
        signed_in_as=me["username"],
        role=me["role"],
        core_version=core.get("version"),
        server_version=__version__,
        sam3_ready=sam3.get("status") == "healthy",
        web_app=api.settings.web_url,
    )


class ProjectRow(BaseModel):
    id: int
    name: str
    description: str | None
    labels: list[str]
    tasks: int
    images_in_tasks: int
    annotated_images: int
    changed_at: str
    is_archived: bool


class ProjectList(BaseModel):
    projects: list[ProjectRow]
    total: int


@toolset.tool("List projects", "read")
async def list_projects(
    api: ApiDep,
    search: Annotated[str | None, Field(description="Part of the name")] = None,
    include_archived: bool = False,
    limit: Annotated[int, Field(ge=1, le=100)] = 25,
) -> ProjectList:
    """The projects you can open, last changed first, with their labels and progress."""
    projects, overviews = await asyncio.gather(
        api.get("/projects", include_archived=include_archived),
        api.get("/projects/overview", include_archived=include_archived),
    )
    counts = {row["project_id"]: row for row in overviews}
    rows = [
        ProjectRow(
            id=project["id"],
            name=project["name"],
            description=project["description"],
            labels=[label["name"] for label in more["labels"]],
            tasks=more["task_count"],
            images_in_tasks=more["total_images"],
            annotated_images=more["annotated_images"],
            changed_at=more["changed_at"],
            is_archived=project["is_archived"],
        )
        for project in projects
        if (more := counts.get(project["id"]))
        and (search or "").casefold() in project["name"].casefold()
    ]
    rows.sort(key=lambda row: row.changed_at, reverse=True)
    return ProjectList(projects=rows[:limit], total=len(rows))


class Label(BaseModel):
    id: UUID
    name: str
    color: str
    images: int = Field(description="Images with a box or an outline of it")
    shapes: int = Field(description="Boxes and outlines with it")


class Person(BaseModel):
    user_id: UUID
    username: str
    role: str


class Project(BaseModel):
    id: int
    name: str
    description: str | None
    readme: str | None
    your_role: str = Field(description="owner, maintainer, annotator or viewer")
    annotation_types: list[str]
    allowed_model_ids: list[str] | None = Field(description="Models it may use. Null is all")
    task_count: int
    labels: list[Label]
    members: list[Person]
    link: str = Field(description="For a person to open")


@toolset.tool("Open a project", "read")
async def get_project(api: ApiDep, project_id: ProjectId) -> Project:
    """A project with its labels and how often each is used, its members, and your role in it."""
    path = f"/projects/{project_id}"
    project, used, members = await asyncio.gather(
        api.get(path),
        api.get(f"{path}/labels/overview", examples=0),
        api.get(f"{path}/members"),
    )
    use = {row["label_id"]: row for row in used}
    return Project(
        id=project["id"],
        name=project["name"],
        description=project["description"],
        readme=project["readme"],
        your_role=project["user_role"],
        annotation_types=project["annotation_types"],
        allowed_model_ids=project["allowed_model_ids"],
        task_count=project["task_count"],
        labels=[
            Label(
                id=label["id"],
                name=label["name"],
                color=label["color"],
                images=use.get(label["id"], {}).get("image_count", 0),
                shapes=use.get(label["id"], {}).get("annotation_count", 0),
            )
            for label in project["labels"]
        ],
        members=[
            Person(
                user_id=member["user_id"],
                username=(member["user"] or {}).get("username", "unknown"),
                role=member["role"],
            )
            for member in members
        ],
        link=api.web_link(f"/dashboard/projects/{project_id}"),
    )


class NewLabel(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Annotated[str, Field(min_length=1, max_length=255)]
    color: Color | None = Field(None, description="Left out, one is picked")


class SavedLabels(BaseModel):
    project_id: int
    created: list[str]
    changed: list[str]
    unchanged: list[str]


@toolset.tool("Create a project", "write")
async def create_project(
    api: ApiDep,
    name: Annotated[str, Field(min_length=1, max_length=255)],
    labels: Annotated[list[NewLabel], Field(max_length=100, description="Its first labels")] = [],
    description: str | None = None,
    annotation_types: Annotated[list[AnnotationType], Field(min_length=1)] = [
        "detection",
        "segmentation",
    ],
) -> SavedLabels:
    """Start a project, with labels if you have them. Images come into it with create_task."""
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "project"
    body = {"name": name, "description": description, "annotation_types": annotation_types}
    try:
        project = await api.post("/projects", {**body, "slug": slug[:255]})
    except ApiError as error:
        if "slug" not in str(error):
            raise
        # Names that differ only in signs outside a-z give the same one, also with a project of somebody else
        project = await api.post("/projects", {**body, "slug": f"{slug[:240]}-{token_hex(3)}"})
    return await _save(api, project["id"], labels)


@toolset.tool("Add or change labels", "write", idempotent=True)
async def save_labels(
    api: ApiDep,
    project_id: ProjectId,
    labels: Annotated[list[NewLabel], Field(min_length=1, max_length=100)],
) -> SavedLabels:
    """Add labels to a project. One that exists by that name is not added again; its color changes if you give another."""
    return await _save(api, project_id, labels)


async def _save(api: ApiDep, project_id: int, labels: list[NewLabel]) -> SavedLabels:
    done = SavedLabels(project_id=project_id, created=[], changed=[], unchanged=[])
    if not labels:
        return done
    path = f"/projects/{project_id}/labels"
    there = {row["name"].casefold(): row for row in (await project_labels(api, project_id)).rows}
    for label in labels:
        name = label.name.strip()
        known = there.get(name.casefold())
        if known is None:
            taken = {row["color"].upper() for row in there.values()}
            free = [color for color in PALETTE if color not in taken] or PALETTE
            color = (
                label.color or free[0 if len(free) < len(PALETTE) else len(there) % len(PALETTE)]
            )
            types = ["classification", "detection", "segmentation", "keypoint"]
            there[name.casefold()] = await api.post(
                path, {"name": name, "color": color, "applicable_types": types}
            )
            done.created.append(name)
        elif label.color and label.color.lower() != known["color"].lower():
            await api.patch(f"{path}/{known['id']}", {"color": label.color})
            done.changed.append(known["name"])
        else:
            done.unchanged.append(known["name"])
    return done


LabelName = Annotated[str, Field(description="Name or id of a label of the project")]


async def _deletion(api: ApiDep, project_id: int, label: str) -> str:
    labels, project, used, whole = await asyncio.gather(
        project_labels(api, project_id),
        api.get(f"/projects/{project_id}"),
        api.get(f"/projects/{project_id}/labels/overview", examples=0),
        whole_image_use(api, project_id),
    )
    found = labels.find(label)
    if project["user_role"] not in ("owner", "maintainer"):
        raise ToolError("Only maintainers of the project can delete labels")
    use = next((row for row in used if row["label_id"] == found["id"]), None)
    shapes, images = (use["annotation_count"], use["image_count"]) if use else (0, 0)
    if whole is None:
        rest = ", and it is taken off whole images that have it, which could not be counted"
    else:
        count = whole.images.get(found["name"], 0)
        rest = f", and it is taken off at least {count} images that have it as a whole"
        if not count:
            rest = (
                ""
                if whole.is_all
                else ", and it is taken off whole images that have it next to another label, which could not be counted"
            )
    return f"Delete the label {quoted(found['name'])}? {shapes} annotations in {images} images go with it{rest}. Open suggestions and keypoints with this label go too. This cannot be undone."


Deletion = Annotated[str, Resolve(_deletion)]


def _agree_to_delete(
    ctx: Context, asked: Deletion, confirm: str | None
) -> Confirmation | Elicit[Confirmation]:
    return ask_user(ctx, asked, confirm)


class Deleted(BaseModel):
    deleted: str


@toolset.tool("Delete a label", "destructive")
async def delete_label(
    api: ApiDep,
    project_id: ProjectId,
    label: LabelName,
    asked: Deletion,
    answer: Annotated[Answer, Resolve(_agree_to_delete)],
    confirm: ConfirmFlag = None,
) -> Deleted:
    """Delete a label together with every annotation that uses it. The user is asked first."""
    require(answer)
    check_unchanged(asked, await _deletion(api, project_id, label))
    found = (await project_labels(api, project_id)).find(label)
    await api.delete(f"/projects/{project_id}/labels/{found['id']}")
    return Deleted(deleted=found["name"])
