"""Exports: the labels of a project as a file that a model can be trained on."""

import os
import tempfile
from pathlib import Path
from typing import Annotated, Any, Literal
from uuid import UUID

import anyio
from anyio import to_thread
from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, Field

from ..client import Api, ApiError
from ..filters import ImageFilter
from ..lookups import project_labels
from ..toolkit import ApiDep, Toolset

toolset = Toolset("exports")

#: How long create_export waits for the file, in seconds.
WAIT = 45
CHUNK = 1024 * 1024

ProjectId = Annotated[int, Field(description="From list_projects", ge=1)]
ExportId = Annotated[UUID, Field(description="From create_export or list_exports")]

ExportFormat = Annotated[
    Literal["coco_boxes", "coco_outlines", "yolo_boxes", "yolo_outlines", "classification_csv"],
    Field(
        description="Boxes for object detection, outlines for segmentation, as COCO JSON or YOLO text files. classification_csv lists the path, class and split of each image, where the class is a label given to the whole image"
    ),
]

#: What api-core calls each format: the kind of label it is about, and the kind of file. They are given together because it accepts pairs that make no sense: outlines as `yolo_detect` come out as empty label files. `image_folder` is missing on purpose: api-core writes the pictures for it but neither folders nor a list of classes, so the classes are lost.
FORMATS = {
    "coco_boxes": ("detection", "coco_json"),
    "coco_outlines": ("segmentation", "coco_json"),
    "yolo_boxes": ("detection", "yolo_detect"),
    "yolo_outlines": ("segmentation", "yolo_seg"),
    "classification_csv": ("classification", "manifest_csv"),
}
NAMES = {pair: name for name, pair in FORMATS.items()}

ShapeLabels = Annotated[
    list[str] | None,
    Field(
        max_length=200,
        description="Only write boxes and outlines with these labels, by name or id. Images without them stay in, empty: use filter.labels to choose images",
    ),
]
ConvertShapes = Annotated[
    bool | None,
    Field(
        description="Also write the other kind of shape: an outline as the box around it, or a box as a rectangular outline. Left out, outlines become boxes but boxes do not become outlines"
    ),
]
IncludeImages = Annotated[
    bool,
    Field(description="Put the pictures in the file. YOLO needs them, but it gets much larger"),
]


class ExportPreview(BaseModel):
    format: str
    images: int
    annotations: int = Field(
        description="Boxes, outlines, or labels of whole images that would be written"
    )
    labels: dict[str, int] = Field(description="Annotations per label")
    splits: dict[str, int] = Field(
        description="Images per split of their tasks. An image in tasks of two splits counts in both"
    )
    warnings: list[str]


async def _request(
    api: Api,
    project_id: int,
    export_format: str,
    images: ImageFilter | None,
    labels: list[str] | None,
    convert_shapes: bool | None,
    include_images: bool,
) -> dict[str, Any]:
    mode, output = FORMATS[export_format]
    if mode == "classification" and (labels or convert_shapes):
        raise ToolError(
            "labels and convert_shapes are about boxes and outlines, and classification_csv has none. Leave them out"
        )
    options: dict[str, Any] = {}
    if labels:
        known = await project_labels(api, project_id)
        options["label_filter"] = [known.id_of(name) for name in labels]
    if mode == "detection":
        options["include_bbox_from_segmentation"] = convert_shapes is not False
    if mode == "segmentation":
        options["convert_bbox_to_segmentation"] = bool(convert_shapes)
        # COCO wants a box with every outline, and many loaders fail without one
        options["include_bbox_alongside_segmentation"] = output == "coco_json"
    return {
        "export_mode": mode,
        "output_format": output,
        "include_images": include_images,
        "filter_snapshot": await (images or ImageFilter()).params(api, project_id),
        "mode_options": options,
    }


