"""Dataset versions: the images and labels of a project, frozen, so that it stays clear what a model was trained on.

People speak of "version 3", so tools take the number. Only the API knows versions by their ids.
"""

import asyncio
from collections import Counter
from collections.abc import AsyncIterator, Callable, Mapping
from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

import anyio
from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, Field

from ..client import Api, ApiError
from ..filters import ImageFilter
from ..lookups import project_labels
from ..pictures import AT_ONCE
from ..saving import download_folder, save_zip
from ..toolkit import ApiDep, Toolset, quoted
from .projects import ProjectId

toolset = Toolset("versions")

#: How long a tool waits for the worker, in seconds.
WAIT = 45
#: The most versions that api-core lists at once.
PAGE = 100
SPLITS = ("train", "val", "test", "none")

State = Literal["freezing", "frozen", "failed"]
Images = Literal["approved", "completed", "all"]
Group = Literal["new", "changed", "gone"]
Change = Literal["relabelled", "added", "removed", "moved", "details", "split", "file"]


def _path(project_id: int, version: Mapping[str, Any] | None = None) -> str:
    path = f"/projects/{project_id}/versions"
    return f"{path}/{version['id']}" if version else path


def _link(api: Api, project_id: int, version: Mapping[str, Any]) -> str:
    return api.web_link(f"/dashboard/projects/{project_id}?tab=versions&version={version['id']}")


# --- Finding one by its number ---


async def _versions(api: Api, project_id: int) -> AsyncIterator[dict[str, Any]]:
    """Every version of a project, the highest number first."""
    offset = 0
    while True:
        found = await api.get(_path(project_id), limit=PAGE, offset=offset)
        for row in found["versions"]:
            yield row
        offset += PAGE
        if offset >= found["total"] or not found["versions"]:
            return


async def _first(
    api: Api, project_id: int, fits: Callable[[dict[str, Any]], bool]
) -> dict[str, Any] | None:
    async for row in _versions(api, project_id):
        if fits(row):
            return row
    return None


async def _find(api: Api, project_id: int, number: int | None) -> dict[str, Any]:
    """The version with this number, or the newest frozen one."""
    if number is None:
        found = await _first(api, project_id, lambda row: row["state"] == "frozen")
        if found is None:
            raise ToolError("This project has no frozen version yet")
        return found
    found = await _first(api, project_id, lambda row: row["number"] <= number)
    if found is None or found["number"] != number:
        raise ToolError(
            f"There is no version {number}. It may have been deleted: numbers are not used again. list_dataset_versions shows those there are"
        )
    return found


def _need_frozen(version: dict[str, Any]) -> None:
    if version["state"] == "freezing":
        raise ToolError(
            f"Version {version['number']} is still being made. get_dataset_version tells how far it is"
        )
    if version["state"] == "failed":
        raise ToolError(
            f"Version {version['number']} could not be made, so there is nothing in it: {version['error']}"
        )


# --- Looking ---


class Changes(BaseModel):
    """Images, compared with another version."""

    compared_with: int = Field(description="Number of the version before")
    new: int
    changed: int = Field(description="Other labels, another split or another image file")
    gone: int
    same: int


class VersionRow(BaseModel):
    version: int = Field(description="Its number")
    state: State
    note: str
    images: int = Field(description="0 until it is frozen, like the other counts")
    annotations: int = Field(description="Boxes, outlines, and labels of whole images")
    splits: dict[str, int] = Field(description="Images per split of their task")
    since_previous: Changes | None = Field(description="Null for the first one")
    created_at: datetime
    created_by: str | None


class Annotations(BaseModel):
    boxes: int
    outlines: int
    whole_images: int


class Version(VersionRow):
    labels: dict[str, int] = Field(description="Annotations per label, with the names of that time")
    kinds: Annotations
    made_from: Literal["approved", "completed", "all", "filter"] = Field(
        description="Images of approved jobs, of completed ones too, of every job, or those of a filter"
    )
    only_some_labels: bool
    size_mb: float = Field(description="Of its image files")
    files_missing: list[str] = Field(
        description="Some of the images that are not in it because their file was gone"
    )
    files_missing_count: int
    files_changed_since: list[str] = Field(
        description="Some of its images whose file was no longer the frozen one at the last check"
    )
    files_checked_at: datetime | None
    progress: str | None = Field(description="How far it is, while it is being made")
    downloads: int
    error: str | None
    warnings: list[str] = Field(description="Only from create_dataset_version")
    link: str = Field(description="Where a person can look at it and download it in the web app")
    next: str


