"""The archive of a frozen version. It is built from the version alone and dated by it, so the same request gives the same files whenever it is made."""

import asyncio
import csv
import hashlib
import io
import json
import re
import zipfile
from datetime import datetime
from pathlib import Path
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncConnection

from app.config import settings
from app.helpers.errors import RefusalError, public_message
from app.helpers.images import upright_file
from app.helpers.logger import logger
from app.repositories.dataset_version import DatasetVersionRepository
from app.repositories.export import ExportRepository
from app.repositories.project import ProjectRepository
from app.repositories.user import UserAsyncRepository
from app.services.export import (
    build_coco_json,
    build_yolo_data_yaml,
    build_yolo_from_coco,
    to_json,
)
from app.services.image_file import resolve_image_path
from app.services.storage_connection import StorageConnectionService
from app.services.storage_s3 import S3Service

SPLITS = ("train", "val", "test")
FILES_IN_ERROR = 3


def _corners(shape: dict) -> dict:
    return dict(zip(("x_min", "y_min", "x_max", "y_max"), shape["box"]))


def _annotations(images: list[dict], mode: str) -> list[dict]:
    """Every outline and box in the one form that the format takes: a box as an outline with four corners, an outline as the box around it."""
    found = []
    for image in images:
        for shape in image["shapes"]:
            if shape["kind"] == "tag":
                continue
            same = {
                "id": shape["id"],
                "label_id": shape["label"],
                "attributes": shape.get("attributes"),
                "shared_image_id": image["image_id"],
            }
            if mode == "segmentation":
                left, top, right, bottom = shape["box"]
                polygon = shape.get("polygon") or [
                    [left, top],
                    [right, top],
                    [right, bottom],
                    [left, bottom],
                ]
                found.append({**same, "polygon": polygon, "type": "segmentation"})
            elif None not in shape["box"]:
                found.append({**same, **_corners(shape), "type": "detection"})
    return found


def _coco(version: dict, project_name: str, images: list[dict], mode: str) -> dict:
    as_images = [
        {
            "id": image["image_id"],
            "file_path": image["file_path"],
            "width": image["width"] or 0,
            "height": image["height"] or 0,
        }
        for image in images
    ]
    coco = build_coco_json(
        as_images,
        _annotations(images, mode),
        version["labels"],
        mode,
        include_bbox_alongside_seg=True,
    )
    # Neither today's date nor who downloads it belongs into a file that must not change
    coco["info"] = {
        "description": f"{project_name}, version {version['number']}",
        "version": str(version["number"]),
        "year": version["frozen_at"].year,
        "date_created": version["frozen_at"].isoformat(),
    }
    return coco


def _image_list(images: list[dict]) -> str:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["file_path", "split", "width", "height", "labels", "sha256"])
    for image in images:
        writer.writerow(
            [
                image[key]
                for key in ("file_path", "split", "width", "height", "label_count", "sha256")
            ]
        )
    return out.getvalue()


def _class_list(version: dict, images: list[dict]) -> str:
    """One line per image and tag, so that an image with two tags loses none."""
    names = {label["id"]: label["name"] for label in version["labels"]}
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["file_path", "class_name", "split"])
    for image in images:
        tags = [
            names.get(shape["label"], "") for shape in image["shapes"] if shape["kind"] == "tag"
        ]
        for name in sorted(set(tags)) or [""]:
            writer.writerow([image["file_path"], name, image["split"]])
    return out.getvalue()


def text_files(
    version: dict, project_name: str, images: list[dict], mode: str, output_format: str
) -> tuple[dict[str, str | bytes], dict[str, str]]:
    """The archive without its pictures, by name, and the names that the pictures get in it."""
    files: dict[str, str | bytes] = {}
    names: dict[str, str] = {}
    if output_format == "manifest_csv":
        files["manifest.csv"] = _class_list(version, images)
    elif output_format == "coco_json":
        groups = {split: [i for i in images if i["split"] == split] for split in SPLITS}
        groups["none"] = [i for i in images if i["split"] not in SPLITS]
        for split, members in groups.items():
            if members:
                name = "annotations.json" if split == "none" else f"annotations_{split}.json"
                files[name] = to_json(_coco(version, project_name, members, mode), indent=2)
    else:
        coco = _coco(version, project_name, images, mode)
        yolo = build_yolo_from_coco(
            coco,
            "segment" if output_format == "yolo_seg" else "detect",
            {image["file_path"]: image["split"] for image in images},
        )
        names = yolo["image_names"]
        files |= {f"labels/{name}": body for name, body in yolo["label_files"].items()}
        files["data.yaml"] = build_yolo_data_yaml(yolo["names"], yolo["counts"])
        files["classes.txt"] = "\n".join(yolo["names"])
    files["images.csv"] = _image_list(images)
    files["version.json"] = json.dumps(
        {
            "project": project_name,
            "version": version["number"],
            "note": version["note"],
            "frozen_at": version["frozen_at"].isoformat(),
            "checksum": version["checksum"],
            "images": version["image_count"],
            "labels": {label["name"]: label["count"] for label in version["labels"]},
            "splits": version["split_counts"],
        },
        indent=2,
        ensure_ascii=False,
    )
    return files, names


def _entry(name: str, at: datetime, *, is_picture: bool = False) -> zipfile.ZipInfo:
    entry = zipfile.ZipInfo(name, at.timetuple()[:6])
    # Pictures are compressed already
    entry.compress_type = zipfile.ZIP_STORED if is_picture else zipfile.ZIP_DEFLATED
    entry.external_attr = 0o644 << 16
    return entry


