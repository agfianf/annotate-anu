"""Frozen versions of a project's dataset: choosing what goes in, comparing, and handing out."""

import asyncio
import csv
import io
from collections import Counter, OrderedDict
from pathlib import Path
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.dataset_version import dataset_versions
from app.repositories.dataset_version import DatasetVersionRepository
from app.repositories.export import ExportRepository
from app.repositories.history import HistoryRepository
from app.schemas.auth import UserBase
from app.schemas.dataset_version import (
    ChangeRequest,
    DatasetVersion,
    DownloadRequest,
    VersionCreate,
    VersionRules,
)
from app.services.annotation import AnnotationService
from app.services.export import ExportService
from app.services.history import Action, record
from app.services.image_file import resolve_image_path
from app.services.label_changes import count_kinds, label_changes
from app.services.project_image import thumbnail_url
from app.services.storage_connection import StorageConnectionService
from app.services.task_queue import commit_and_queue

FILES_NAMED = 50
#: Drawn on a small picture
SHAPES_SHOWN = 40
POINTS_SHOWN = 32
#: Images whose labels are looked at together
BATCH = 500
#: How long a download may take before asking again starts another one
STALE_SECONDS = 7200

NO_WORKER = "The background worker could not be reached. Try again later"


def _rules(payload: VersionRules) -> dict:
    """A choice as the repository takes it."""
    return {"which": payload.which, "scope": payload.scope, "duplicates": payload.duplicates}


def missing_files(paths: list[str]) -> list[str]:
    """Those that are not there. Blocking."""

    def is_there(path: str) -> bool:
        try:
            return resolve_image_path(path).is_file()
        except OSError:
            return False

    return [path for path in paths if not is_there(path)]


def named(files: list[str]) -> dict:
    return {"count": len(files), "files": files[:FILES_NAMED]}


def _area(shape: dict) -> float:
    box = shape.get("box")
    return 0 if not box or None in box else (box[2] - box[0]) * (box[3] - box[1])