async def _preview(
    api: Api, project_id: int, export_format: str, request: dict[str, Any]
) -> ExportPreview:
    path = f"/projects/{project_id}"
    found = await api.post(f"{path}/exports/preview", request)
    total = found["image_count"]
    splits = found["split_counts"]
    warnings = list(found["warnings"])

    chosen = request["filter_snapshot"]
    if total and chosen.get("has_suggestions") is not False:
        waiting = await api.get(
            f"{path}/explore",
            **{**chosen, "has_suggestions": True},
            page_size=1,
            include_bboxes=False,
            include_polygons=False,
        )
        if waiting["total"]:
            warnings.append(
                f"Images with suggestions that nobody has decided about: {waiting['total']}. Suggestions are not in an export until somebody accepts them"
            )
    if any("without annotations" in warning for warning in warnings):
        warnings.append(
            "Images without annotations are written as images with nothing on them, and a model learns from them to find nothing there. If they are just not labelled yet, leave them out with the filter is_annotated=true"
        )
    if request["mode_options"].get("label_filter"):
        warnings.append(
            "Images without the chosen labels are in the export too, with nothing on them"
        )
    if sum(splits.values()) > total:
        warnings.append(
            "Some images are in tasks of several splits. Each lands in only one of them, and which one is left to chance"
        )
    if export_format.startswith("yolo"):
        if not splits["val"]:
            warnings.append(
                "No image is in a task with the split val, so data.yaml names the training images for validation and the scores will look too good"
            )
        if splits["none"] or sum(splits.values()) < total:
            warnings.append("Images without a split go to train")
        if not request["include_images"]:
            warnings.append(
                "Only label files, without the pictures. Training needs include_images=true"
            )
    if export_format == "classification_csv" and sum(found["class_counts"].values()):
        warnings.append(
            "Each image gets one class. These counts are of all labels given to whole images; where an image has several, only one is written, so the file can hold fewer"
        )
    return ExportPreview(
        format=export_format,
        images=total,
        annotations=sum(found["annotation_counts"].values()),
        labels={name: count for name, count in found["class_counts"].items() if count},
        splits=splits,
        warnings=warnings,
    )


@toolset.tool("Preview an export", "read")
async def preview_export(
    api: ApiDep,
    project_id: ProjectId,
    format: ExportFormat,
    filter: Annotated[ImageFilter | None, Field(description="Left out, every image")] = None,
    labels: ShapeLabels = None,
    convert_shapes: ConvertShapes = None,
    include_images: IncludeImages = False,
) -> ExportPreview:
    """What an export would hold, and what is wrong with it, without making one. Show the user before create_export. Suggestions nobody accepted are never in an export."""
    request = await _request(
        api, project_id, format, filter, labels, convert_shapes, include_images
    )
    return await _preview(api, project_id, format, request)


class ExportRow(BaseModel):
    id: UUID
    name: str | None
    format: str
    status: str = Field(description="pending, processing, completed or failed")
    images: int | None = Field(description="Null until it is completed")
    annotations: int | None
    size_mb: float | None
    created_at: str
    created_by: str | None


class Export(ExportRow):
    labels: dict[str, int] = Field(description="Annotations per label")
    splits: dict[str, int] = Field(description="Images per split")
    includes_images: bool
    message: str | None
    error: str | None
    warnings: list[str] = Field(description="Only from create_export")
    link: str = Field(description="Where a person can download it in the web app")
    next: str


def _row(export: dict[str, Any]) -> dict[str, Any]:
    pair = (export["export_mode"], export["output_format"])
    summary = export["summary"] or {}
    size = export["artifact_size_bytes"]
    return {
        "id": export["id"],
        "name": export["name"],
        "format": NAMES.get(pair, " as ".join(pair)),
        "status": export["status"],
        "images": summary.get("image_count"),
        "annotations": summary.get("annotation_count"),
        "size_mb": None if size is None else round(size / 1_000_000, 3),
        "created_at": export["created_at"][:16],
        "created_by": (export["created_by_user"] or {}).get("full_name"),
    }


def _describe(
    api: Api, project_id: int, export: dict[str, Any], warnings: list[str] | None = None
) -> Export:
    summary = export["summary"] or {}
    ways = {
        "completed": "Save it with download_export if you have that tool, otherwise give the user the link",
        "failed": "Read the error, then try create_export again",
    }
    return Export(
        **_row(export),
        labels=summary.get("class_counts", {}),
        splits=summary.get("split_counts", {}),
        includes_images=export["include_images"],
        message=export["message"],
        error=export["error_message"],
        warnings=warnings or [],
        link=api.web_link(f"/dashboard/projects/{project_id}?tab=history"),
        next=ways.get(export["status"], "Still being made. Call get_export in half a minute"),
    )