def _splits(counts: Mapping[str, int]) -> dict[str, int]:
    return {split: counts.get(split, 0) for split in SPLITS}


def _changes(number: int | None, counts: Mapping[str, Any] | None) -> Changes | None:
    if number is None or not counts:
        return None
    return Changes(
        compared_with=number, **{key: counts[key] for key in ("new", "changed", "gone", "same")}
    )


def _row(version: dict[str, Any]) -> dict[str, Any]:
    changes = version["changes"]
    return {
        "version": version["number"],
        "state": version["state"],
        "note": version["note"],
        "images": version["images"],
        "annotations": version["label_count"],
        "splits": _splits(version["splits"]),
        "since_previous": _changes(changes and changes["number"], changes),
        "created_at": version["created_at"],
        "created_by": version["created_by"],
    }


#: They name the version, because without a number the tools take the newest frozen one.
NEXT = {
    "freezing": "Still being made, and goes on by itself. Call get_dataset_version with version={number} in half a minute",
    "frozen": "Save it with download_dataset_version and version={number} if you have that tool, otherwise give the user the link",
    "failed": "Read the error, then try create_dataset_version again",
}


def _progress(version: dict[str, Any]) -> str:
    """The labels are copied in one moment, and then the files are read one after another."""
    if not version["files_total"]:
        return "copying the labels"
    return f"{version['files_done']} of {version['files_total']} image files read"


def _describe(
    api: Api, project_id: int, version: dict[str, Any], warnings: list[str] | None = None
) -> Version:
    kinds, missing, problems = (version[key] for key in ("kinds", "missing", "file_problems"))
    is_freezing = version["state"] == "freezing"
    return Version(
        **_row(version),
        labels={label["name"]: label["count"] for label in version["labels"]},
        kinds=Annotations(
            boxes=kinds.get("box", 0),
            outlines=kinds.get("outline", 0),
            whole_images=kinds.get("tag", 0),
        ),
        made_from="filter" if version["which"] == "chosen" else version["which"],
        only_some_labels=version["label_filter"] is not None,
        size_mb=round(version["size_bytes"] / 1_000_000, 3),
        files_missing=missing["files"][:10],
        files_missing_count=missing["count"],
        files_changed_since=problems["files"][:10],
        files_checked_at=version["files_checked_at"],
        progress=_progress(version) if is_freezing else None,
        downloads=version["download_count"],
        error=version["error"],
        warnings=warnings or [],
        link=_link(api, project_id, version),
        next=NEXT[version["state"]].format(number=version["number"]),
    )


class VersionList(BaseModel):
    versions: list[VersionRow]
    total: int
    newest: int | None = Field(description="Number of the newest frozen version")
    next_page: int | None


@toolset.tool("List dataset versions", "read")
async def list_dataset_versions(
    api: ApiDep,
    project_id: ProjectId,
    search: Annotated[str | None, Field(max_length=200, description="Part of the note")] = None,
    page: Annotated[int, Field(ge=1)] = 1,
    limit: Annotated[int, Field(ge=1, le=PAGE, description="Versions per page")] = 10,
) -> VersionList:
    """The dataset versions of a project, newest first: frozen images and labels that never change again."""
    found = await api.get(_path(project_id), search=search, limit=limit, offset=(page - 1) * limit)
    return VersionList(
        versions=[VersionRow(**_row(row)) for row in found["versions"]],
        total=found["total"],
        newest=found["newest"],
        next_page=page + 1 if page * limit < found["total"] else None,
    )


VersionNumber = Annotated[
    int | None, Field(ge=1, description="Its number. Left out, the newest frozen one")
]


@toolset.tool("Look at a dataset version", "read")
async def get_dataset_version(
    api: ApiDep, project_id: ProjectId, version: VersionNumber = None
) -> Version:
    """What is in a dataset version, or how far it is while it is being made, and where a person can download it."""
    return _describe(api, project_id, await _find(api, project_id, version))


# --- Making one ---