def _thin(points: list) -> list[list[float]]:
    step = max(1, -(-len(points) // POINTS_SHOWN))
    return [[round(point[0], 4), round(point[1], 4)] for point in points[::step]]


def drawn(shapes: list[dict], labels: dict[str, dict]) -> dict:
    """The largest shapes of an image, for a small picture of it."""
    kinds = Counter(shape["kind"] for shape in shapes)
    shown: dict[str, list] = {"bboxes": [], "polygons": []}
    with_place = [shape for shape in shapes if shape["kind"] != "tag"]
    for shape in sorted(with_place, key=_area, reverse=True)[:SHAPES_SHOWN]:
        label = labels.get(shape["label"], {})
        look = {"label_name": label.get("name")}
        if label.get("color"):
            look["label_color"] = label["color"]
        if shape["kind"] == "outline":
            shown["polygons"].append({**look, "points": _thin(shape["polygon"])})
        else:
            corners = zip(("x_min", "y_min", "x_max", "y_max"), shape["box"])
            shown["bboxes"].append({**look, **{name: round(at, 4) for name, at in corners}})
    return {
        "detection_count": kinds["box"],
        "segmentation_count": kinds["outline"],
        **shown,
    }


def _picture(row: dict, labels: dict[str, dict], **values) -> dict:
    return {
        "id": row["image_id"],
        "filename": Path(row["file_path"]).name,
        "width": row["width"],
        "height": row["height"],
        "thumbnail_url": thumbnail_url(row["file_path"]),
        "annotation_summary": drawn(row["shapes"], labels),
        **values,
    }


def _by_id(labels: list[dict]) -> dict[str, dict]:
    return {str(label["id"]): label for label in labels}


def _as_version(row: dict) -> DatasetVersion:
    changes = row["changes"]
    return DatasetVersion(
        **{
            key: row[key]
            for key in (
                "id",
                "number",
                "state",
                "error",
                "note",
                "labels",
                "label_count",
                "size_bytes",
                "checksum",
                "files_done",
                "files_total",
                "is_checking",
                "files_checked_at",
                "download_count",
                "last_downloaded_at",
                "created_at",
                "frozen_at",
            )
        },
        which=row["rules"]["which"],
        duplicates=row["rules"]["duplicates"],
        label_filter=len(row["rules"]["label_ids"]) if row["rules"].get("label_ids") else None,
        images=row["image_count"],
        kinds=row["kind_counts"],
        splits=row["split_counts"],
        changes=changes,
        missing=row["left_out"],
        file_problems=row["file_problems"],
        created_by=row["created_by_name"],
    )


def _shape(shape: dict | None) -> dict | None:
    return shape and {key: shape.get(key) for key in ("label", "kind", "box", "polygon")}


def _image_kinds(row: dict, before: dict, after: dict) -> dict[str, int]:
    """What changed on an image that is in both versions."""
    kinds = count_kinds(label_changes(before["shapes"], after["shapes"]))
    if row["other_split"]:
        kinds["split"] = 1
    if row["other_file"]:
        kinds["file"] = 1
    return kinds


NO_VERSION = {"id": UUID(int=0), "number": None, "labels": []}

#: What changed on each changed image between two versions. Versions do not change, so this holds for as long as there is room.
_analysed: OrderedDict[tuple[UUID, UUID], list[dict]] = OrderedDict()
_KEPT = 8


class DatasetVersionService:
    # ------------------------------------------------------------ before it is made

    @staticmethod
    async def _check(connection: AsyncConnection, project_id: int, payload: VersionRules) -> None:
        if payload.label_ids:
            await AnnotationService.validate_labels(
                connection, project_id, [{"label_id": label} for label in payload.label_ids]
            )

    @staticmethod
    async def _pick(
        connection: AsyncConnection, project_id: int, rules: dict
    ) -> tuple[int, list[str]]:
        """Look up the images of a choice as the worker will freeze them, so without those whose file is missing."""
        count = await DatasetVersionRepository.pick(connection, project_id, rules)
        paths = await DatasetVersionRepository.picked_paths(connection)
        missing = await asyncio.to_thread(missing_files, paths)
        await DatasetVersionRepository.drop_picked(connection, missing)
        return count - len(missing), missing

    @staticmethod
    async def preview(connection: AsyncConnection, project_id: int, payload: VersionRules) -> dict:
        """What a version would hold if it was made now, and what it would leave out."""
        await DatasetVersionService._check(connection, project_id, payload)
        repository = DatasetVersionRepository
        rules = _rules(payload)
        duplicates = await repository.copies(connection, project_id, rules)
        count, missing = await DatasetVersionService._pick(connection, project_id, rules)
        counts = await repository.picked_labels(connection, payload.label_ids)
        labels = await repository.project_labels(connection, project_id)
        chosen = set(payload.label_ids or [label["id"] for label in labels])
        newest = await repository.newest(connection, project_id)
        return {
            "images": count,
            "missing": named(missing),
            "number": await repository.next_number(connection, project_id),
            "is_freezing": await repository.is_freezing(connection, project_id),
            "choices": await repository.count_choices(connection, project_id),
            "labels": [
                {**label, "count": counts.get(label["id"], 0)}
                for label in labels
                if label["id"] in chosen
            ],
            "splits": await repository.picked_splits(connection),
            "duplicates": duplicates,
            "unapproved": {},
            "unfinished": {},
            **await repository.left_out(connection, project_id, payload.which),
            "previous_number": newest and newest["number"],
            "previous_labels": newest["labels"] if newest else [],
        }

    @staticmethod
    async def preview_changes(
        connection: AsyncConnection, project_id: int, payload: ChangeRequest
    ) -> dict:
        """How a choice differs from the newest version, with pictures."""
        await DatasetVersionService._check(connection, project_id, payload)
        repository = DatasetVersionRepository
        # Next to the first version there is none with images, so all of them are new
        newest = await repository.newest(connection, project_id) or NO_VERSION
        await DatasetVersionService._pick(connection, project_id, _rules(payload))
        difference = await repository.compare_picked(connection, newest["id"], payload.label_ids)
        if payload.group:
            rows = await repository.group_page(
                connection, difference, [payload.group], payload.limit, payload.offset
            )
        else:
            half = -(-payload.limit // 2)
            new = await repository.group_page(connection, difference, ["new"], payload.limit)
            changed = await repository.group_page(
                connection, difference, ["changed"], payload.limit
            )
            # Half and half, and more of the one when there are few of the other
            new_shown = min(len(new), max(half, payload.limit - len(changed)))
            rows = new[:new_shown] + changed[: payload.limit - new_shown]
        ids = [row["image_id"] for row in rows]
        after = await repository.picked_shapes(connection, payload.label_ids, ids)
        before = await repository.images_of(connection, newest["id"], ids)
        now = _by_id(await repository.project_labels(connection, project_id))
        labels = {**_by_id(newest["labels"]), **now}
        pictures = []
        for row in rows:
            old, new = before.get(row["image_id"]), after.get(row["image_id"])
            kinds = _image_kinds(row, old, new) if row["group"] == "changed" else {}
            pictures.append(_picture(new or old, labels, group=row["group"], kinds=kinds))
        return {
            "number": newest["number"],
            "counts": await repository.group_counts(connection, difference),
            "pictures": pictures,
        }

    # ------------------------------------------------------------ versions

    @staticmethod
    async def _get(
        connection: AsyncConnection, project_id: int, version_id: UUID, *, is_frozen: bool = False
    ) -> dict:
        row = await DatasetVersionRepository.get(connection, version_id, project_id)
        if not row:
            raise HTTPException(404, "Version not found")
        if is_frozen and row["state"] != "frozen":
            raise HTTPException(409, f"Version {row['number']} is not frozen yet")
        return row

    @staticmethod
    async def create(
        connection: AsyncConnection, project_id: int, payload: VersionCreate, user_id: UUID
    ) -> DatasetVersion:
        await DatasetVersionService._check(connection, project_id, payload)
        repository = DatasetVersionRepository
        await repository.lock_project(connection, project_id)
        if await repository.is_freezing(connection, project_id):
            raise HTTPException(409, "Another version is being made. Wait until it is done")
        newest = await repository.newest(connection, project_id)
        number = await repository.next_number(connection, project_id)
        version_id = await repository.create(
            connection,
            project_id=project_id,
            number=number,
            note=payload.note,
            rules=payload.model_dump(mode="json", exclude={"note"}, exclude_unset=True)
            | {"which": payload.which, "duplicates": payload.duplicates},
            parent_id=newest and newest["id"],
            created_by=user_id,
        )
        # Before it is queued, which ends the transaction
        version = {"id": version_id, "project_id": project_id, "number": number}
        await DatasetVersionService._record(connection, version, user_id, "created")
        return await DatasetVersionService._queue(connection, project_id, version_id)

    @staticmethod
    async def _record(
        connection: AsyncConnection, version: dict, user_id: UUID, action: Action
    ) -> None:
        await record(
            connection,
            version["project_id"],
            user_id,
            "version",
            action,
            entity_id=version["id"],
            name=f"Version {version['number']}",
        )

    @staticmethod
    async def _held(connection: AsyncConnection, project_id: int, version_id: UUID) -> dict:
        """A version that nobody else can change or delete until this transaction ends."""
        await HistoryRepository.before(connection, dataset_versions, version_id)
        return await DatasetVersionService._get(connection, project_id, version_id)

    @staticmethod
    async def _queue(
        connection: AsyncConnection, project_id: int, version_id: UUID
    ) -> DatasetVersion:
        from app.tasks.dataset_version import work_on_version

        if not await commit_and_queue(connection, work_on_version, version_id=str(version_id)):
            row = await DatasetVersionService._get(connection, project_id, version_id)
            if row["state"] == "freezing":
                changed = {"state": "failed", "error": NO_WORKER}
            else:
                # What the check before found is gone, so its date must not vouch for the files
                changed = {"is_checking": False, "files_checked_at": None}
            await DatasetVersionRepository.update(connection, version_id, **changed)
            await connection.commit()
            if row["state"] != "freezing":
                raise HTTPException(503, NO_WORKER)
        return await DatasetVersionService.get(connection, project_id, version_id)

    @staticmethod
    async def get(connection: AsyncConnection, project_id: int, version_id: UUID) -> DatasetVersion:
        return _as_version(await DatasetVersionService._get(connection, project_id, version_id))

    @staticmethod
    async def list_versions(
        connection: AsyncConnection,
        project_id: int,
        search: str | None,
        person_id: UUID | None,
        limit: int,
        offset: int,
    ) -> dict:
        rows, total = await DatasetVersionRepository.list_for_project(
            connection, project_id, search=search, person_id=person_id, limit=limit, offset=offset
        )
        newest = await DatasetVersionRepository.newest(connection, project_id)
        return {
            "versions": [_as_version(row) for row in rows],
            "total": total,
            "newest": newest and newest["number"],
            "people": await DatasetVersionRepository.makers(connection, project_id),
        }

    @staticmethod
    async def pictures(
        connection: AsyncConnection, project_id: int, version_ids: list[UUID], limit: int
    ) -> dict[UUID, list[dict]]:
        found: dict[UUID, list[dict]] = {version_id: [] for version_id in version_ids}
        for row in await DatasetVersionRepository.covers(connection, project_id, version_ids):
            if len(found[row["version_id"]]) < limit:
                found[row["version_id"]].append(_picture(row, _by_id(row["labels"])))
        return found

    @staticmethod
    async def details(
        connection: AsyncConnection, project_id: int, version_id: UUID, user: UserBase
    ) -> dict:
        """The buckets it was sent to. Whoever may not see a connection does not learn its bucket."""
        await DatasetVersionService._get(connection, project_id, version_id)
        sent = {}
        for row in await DatasetVersionRepository.downloads(connection, version_id):
            if row["storage_connection_id"] and row["status"] == "completed":
                sent.setdefault((row["storage_connection_id"], row["storage_key"]), row)
        seen = (
            {
                row["id"]: row
                for row in await StorageConnectionService.list_for_user(connection, user)
            }
            if sent
            else {}
        )
        return {
            "buckets": [
                {
                    "connection_id": connection_id,
                    "bucket": seen[connection_id]["bucket"] if connection_id in seen else None,
                    "key": key,
                    "sent_at": row["completed_at"],
                }
                for (connection_id, key), row in sent.items()
            ]
        }

    @staticmethod
    async def edit(
        connection: AsyncConnection, project_id: int, version_id: UUID, note: str, user_id: UUID
    ) -> DatasetVersion:
        """The note is about the version and not part of it, so it can be corrected."""
        row = await DatasetVersionService._held(connection, project_id, version_id)
        if row["note"] != note:
            await DatasetVersionRepository.update(connection, version_id, note=note)
            await DatasetVersionService._record(connection, row, user_id, "changed")
        return await DatasetVersionService.get(connection, project_id, version_id)

    @staticmethod
    async def remove(
        connection: AsyncConnection, project_id: int, version_id: UUID, user_id: UUID
    ) -> int:
        """Delete a version with its downloads, or stop one that is being made. Returns its number."""
        row = await DatasetVersionService._held(connection, project_id, version_id)
        await DatasetVersionService._record(connection, row, user_id, "deleted")
        if row["state"] != "frozen" and await DatasetVersionRepository.remove_unfrozen(
            connection, version_id
        ):
            return row["number"]
        for download in await DatasetVersionRepository.downloads(connection, version_id):
            await ExportService().delete_export(connection, project_id, download["id"])
        await DatasetVersionRepository.empty(connection, version_id)
        return row["number"]

    @staticmethod
    async def check_files(
        connection: AsyncConnection, project_id: int, version_id: UUID
    ) -> DatasetVersion:
        """Compare its files with their checksums again, in the background."""
        row = await DatasetVersionService._get(connection, project_id, version_id, is_frozen=True)
        if row["is_checking"]:
            return _as_version(row)
        await DatasetVersionRepository.update(
            connection,
            version_id,
            is_checking=True,
            files_done=0,
            files_total=row["image_count"],
            file_problems={},
        )
        return await DatasetVersionService._queue(connection, project_id, version_id)

    # ------------------------------------------------------------ comparing

    @staticmethod
    async def _analyse(connection: AsyncConnection, before_id: UUID, after_id: UUID) -> list[dict]:
        """What changed on every image that is in both versions and differs, by path."""
        key = (before_id, after_id)
        if key in _analysed:
            _analysed.move_to_end(key)
            return _analysed[key]
        repository = DatasetVersionRepository
        difference = repository.difference(before_id, after_id)
        rows = await repository.group_page(connection, difference, ["changed"])
        found = []
        for start in range(0, len(rows), BATCH):
            batch = rows[start : start + BATCH]
            ids = [row["image_id"] for row in batch]
            before = await repository.images_of(connection, before_id, ids)
            after = await repository.images_of(connection, after_id, ids)
            found += await asyncio.to_thread(
                lambda: [
                    {
                        "image_id": row["image_id"],
                        "file_path": row["file_path"],
                        "kinds": _image_kinds(row, before[row["image_id"]], after[row["image_id"]]),
                    }
                    for row in batch
                ]
            )
        _analysed[key] = found
        while len(_analysed) > _KEPT:
            _analysed.popitem(last=False)
        return found

    @staticmethod
    async def _both(
        connection: AsyncConnection, project_id: int, before_id: UUID, after_id: UUID
    ) -> tuple[dict, dict]:
        if before_id == after_id:
            raise HTTPException(400, "Choose two different versions")
        return (
            await DatasetVersionService._get(connection, project_id, before_id, is_frozen=True),
            await DatasetVersionService._get(connection, project_id, after_id, is_frozen=True),
        )

    @staticmethod
    async def compare(
        connection: AsyncConnection, project_id: int, before_id: UUID, after_id: UUID
    ) -> dict:
        before, after = await DatasetVersionService._both(
            connection, project_id, before_id, after_id
        )
        difference = DatasetVersionRepository.difference(before_id, after_id)
        old, new = _by_id(before["labels"]), _by_id(after["labels"])
        names = {**old, **new}
        labels = [
            {
                **{key: names[label][key] for key in ("id", "name", "color")},
                "before": old.get(label, {}).get("count", 0),
                "after": new.get(label, {}).get("count", 0),
            }
            for label in sorted(names, key=lambda label: names[label]["name"])
        ]
        kinds: Counter[str] = Counter()
        for image in await DatasetVersionService._analyse(connection, before_id, after_id):
            kinds.update(image["kinds"])
        return {
            "before": before,
            "after": after,
            "counts": await DatasetVersionRepository.group_counts(connection, difference),
            "labels": [label for label in labels if label["before"] or label["after"]],
            "kinds": kinds,
        }

    @staticmethod
    async def compared_images(
        connection: AsyncConnection,
        project_id: int,
        before_id: UUID,
        after_id: UUID,
        group: str,
        kind: str | None,
        limit: int,
        offset: int,
    ) -> dict:
        before, after = await DatasetVersionService._both(
            connection, project_id, before_id, after_id
        )
        repository = DatasetVersionRepository
        if group == "changed":
            rows = await DatasetVersionService._analyse(connection, before_id, after_id)
            if kind:
                rows = [row for row in rows if row["kinds"].get(kind)]
            total, rows = len(rows), rows[offset : offset + limit]
        else:
            difference = repository.difference(before_id, after_id)
            total = (await repository.group_counts(connection, difference))[group]
            rows = await repository.group_page(connection, difference, [group], limit, offset)
        side = before if group == "gone" else after
        found = await repository.images_of(
            connection, side["id"], [row["image_id"] for row in rows]
        )
        labels = _by_id(side["labels"])
        return {
            "images": [
                _picture(
                    found[row["image_id"]],
                    labels,
                    changes=sum(row["kinds"].values())
                    if group == "changed"
                    else found[row["image_id"]]["label_count"],
                )
                for row in rows
            ],
            "total": total,
        }

    @staticmethod
    async def compare_image(
        connection: AsyncConnection,
        project_id: int,
        before_id: UUID,
        after_id: UUID,
        image_id: UUID,
    ) -> dict:
        await DatasetVersionService._both(connection, project_id, before_id, after_id)
        old = (await DatasetVersionRepository.images_of(connection, before_id, [image_id])).get(
            image_id
        )
        new = (await DatasetVersionRepository.images_of(connection, after_id, [image_id])).get(
            image_id
        )
        if not old and not new:
            raise HTTPException(404, "Image not found")
        # An image of one version only has nothing to compare: all its labels are simply there
        changes = label_changes(old["shapes"], new["shapes"]) if old and new else []

        def side(row: dict | None, name: str) -> dict | None:
            if not row:
                return None
            touched = {change[name]["id"] for change in changes if change[name]}
            return {
                "split": row["split"],
                "task_name": row["task_name"],
                "shapes": [_shape(shape) for shape in row["shapes"] if shape["id"] not in touched],
            }

        shown = [
            {
                "kind": change["kind"],
                "before": _shape(change["before"]),
                "after": _shape(change["after"]),
            }
            for change in changes
        ]
        if old and new:
            if old["split"] != new["split"]:
                shown.append({"kind": "split", "before": None, "after": None})
            if old["sha256"] != new["sha256"]:
                shown.append({"kind": "file", "before": None, "after": None})
        row = new or old
        return {
            "id": image_id,
            "filename": Path(row["file_path"]).name,
            "file_path": row["file_path"],
            "width": row["width"],
            "height": row["height"],
            "thumbnail_url": thumbnail_url(row["file_path"]),
            "before": side(old, "before"),
            "after": side(new, "after"),
            "changes": shown,
        }

    @staticmethod
    async def compared_list(
        connection: AsyncConnection, project_id: int, before_id: UUID, after_id: UUID
    ) -> tuple[str, str]:
        """Every image that differs, as a CSV file: its name and its text."""
        before, after = await DatasetVersionService._both(
            connection, project_id, before_id, after_id
        )
        difference = DatasetVersionRepository.difference(before_id, after_id)
        rows = await DatasetVersionRepository.group_page(
            connection, difference, ["new", "changed", "gone"]
        )
        kinds = {
            row["image_id"]: row["kinds"]
            for row in await DatasetVersionService._analyse(connection, before_id, after_id)
        }
        columns = ("relabelled", "added", "removed", "moved", "details", "split", "file")
        out = io.StringIO()
        writer = csv.writer(out)
        writer.writerow(["file_path", "difference", *columns])
        for row in rows:
            of_image = kinds.get(row["image_id"], {})
            writer.writerow(
                [row["file_path"], row["group"], *(of_image.get(column, 0) for column in columns)]
            )
        return f"version-{before['number']}-to-{after['number']}.csv", out.getvalue()

    # ------------------------------------------------------------ downloads

    @staticmethod
    def _as_download(row: dict) -> dict:
        return {
            "id": row["id"],
            "status": row["status"],
            "error": row["error_message"],
            "size_bytes": row["artifact_size_bytes"],
            "key": row["storage_key"],
        }

    @staticmethod
    async def request_download(
        connection: AsyncConnection,
        project_id: int,
        version_id: UUID,
        payload: DownloadRequest,
        user: UserBase,
    ) -> dict:
        """The files of a version in a format. The same request again gives the archive that is there already."""
        from app.tasks.export import generate_export_task

        await DatasetVersionService._get(connection, project_id, version_id, is_frozen=True)
        if payload.connection_id:
            await StorageConnectionService.require_usable(connection, payload.connection_id, user)
        mode = {"outlines": "segmentation", "boxes": "detection", "tags": "classification"}
        formats = {
            "yolo": "yolo_seg" if payload.content == "outlines" else "yolo_detect",
            "coco": "coco_json",
            "csv": "manifest_csv",
        }
        wanted = {
            "export_mode": mode[payload.content],
            "output_format": formats[payload.format],
            "include_images": payload.with_images,
            "storage_connection_id": payload.connection_id,
        }
        if not payload.connection_id:
            for row in await DatasetVersionRepository.downloads(connection, version_id):
                if any(row[key] != value for key, value in wanted.items()):
                    continue
                if ExportService.is_ready(row) or ExportService.is_under_way(row, STALE_SECONDS):
                    return DatasetVersionService._as_download(row)
        row = await DatasetVersionRepository.add_download(
            connection,
            project_id=project_id,
            dataset_version_id=version_id,
            filter_snapshot={},
            created_by=user.id,
            status="pending",
            **wanted,
        )
        if not await commit_and_queue(connection, generate_export_task, export_id=str(row["id"])):
            row = await ExportRepository.update_status(
                connection, row["id"], "failed", error_message=NO_WORKER
            )
        return DatasetVersionService._as_download(row)

    @staticmethod
    async def count_download(connection: AsyncConnection, export_id: UUID) -> None:
        """Somebody fetched an archive. Counted if it is one of a version."""
        row = await ExportRepository.get_by_id(connection, export_id)
        if row and row["dataset_version_id"]:
            await DatasetVersionRepository.count_download(connection, row["dataset_version_id"])

    @staticmethod
    async def get_download(
        connection: AsyncConnection, project_id: int, version_id: UUID, download_id: UUID
    ) -> dict:
        row = await ExportService().get_export(connection, project_id, download_id)
        if row["dataset_version_id"] != version_id:
            raise HTTPException(404, "Download not found")
        return DatasetVersionService._as_download(row)