@toolset.tool("Create an export", "write")
async def create_export(
    api: ApiDep,
    ctx: Context,
    project_id: ProjectId,
    format: ExportFormat,
    filter: Annotated[ImageFilter | None, Field(description="Left out, every image")] = None,
    labels: ShapeLabels = None,
    convert_shapes: ConvertShapes = None,
    include_images: IncludeImages = False,
    name: Annotated[
        str | None, Field(max_length=255, description="Left out, one is made up")
    ] = None,
    message: Annotated[str | None, Field(max_length=1000, description="A note for people")] = None,
) -> Export:
    """Make a file with the labels of a project, for training or to hand over. Needs the maintainer role. Waits up to 45 seconds; if it takes longer, call get_export."""
    request = await _request(
        api, project_id, format, filter, labels, convert_shapes, include_images
    )
    preview = await _preview(api, project_id, format, request)
    if not preview.images:
        raise ToolError("No image matches the filter, so there is nothing to export")
    path = f"/projects/{project_id}/exports"
    try:
        export = await api.post(path, {**request, "name": name, "message": message})
    except ApiError as error:
        if error.status == 403:
            raise ToolError("Only maintainers of the project can create exports") from error
        raise

    began = anyio.current_time()
    pause = 0.5
    while export["status"] in ("pending", "processing"):
        spent = anyio.current_time() - began
        if spent >= WAIT:
            break
        await ctx.report_progress(round(spent), WAIT, f"The export is {export['status']}")
        await anyio.sleep(min(pause, WAIT - spent))
        pause = min(pause * 1.5, 4)
        export = await api.get(f"{path}/{export['id']}")
    if export["status"] == "failed":
        raise ToolError(
            f"Export {export['id']} failed: {export['error_message'] or 'no reason was given'}. The worker may try again by itself: get_export tells"
        )
    return _describe(api, project_id, export, preview.warnings)


@toolset.tool("Look at an export", "read")
async def get_export(api: ApiDep, project_id: ProjectId, export_id: ExportId) -> Export:
    """Whether an export is done, what is in it, and where a person can download it."""
    export = await api.get(f"/projects/{project_id}/exports/{export_id}")
    return _describe(api, project_id, export)


class ExportList(BaseModel):
    exports: list[ExportRow]
    total: int
    next_page: int | None


@toolset.tool("List exports", "read")
async def list_exports(
    api: ApiDep,
    project_id: ProjectId,
    status: Literal["pending", "processing", "completed", "failed"] | None = None,
    page: Annotated[int, Field(ge=1)] = 1,
    limit: Annotated[int, Field(ge=1, le=50, description="Exports per page")] = 10,
) -> ExportList:
    """The exports made so far, newest first. get_export tells more about one."""
    found = await api.get(
        f"/projects/{project_id}/exports", status=status, page=page, page_size=limit
    )
    return ExportList(
        exports=[ExportRow(**_row(export)) for export in found["exports"]],
        total=found["total"],
        next_page=page + 1 if page * limit < found["total"] else None,
    )


class Download(BaseModel):
    path: str = Field(description="On the machine of the user")
    format: str
    size_mb: float


def _keep(part: Path, folder: Path, stem: str) -> Path:
    """Give a finished download its name, or the next free one. Opening with `x` claims a name, so that nothing that is there is ever replaced."""
    number = 1
    while True:
        target = folder / (f"{stem}.zip" if number == 1 else f"{stem}-{number}.zip")
        try:
            target.open("x").close()
        except FileExistsError:
            number += 1
            continue
        os.replace(part, target)
        return target


@toolset.tool("Download an export", "write", transport="stdio")
async def download_export(
    api: ApiDep, ctx: Context, project_id: ProjectId, export_id: ExportId
) -> Download:
    """Save a finished export as a ZIP file in the user's download folder. Never replaces a file."""
    path = f"/projects/{project_id}/exports/{export_id}"
    export = await api.get(path)
    about = _describe(api, project_id, export)
    if about.status != "completed":
        raise ToolError(f"This export is {about.status}. {about.error or about.next}")
    if api.settings.download_dir is None:
        raise ToolError(
            f"No download folder is set. The user can name one in the settings of this MCP server, with the environment variable ANNOTATEANU_DOWNLOAD_DIR, and restart it. Until then they can download the export at {about.link}"
        )
    folder = api.settings.download_dir.expanduser().absolute()
    size = export["artifact_size_bytes"]
    part = None
    try:
        folder.mkdir(parents=True, exist_ok=True)
        handle, partial = tempfile.mkstemp(".part", ".annotateanu-", folder)
        part = Path(partial)
        written = reported = 0
        with os.fdopen(handle, "wb") as file:
            async with api.stream(f"{path}/download") as response:
                async for chunk in response.aiter_bytes(CHUNK):
                    await to_thread.run_sync(file.write, chunk)
                    written += len(chunk)
                    if size and written - reported >= size / 20:
                        reported = written
                        await ctx.report_progress(written, size, "Downloading")
        if size is not None and written != size:
            raise ToolError(
                f"Only {written} of {size} bytes arrived, so nothing was saved. Try again"
            )
        kind = NAMES.get((export["export_mode"], export["output_format"]), "export")
        target = _keep(part, folder, f"project-{project_id}-{kind}-{export_id.hex[:8]}")
    except OSError as error:
        raise ToolError(f"Cannot save in {folder}: {error.strerror or error}") from error
    finally:
        if part is not None:
            part.unlink(missing_ok=True)
    return Download(path=str(target), format=about.format, size_mb=round(written / 1_000_000, 3))