WhichImages = Annotated[
    Images | None,
    Field(
        description="approved, which is meant when this is left out: images of jobs that somebody approved. completed: also of jobs that are done but not approved. all: every image in a task, finished or not"
    ),
]
ChosenImages = Annotated[
    ImageFilter | None,
    Field(description="Instead of `images`: those in a task that match, approved or not"),
]
OnlyLabels = Annotated[
    list[str] | None,
    Field(
        min_length=1,
        max_length=200,
        description="Only keep annotations with these labels, by name or id. Images without them stay in, empty",
    ),
]
LeaveOutDoubles = Annotated[
    bool,
    Field(
        description="Leave out images that are in several jobs. Otherwise each is in once, as in the job approved last"
    ),
]


class JobsLeftOut(BaseModel):
    images: int
    jobs: int
    tasks: list[str] = Field(description="Some of their names")


class LeftOut(BaseModel):
    not_approved: JobsLeftOut = Field(description="In jobs that are done, but not approved")
    not_finished: JobsLeftOut = Field(description="In jobs somebody still has to finish")
    in_no_task: int | None = Field(
        description="Images. They get labels in a task. Null with a filter: those that match it are left out too, but not counted"
    )
    files_missing: list[str] = Field(description="Some of the images whose file is gone")
    files_missing_count: int


class VersionPreview(BaseModel):
    version: int = Field(description="The number it would get")
    images: int
    annotations: int
    labels: dict[str, int] = Field(description="Annotations per label")
    splits: dict[str, int] = Field(description="Images per split of their task")
    in_several_jobs: int = Field(description="Images of this choice that are in more than one job")
    left_out: LeftOut
    images_per_choice: dict[Images, int] = Field(description="What `images` would come to")
    since_newest: Changes | None = Field(
        description="Null when it would be the first one. Image files that were replaced are only noticed when a version is made, and not counted here"
    )
    warnings: list[str]


async def _rules(
    api: Api,
    project_id: int,
    images: Images | None,
    chosen: ImageFilter | None,
    labels: list[str] | None,
    leave_out_doubles: bool,
) -> dict[str, Any]:
    if images and chosen is not None:
        raise ToolError(
            "Give either images or a filter, not both: a filter does not look at whether a job is approved"
        )
    rules: dict[str, Any] = {
        "which": images or "approved",
        "duplicates": "leave_out" if leave_out_doubles else "last",
    }
    if chosen is not None:
        rules["which"] = "chosen"
        rules["scope"] = {"filters": await chosen.params(api, project_id)}
    if labels:
        known = await project_labels(api, project_id)
        rules["label_ids"] = [known.id_of(name) for name in labels]
    return rules


def _split_warnings(splits: Mapping[str, int]) -> list[str]:
    """What YOLO and COCO make of the splits. Nothing in either file says so."""
    if not sum(splits.values()):
        return []
    warnings = []
    if not splits.get("val"):
        warnings.append(
            "No image is in a task with the split val, so data.yaml of YOLO names the training images for validation and the scores will look too good"
        )
    if none := splits.get("none"):
        warnings.append(
            f"Images without a split: {none}. YOLO puts them into train, COCO into a file of their own"
        )
    return warnings


def _nothing_in_it(found: dict[str, Any]) -> str:
    counts = ", ".join(f"{name} {count}" for name, count in found["choices"].items())
    if gone := found["missing"]["count"]:
        return f"There is nothing to put in: the files of all {gone} images are gone"
    return f"There is no image to put in. What each choice of images comes to: {counts}"


def _warnings(found: dict[str, Any], rules: dict[str, Any]) -> list[str]:
    if not found["images"]:
        return [_nothing_in_it(found)]
    warnings = []
    if found["is_freezing"]:
        warnings.append("Another version is being made. This one can only follow once that is done")
    if found["suggestions"]:
        warnings.append(
            f"Suggestions on these images that nobody has decided about: {found['suggestions']}. They are not in a version until somebody accepts them"
        )
    if not sum(label["count"] for label in found["labels"]):
        warnings.append("Not one of these images has a label")
    if found["missing"]["count"]:
        warnings.append(
            f"Images that would be left out because their file is gone: {found['missing']['count']}"
        )
    if rules["which"] in ("completed", "all"):
        warnings.append("Labels that nobody approved go in too")
    if rules["which"] == "chosen":
        warnings.append(
            "A filter does not look at whether a job is approved, so labels that nobody checked can be among them"
        )
        warnings.append("Images that match the filter but are in no task are left out")
    if rules.get("label_ids"):
        warnings.append("Images without the chosen labels go in too, with nothing on them")
    return warnings + _split_warnings(found["splits"])