def write_archive(
    path: Path,
    version: dict,
    files: dict[str, str | bytes],
    pictures: list[dict] | None,
    names: dict[str, str],
) -> int:
    """Write the ZIP file and return its size. Raises RefusalError when a picture is not the one that was frozen. Blocking."""
    at = version["frozen_at"]
    changed, missing = [], []
    path.parent.mkdir(parents=True, exist_ok=True)
    unfinished = path.with_suffix(".part")
    try:
        with zipfile.ZipFile(unfinished, "w") as archive:
            for name, body in files.items():
                archive.writestr(_entry(name, at), body, compresslevel=4)
            for image in pictures or []:
                try:
                    source = resolve_image_path(image["file_path"])
                    with source.open("rb") as file:
                        is_same = hashlib.file_digest(file, "sha256").hexdigest() == image["sha256"]
                    if not is_same:
                        changed.append(image["file_path"])
                    elif not changed and not missing:
                        name = names.get(image["file_path"], image["file_path"])
                        archive.writestr(
                            _entry(f"images/{name}", at, is_picture=True), upright_file(source)
                        )
                except OSError:
                    missing.append(image["file_path"])
        if changed or missing:
            raise RefusalError(_what_is_wrong(version["number"], changed, missing))
        unfinished.replace(path)
    finally:
        unfinished.unlink(missing_ok=True)
    return path.stat().st_size


def _what_is_wrong(number: int, changed: list[str], missing: list[str]) -> str:
    parts = []
    for files, what in ((changed, "changed"), (missing, "missing")):
        if files:
            names = ", ".join(files[:FILES_IN_ERROR]) + (
                ", …" if len(files) > FILES_IN_ERROR else ""
            )
            verb = "was" if len(files) == 1 else "were"
            verb = {"changed": f"{verb} changed", "missing": "is" if len(files) == 1 else "are"}[
                what
            ]
            verb = verb if what == "changed" else f"{verb} missing"
            parts.append(
                f"{len(files)} image file{'' if len(files) == 1 else 's'} {verb} ({names})"
            )
    return (
        f"Since version {number} was frozen, {' and '.join(parts)}. "
        "Put the files back, or download it without the image files."
    )


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60] or "project"


def _remove(path: Path) -> None:
    """Delete an archive and its folder, which holds nothing else."""
    path.unlink(missing_ok=True)
    try:
        path.parent.rmdir()
    except OSError:
        pass


async def make_download(connection: AsyncConnection, export: dict) -> dict:
    """Build the archive that a row of `exports` asks for, and send it to a bucket if it says so. What goes wrong is written into the row."""
    export_id: UUID = export["id"]
    await ExportRepository.update_status(connection, export_id, "processing")
    await connection.commit()
    path = None
    try:
        version = await DatasetVersionRepository.get(connection, export["dataset_version_id"])
        if not version or version["state"] != "frozen":
            raise RefusalError("This version was deleted")
        project = await ProjectRepository.get_by_id(connection, version["project_id"])
        # Whoever asked may have lost access to the bucket since
        bucket = await _bucket(connection, export)
        if (
            await DatasetVersionRepository.checksum(connection, version["id"])
            != version["checksum"]
        ):
            raise RefusalError(
                f"What is stored of version {version['number']} is not what was frozen. Restore the database from a backup"
            )
        images = await DatasetVersionRepository.content(connection, version["id"])
        # Building takes a while, and nothing here needs the database meanwhile
        await connection.commit()
        kind = export["output_format"].removesuffix("_json").removesuffix("_csv")
        if kind == "coco" and export["export_mode"] == "detection":
            kind = "coco_boxes"
        with_images = "-images" if export["include_images"] else ""
        name = f"{_slug(project['name'])}-v{version['number']}-{kind}{with_images}.zip"
        path = settings.EXPORT_ROOT / str(version["project_id"]) / str(export_id) / name

        def build() -> int:
            files, names = text_files(
                version, project["name"], images, export["export_mode"], export["output_format"]
            )
            return write_archive(
                path, version, files, images if export["include_images"] else None, names
            )

        size = await asyncio.to_thread(build)
        key = None
        if bucket:
            # Two projects can have the same name, and neither may replace a version of the other
            folder = f"{_slug(project['name'])}-{version['project_id']}"
            key = await _send(bucket, path, f"{folder}/v{version['number']}/{name}")
            _remove(path)
        await ExportRepository.update_status(
            connection,
            export_id,
            "completed",
            artifact_path=None if bucket else str(path.relative_to(settings.EXPORT_ROOT)),
            artifact_size_bytes=size,
            storage_key=key,
        )
        await connection.commit()
        return {"status": "completed", "size": size}
    except Exception as error:
        await connection.rollback()
        message = public_message(error, f"making download {export_id} of a dataset version")
        if path:
            _remove(path)
        await ExportRepository.update_status(connection, export_id, "failed", error_message=message)
        await connection.commit()
        return {"status": "failed"}


async def _bucket(connection: AsyncConnection, export: dict) -> dict | None:
    if not export["storage_connection_id"]:
        return None
    user = export["created_by"] and await UserAsyncRepository.get_by_id(
        connection, export["created_by"]
    )
    try:
        if not user or not user.is_active:
            raise PermissionError
        return await StorageConnectionService.require_usable(
            connection, export["storage_connection_id"], user
        )
    except Exception as error:
        raise RefusalError("The storage connection is not there any more") from error


async def _send(bucket: dict, path: Path, key: str) -> str:
    try:
        return await asyncio.to_thread(lambda: S3Service(bucket).put_file(path, key))
    except Exception as error:
        # boto3 errors quote endpoint, bucket and credential detail; keep them in the log
        logger.exception(f"Sending a version to storage connection {bucket['id']} failed")
        raise RefusalError(
            "The bucket did not take the file. Test the connection on the Storage page"
        ) from error