def _jobs_left_out(found: Mapping[str, Any]) -> JobsLeftOut:
    # Empty when the choice does not leave out any
    return JobsLeftOut(
        images=found.get("images", 0), jobs=found.get("jobs", 0), tasks=found.get("tasks", [])
    )


@toolset.tool("Preview a dataset version", "read")
async def preview_dataset_version(
    api: ApiDep,
    project_id: ProjectId,
    images: WhichImages = None,
    filter: ChosenImages = None,
    labels: OnlyLabels = None,
    leave_out_doubles: LeaveOutDoubles = False,
) -> VersionPreview:
    """What a dataset version would hold if it was made now, what it would leave out and why, and how it differs from the newest one. Keeps nothing. Show the user before create_dataset_version. Needs the maintainer role."""
    rules = await _rules(api, project_id, images, filter, labels, leave_out_doubles)
    path = _path(project_id)
    found = await api.post(f"{path}/preview", rules)
    # One after the other: both look at every image
    since = await api.post(f"{path}/preview/changes", {**rules, "limit": 1})
    changes = _changes(since["number"], since["counts"])
    warnings = _warnings(found, rules)
    if changes and found["images"] and not (changes.new or changes.changed or changes.gone):
        warnings.append(
            f"Images, labels and splits are the same as in version {changes.compared_with}. A new one only makes sense if image files were replaced since, which a preview does not notice"
        )
    missing = found["missing"]
    return VersionPreview(
        version=found["number"],
        images=found["images"],
        annotations=sum(label["count"] for label in found["labels"]),
        labels={label["name"]: label["count"] for label in found["labels"]},
        splits=_splits(found["splits"]),
        in_several_jobs=found["duplicates"],
        left_out=LeftOut(
            not_approved=_jobs_left_out(found["unapproved"]),
            not_finished=_jobs_left_out(found["unfinished"]),
            # api-core says 0 for a filter without having counted
            in_no_task=None if filter is not None else found["in_no_task"],
            files_missing=missing["files"][:10],
            files_missing_count=missing["count"],
        ),
        images_per_choice=found["choices"],
        since_newest=changes,
        warnings=warnings,
    )


async def _wait(
    ctx: Context,
    row: dict[str, Any],
    is_working: Callable[[dict[str, Any]], bool],
    again: Callable[[], Any],
    said: Callable[[dict[str, Any]], str],
) -> dict[str, Any]:
    """Look at a row until the worker is done with it, or until it takes too long to wait for.

    The work goes on without us, so when api-core does not answer for a moment, the row is given as it was last seen. An error would hide that there is one.
    """
    began = anyio.current_time()
    pause = 0.5
    while is_working(row):
        spent = anyio.current_time() - began
        if spent >= WAIT:
            break
        await ctx.report_progress(round(spent, 1), WAIT, said(row))
        await anyio.sleep(min(pause, WAIT - spent))
        pause = min(pause * 1.5, 4)
        try:
            row = await again()
        except ApiError as error:
            if error.status < 500:
                raise
            break
        except ToolError:
            break
    return row


@toolset.tool("Create a dataset version", "write")
async def create_dataset_version(
    api: ApiDep,
    ctx: Context,
    project_id: ProjectId,
    note: Annotated[
        str,
        Field(max_length=500, description="What is in it or what it is for, so that people know"),
    ] = "",
    images: WhichImages = None,
    filter: ChosenImages = None,
    labels: OnlyLabels = None,
    leave_out_doubles: LeaveOutDoubles = False,
) -> Version:
    """Freeze the images and labels of a project as they are now, so that it stays clear what a model was trained on. The project goes on changing, the version does not. Use the arguments of the preview_dataset_version that the user agreed to. Needs the maintainer role. Waits up to 45 seconds; if it takes longer, call get_dataset_version with the number of this one."""
    rules = await _rules(api, project_id, images, filter, labels, leave_out_doubles)
    path = _path(project_id)
    found = await api.post(f"{path}/preview", rules)
    if found["is_freezing"]:
        raise ToolError("Another version is being made. Wait until it is done, then try again")
    if not found["images"]:
        raise ToolError(_nothing_in_it(found))
    version = await api.post(path, {**rules, "note": note})
    version = await _wait(
        ctx,
        version,
        lambda row: row["state"] == "freezing",
        lambda: api.get(_path(project_id, version)),
        _progress,
    )
    if version["state"] == "failed":
        raise ToolError(f"Version {version['number']} could not be made: {version['error']}")
    return _describe(api, project_id, version, _warnings(found, rules))


# --- Comparing ---


class LabelCounts(BaseModel):
    label: str
    before: int
    after: int


class DifferentImage(BaseModel):
    image_id: UUID
    filename: str
    annotations: int | None = Field(None, description="How many it has, when it is new or gone")
    changes: dict[str, int] | None = Field(
        None, description="What is different on it and how often, when it is in both versions"
    )


class Comparison(BaseModel):
    after: int = Field(description="Number of the version that is compared")
    images: Changes
    labels: list[LabelCounts] = Field(description="Annotations per label")
    kinds_of_change: dict[Change, int] = Field(
        description="On all changed images together. relabelled: another label. moved: another shape. details: other attributes or another rotation. split and file: images whose split or file is another"
    )
    group: Group
    examples: list[DifferentImage] = Field(description="Images of `group`, a page of them")
    total: int = Field(description="Images of `group`, on all pages")
    next_page: int | None
    link: str = Field(description="Where a person sees both next to each other in the web app")


def _in_words(image: dict[str, Any], names: Mapping[str, str]) -> dict[str, int]:
    """The changes of one image, the same ones together."""

    def name(shape: Mapping[str, Any]) -> str:
        return quoted(names.get(shape["label"], "unknown label"))

    found: Counter[str] = Counter()
    for change in image["changes"]:
        kind, before, after = change["kind"], change["before"], change["after"]
        if kind == "split":
            found[f"split {image['before']['split']} to {image['after']['split']}"] += 1
        elif kind == "file":
            found["another image file"] += 1
        elif kind == "relabelled":
            found[f"relabelled {name(before)} to {name(after)}"] += 1
        else:
            found[f"{kind} {name(after or before)}"] += 1
    return dict(found.most_common())


@toolset.tool("Compare two dataset versions", "read")
async def compare_dataset_versions(
    api: ApiDep,
    project_id: ProjectId,
    before: Annotated[
        int | None,
        Field(ge=1, description="Number of the older one. Left out, the frozen one before `after`"),
    ] = None,
    after: VersionNumber = None,
    group: Annotated[Group, Field(description="Which images to list")] = "changed",
    kind: Annotated[
        Change | None, Field(description="Only list changed images with this change")
    ] = None,
    page: Annotated[int, Field(ge=1)] = 1,
    limit: Annotated[int, Field(ge=1, le=30, description="Images per page")] = 10,
) -> Comparison:
    """How one dataset version differs from another: images that are new, changed or gone, annotations per label, and what changed on single images. Explains why a model trained on one does better or worse than on the other. view_image shows an image as it is now, which can be neither of the two."""
    if kind and group != "changed":
        raise ToolError("kind is about images that are in both versions. Use it with group=changed")
    new = await _find(api, project_id, after)
    _need_frozen(new)
    if before is None:
        old = await _first(
            api,
            project_id,
            lambda row: row["state"] == "frozen" and row["number"] < new["number"],
        )
        if old is None:
            raise ToolError(f"There is no frozen version before version {new['number']}")
    else:
        old = await _find(api, project_id, before)
        _need_frozen(old)
    if old["id"] == new["id"]:
        raise ToolError("These are the same version. Choose two different ones")

    path = f"{_path(project_id, new)}/compare"
    pair = {"from": old["id"]}
    found = await api.get(path, **pair)
    listed = await api.get(
        f"{path}/images", **pair, group=group, kind=kind, limit=limit, offset=(page - 1) * limit
    )
    # A label can have been renamed in between. The newer name is the one people know
    names = {label["id"]: label["name"] for version in (old, new) for label in version["labels"]}
    at_once = anyio.CapacityLimiter(AT_ONCE)

    async def example(row: dict[str, Any]) -> DifferentImage:
        shown = DifferentImage(image_id=row["id"], filename=row["filename"])
        if group != "changed":
            shown.annotations = row["changes"]
            return shown
        async with at_once:
            shown.changes = _in_words(await api.get(f"{path}/images/{row['id']}", **pair), names)
        return shown

    changes = _changes(old["number"], found["counts"])
    assert changes
    return Comparison(
        after=new["number"],
        images=changes,
        labels=[
            LabelCounts(label=label["name"], before=label["before"], after=label["after"])
            for label in found["labels"]
        ],
        kinds_of_change=found["kinds"],
        group=group,
        examples=await asyncio.gather(*map(example, listed["images"])),
        total=listed["total"],
        next_page=page + 1 if page * limit < listed["total"] else None,
        link=f"{_link(api, project_id, new)}&from={old['id']}",
    )


# --- Downloading ---


#: What api-core calls each format: what is taken from the version, and the kind of file.
FORMATS = {
    "coco_boxes": ("boxes", "coco"),
    "coco_outlines": ("outlines", "coco"),
    "yolo_boxes": ("boxes", "yolo"),
    "yolo_outlines": ("outlines", "yolo"),
    "classification_csv": ("tags", "csv"),
}


class SavedVersion(BaseModel):
    version: int
    format: str
    path: str | None = Field(
        description="On the machine of the user. Null while the server is still putting the file together"
    )
    size_mb: float | None
    warnings: list[str]
    next: str | None


def _download_warnings(version: dict[str, Any], format: str, include_images: bool) -> list[str]:
    """What happens to annotations of the other kinds, and what training would trip over. Refuses a file that would be empty."""
    content, file = FORMATS[format]
    boxes, outlines, whole = (version["kinds"].get(kind, 0) for kind in ("box", "outline", "tag"))
    number = version["number"]
    warnings = []
    if content == "tags":
        if not whole:
            raise ToolError(
                f"No image of version {number} has a label as a whole, and classification_csv holds nothing else"
            )
        if boxes + outlines:
            warnings.append(f"Boxes and outlines are not in it: {boxes + outlines}")
        return warnings
    if not boxes + outlines:
        raise ToolError(
            f"Version {number} has no boxes and no outlines. classification_csv holds the labels of whole images: {whole}"
        )
    if content == "boxes" and outlines:
        warnings.append(f"Outlines that are written as the box around them: {outlines}")
    if content == "outlines" and boxes:
        warnings.append(f"Boxes that are written as an outline with four corners: {boxes}")
    if whole:
        warnings.append(f"Labels of whole images are not in it: {whole}")
    if file == "yolo" and not include_images:
        warnings.append(
            "Only label files, without the pictures. Training needs include_images=true"
        )
    return warnings + _split_warnings(version["splits"])


@toolset.tool("Download a dataset version", "write", transport="stdio")
async def download_dataset_version(
    api: ApiDep,
    ctx: Context,
    project_id: ProjectId,
    format: Annotated[
        Literal["coco_boxes", "coco_outlines", "yolo_boxes", "yolo_outlines", "classification_csv"],
        Field(
            description="Boxes for object detection, outlines for segmentation, as COCO JSON or YOLO text files. classification_csv has a line for each image and label it has as a whole"
        ),
    ],
    version: VersionNumber = None,
    include_images: Annotated[
        bool,
        Field(description="Put the pictures in the file. YOLO needs them, but it gets much larger"),
    ] = False,
) -> SavedVersion:
    """Save a dataset version as a ZIP file in the user's download folder. The same version and format always give the same labels. Never replaces a file. A large one takes the server more than 45 seconds: then call this again with the same arguments and the number of the version, which goes on where it was."""
    found = await _find(api, project_id, version)
    _need_frozen(found)
    warnings = _download_warnings(found, format, include_images)
    folder = download_folder(api, _link(api, project_id, found))

    content, file = FORMATS[format]
    path = f"{_path(project_id, found)}/downloads"
    built = await api.post(
        path, {"content": content, "format": file, "with_images": include_images}
    )
    built = await _wait(
        ctx,
        built,
        lambda row: row["status"] in ("pending", "processing"),
        lambda: api.get(f"{path}/{built['id']}"),
        lambda _: "The server is putting the file together",
    )
    if built["status"] == "failed":
        reason = (built["error"] or "no reason was given").rstrip(".")
        raise ToolError(f"The file could not be made: {reason}. Nothing was saved")
    answer = SavedVersion(
        version=found["number"],
        format=format,
        path=None,
        size_mb=None,
        warnings=warnings,
        next=None,
    )
    if built["status"] != "completed":
        answer.next = f"The server is still putting the file together, and nothing is saved yet. Call this again in a minute with the same arguments and version={found['number']}"
        return answer
    with_images = "-images" if include_images else ""
    target, written = await save_zip(
        api,
        ctx,
        f"/projects/{project_id}/exports/{built['id']}/download",
        built["size_bytes"],
        folder,
        f"project-{project_id}-version-{found['number']}-{format}{with_images}",
    )
    answer.path, answer.size_mb = str(target), round(written / 1_000_000, 3)
    return answer
