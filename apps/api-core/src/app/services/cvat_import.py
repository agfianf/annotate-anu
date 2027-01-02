"""Bring the projects of a CVAT server over, one transaction for each.

Without `write` everything is read and mapped the same way, and nothing is stored.
"""

import asyncio
import json
from collections import Counter
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path, PurePosixPath
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from app.helpers.errors import RefusalError, public_message
from app.integrations.cvat import CvatSource
from app.integrations.cvat_api import CvatApiProject
from app.models.annotation import detections, image_tags, segmentations
from app.models.data_management import project_images, shared_images
from app.models.image import images
from app.models.job import jobs as jobs_table
from app.models.task import tasks as tasks_table
from app.repositories.cvat_import import CvatImportRepository
from app.repositories.job import JobRepository
from app.repositories.project import LabelRepository, ProjectMemberRepository
from app.repositories.project_image import ProjectImageRepository
from app.repositories.shared_image import SharedImageRepository
from app.repositories.task import TaskRepository
from app.schemas.auth import UserBase
from app.services import cvat_files, cvat_mapping
from app.services.history import record
from app.services.job_status import COMPLETED
from app.services.project import ProjectService

#: What an import writes a lot of rows to, for `table_statistics.analyze`
LARGE_TABLES = (
    tasks_table,
    jobs_table,
    images,
    shared_images,
    project_images,
    detections,
    segmentations,
    image_tags,
)

BOX_COLUMNS = ["image_id", "label_id", "x_min", "y_min", "x_max", "y_max", "attributes", "source"]
POLYGON_COLUMNS = [
    "image_id",
    "label_id",
    "polygon",
    "bbox_x_min",
    "bbox_y_min",
    "bbox_x_max",
    "bbox_y_max",
    "area",
    "attributes",
    "source",
]


class ImportRefusedError(RefusalError):
    """This project cannot come over as it is. Its text says why."""


@dataclass
class ProjectReport:
    cvat_id: int
    name: str
    state: str = "checked"
    message: str = ""
    project_id: int | None = None
    counts: Counter = field(default_factory=Counter)
    #: Shapes and tags left out, each with its number in CVAT and the reason
    not_imported: list[dict] = field(default_factory=list)
    missing_files: list[str] = field(default_factory=list)
    other_sizes: list[dict] = field(default_factory=list)
    unknown_people: set[str] = field(default_factory=set)

    def as_dict(self) -> dict:
        return asdict(self) | {
            "counts": dict(self.counts),
            "unknown_people": sorted(self.unknown_people),
        }


@dataclass
class _Picture:
    """One image in one job."""

    id: UUID
    #: Size of the picture that was labelled, and how it is turned since
    labelled: tuple[int, int]
    orientation: int
    #: Size of the picture that people see
    width: int
    height: int
    key: str
    job_id: int
    position: int


@dataclass
class _Label:
    id: UUID
    values: dict
    #: Attributes by their number in CVAT
    specs: dict[int, dict]


def find_here(known: list[dict], project: dict, address: str | None) -> dict | None:
    """The project here that came from this one, of `CvatImportRepository.imported_projects`.

    Every CVAT counts its projects from 1, so the number alone can mean one of another server. The time of its creation came over with it. The tasks without a project have none, and are told apart by the server where it is known.
    """
    for row in known:
        if row["cvat_id"] == project["id"] and (
            row["created_at"] == project["created_date"]
            if project["created_date"]
            else not address or row["address"] in (None, address)
        ):
            return row
    return None


class CvatImport:
    def __init__(
        self,
        engine: AsyncEngine,
        source: CvatSource | CvatApiProject,
        share_root: Path,
        *,
        folders: cvat_files.Folders | None = None,
        owner: UserBase | None = None,
        write: bool = False,
        allow_missing_files: bool = False,
    ):
        if write and owner is None:
            raise ValueError("Somebody has to own the imported projects")
        self._engine = engine
        self._source = source
        self._root = share_root
        self._folders = folders or cvat_files.Folders()
        self._owner = owner
        self._write = write
        self._allow_missing_files = allow_missing_files

    async def run(self, project: dict) -> ProjectReport:
        """Import one project of `CvatSource.projects`. One that fails leaves nothing behind."""
        report = ProjectReport(project["id"], project["name"])
        try:
            async with self._engine.connect() as connection:
                known = await CvatImportRepository.imported_projects(connection)
            if there := find_here(known, project, self._source.address):
                report.state, report.project_id = "already imported", there["id"]
                return report
            async with self._source.snapshot(), self._engine.connect() as connection:
                async with connection.begin():
                    await self._project(connection, project, report)
            if self._write:
                report.state = "imported"
        except HTTPException as refused:
            report.state, report.message, report.project_id = "failed", str(refused.detail), None
        except Exception as error:
            report.state, report.project_id = "failed", None
            report.message = public_message(error, f"importing CVAT project {project['id']}")
        return report

    async def _project(
        self, connection: AsyncConnection, project: dict, report: ProjectReport
    ) -> None:
        cvat_id = project["id"]
        tasks = await self._source.tasks(cvat_id)
        jobs = await self._source.jobs(cvat_id)
        totals = await self._source.totals(cvat_id)
        labels = self._labels(await self._source.labels(cvat_id))
        frames: dict[int, dict[int, dict]] = {}
        for image in await self._source.images(cvat_id):
            frames.setdefault(image["task_id"], {})[image["frame"]] = image
        people = await self._people(connection, tasks, jobs, report)
        files = await self._files(tasks, frames, report)

        new_id = None
        job_ids = {job["id"]: 0 for job in jobs}
        if self._write:
            new_id = report.project_id = await self._create_project(connection, project)
            for label in {label.id: label for label in labels.values()}.values():
                await LabelRepository.create(connection, new_id, {"id": label.id, **label.values})
            for person in set(people.values()) - {self._owner.id}:
                await ProjectMemberRepository.create(
                    connection, new_id, {"user_id": person, "role": "annotator"}
                )
            job_ids = await self._create_tasks(connection, new_id, tasks, jobs, people)

        pictures = self._pictures(tasks, jobs, frames, job_ids, files)
        if self._write:
            await self._create_images(connection, new_id, pictures, files)
        await self._shapes(connection, cvat_id, pictures, labels, report)
        await self._tags(connection, cvat_id, pictures, labels, report)

        counts = report.counts
        counts.update(
            tasks=len(tasks),
            jobs=len(jobs),
            turned_images=sum(picture.orientation != 1 for picture in pictures.values()),
            labels=len({label.id for label in labels.values()}),
            images=len(pictures),
        )
        for track in await self._source.tracks(cvat_id):
            self._leave_out(report, track, "track", "no place for tracks through a video")
        read = {
            "jobs": len(jobs),
            "shapes": counts["shapes_read"],
            "image_tags": counts["tags_read"],
        }
        if short := {
            name: (number, totals[name])
            for name, number in read.items()
            if name in totals and number != totals[name]
        }:
            raise ImportRefusedError(f"Read something else than CVAT holds (read, there): {short}")
        if self._write:
            await CvatImportRepository.refresh_counts(connection, new_id)
            stored = await CvatImportRepository.stored(connection, new_id)
            if wrong := {
                name: (number, counts[name])
                for name, number in stored.items()
                if number != counts[name]
            }:
                raise ImportRefusedError(
                    f"The database holds something else than was sent (stored, sent): {wrong}"
                )
            # One entry for all of it: the tasks, labels and people came with the project
            await record(
                connection,
                new_id,
                self._owner.id,
                "import",
                "completed",
                name=project["name"],
                detail={"count": counts["images"], "jobs": counts["jobs"]},
            )

    # ------------------------------------------------------------------ what is in the project

    @staticmethod
    def _labels(rows: list[dict]) -> dict[int, _Label]:
        """Labels by their number in CVAT. Tasks without a project can have several of one name, which become one."""
        found: dict[int, _Label] = {}
        by_name: dict[str, _Label] = {}
        for row in rows:
            attributes = json.loads(row["attributes"])
            values = cvat_mapping.label(row, attributes, len(by_name))
            schema = values["attributes_schema"] or []
            specs = {spec["id"]: here for spec, here in zip(attributes, schema)}
            if same := by_name.get(values["name"]):
                there = same.values["attributes_schema"] or []
                names = {attribute["name"] for attribute in there}
                same.values["attributes_schema"] = [
                    *there,
                    *(attribute for attribute in schema if attribute["name"] not in names),
                ] or None
                found[row["id"]] = _Label(same.id, same.values, specs)
            else:
                found[row["id"]] = by_name[values["name"]] = _Label(uuid4(), values, specs)
        return found

    async def _people(
        self,
        connection: AsyncConnection,
        tasks: list[dict],
        jobs: list[dict],
        report: ProjectReport,
    ) -> dict[int, UUID]:
        """The users here that have work assigned in CVAT."""
        assigned = {row["assignee_id"] for row in [*tasks, *jobs]} - {None}
        users = await self._source.users() if assigned else {}
        found = {}
        for number in assigned:
            person = users[number]
            here = await CvatImportRepository.find_user(
                connection, person["email"] or "", person["username"]
            )
            if here:
                found[number] = here
            else:
                report.unknown_people.add(person["username"])
        return found

    async def _files(
        self, tasks: list[dict], frames: dict[int, dict[int, dict]], report: ProjectReport
    ) -> dict[str, cvat_files.File]:
        """Every file people will see, by its key. Sets the keys on `frames`."""
        expected: dict[str, tuple[int, int]] = {}
        for task in tasks:
            for image in frames.get(task["id"], {}).values():
                storage = image.get("storage") or task["storage"]
                original = self._folders.original(image["path"], storage, task["data_id"])
                image["key"] = self._folders.shown(original)
                expected[original] = (image["width"], image["height"])

        files = await asyncio.to_thread(cvat_files.inspect, self._root, expected)
        copies = {key: copy for key in files if (copy := self._folders.shown(key)) != key}
        report.counts["files"] = len(expected)
        report.counts["files_to_convert"] = sum(self._folders.shown(key) != key for key in expected)
        report.missing_files = sorted(expected.keys() - files.keys())
        report.other_sizes = [
            {"file": key, "cvat": expected[key], "file_is": file.stored}
            for key, file in sorted(files.items())
            if expected[key] not in (file.stored, file.shown)
        ]
        if self._write and report.missing_files and not self._allow_missing_files:
            raise ImportRefusedError(
                f"{len(report.missing_files)} of {len(expected)} pictures are missing or not readable, for example {report.missing_files[0]}"
            )
        if self._write and copies:
            if unreadable := await asyncio.to_thread(cvat_files.convert, self._root, copies):
                raise ImportRefusedError(
                    f"{len(unreadable)} TIFF files could not be converted, for example {unreadable[0]}"
                )
            files |= await asyncio.to_thread(cvat_files.inspect, self._root, copies.values())
        return files

    @staticmethod
    def _pictures(
        tasks: list[dict],
        jobs: list[dict],
        frames: dict[int, dict[int, dict]],
        job_ids: dict[int, int],
        files: dict[str, cvat_files.File],
    ) -> dict[tuple[int, int], _Picture]:
        """Every image by its job and frame in CVAT."""
        return {
            (job["id"], frame): _Picture(
                uuid4(),
                (image["width"], image["height"]),
                file.turned_since(image["width"], image["height"]) if file else 1,
                *(file.shown if file else (image["width"], image["height"])),
                image["key"],
                job_ids[job["id"]],
                position,
            )
            for job in jobs
            for position, frame in enumerate(
                frame
                for frame in range(job["start_frame"], job["stop_frame"] + 1)
                if frame in frames.get(job["task_id"], {})
            )
            for image in [frames[job["task_id"]][frame]]
            for file in [files.get(image["key"])]
        }

    # ------------------------------------------------------------------ writing

    async def _create_project(self, connection: AsyncConnection, project: dict) -> int:
        lines = [f"Imported from CVAT project {project['id']} on {datetime.now():%Y-%m-%d}."]
        if project["bug_tracker"]:
            lines.append(f"Bug tracker: {project['bug_tracker']}")
        dates = {
            name: project[there]
            for name, there in (("created_at", "created_date"), ("updated_at", "updated_date"))
            if project[there]
        }
        slug = first = cvat_mapping.slug(project["id"], project["name"])
        taken = {row["slug"] for row in await CvatImportRepository.imported_projects(connection)}
        number = 1
        while slug in taken:
            # A project of another server with the same number and name
            number += 1
            slug = f"{first}-{number}"
        created = await ProjectService.create(
            connection,
            {
                "name": project["name"][: cvat_mapping.NAME_LENGTH],
                "slug": slug,
                "description": "\n".join(lines),
                "annotation_types": ["classification", "detection", "segmentation"],
                **dates,
            },
            self._owner,
        )
        return created["id"]

    async def _create_tasks(
        self,
        connection: AsyncConnection,
        project_id: int,
        tasks: list[dict],
        jobs: list[dict],
        people: dict[int, UUID],
    ) -> dict[int, int]:
        """Create the tasks with their jobs, and return the jobs' numbers here by those in CVAT."""
        by_task: dict[int, list[dict]] = {}
        for job in jobs:
            by_task.setdefault(job["task_id"], []).append(job)
        rows, numbers = [], []
        for task in tasks:
            own = by_task.get(task["id"], [])
            workers = [people.get(job["assignee_id"] or task["assignee_id"]) for job in own]
            statuses = [
                cvat_mapping.job_status(job["status"], bool(worker), job["has_labels"])
                for job, worker in zip(own, workers)
            ]
            created = await TaskRepository.create(
                connection,
                project_id,
                {
                    "name": task["name"][: cvat_mapping.NAME_LENGTH],
                    "description": f"CVAT task {task['id']}",
                    "assignee_id": people.get(task["assignee_id"]),
                    "status": cvat_mapping.task_status(statuses),
                    "split": cvat_mapping.SPLITS.get((task["subset"] or "").lower()),
                    "created_at": task["created_date"],
                    "updated_at": task["updated_date"],
                },
            )
            for position, (job, worker, status) in enumerate(zip(own, workers, statuses)):
                numbers.append(job["id"])
                rows.append(
                    {
                        "task_id": created["id"],
                        "sequence_number": position,
                        "assignee_id": worker,
                        "status": status,
                        "completed_at": task["updated_date"] if status == COMPLETED else None,
                        "created_at": task["created_date"],
                        "updated_at": task["updated_date"],
                    }
                )
        created_jobs = await JobRepository.create_bulk(connection, rows) if rows else []
        return {number: job["id"] for number, job in zip(numbers, created_jobs)}

    async def _create_images(
        self,
        connection: AsyncConnection,
        project_id: int,
        pictures: dict[tuple[int, int], _Picture],
        files: dict[str, cvat_files.File],
    ) -> None:
        """Register the files, put them in the project's pool and in its jobs."""
        if not pictures:
            return
        by_key = {picture.key: picture for picture in pictures.values()}

        def described(key: str, width: int, height: int) -> dict:
            return {
                "filename": PurePosixPath(key).name,
                "width": width,
                "height": height,
                "file_size_bytes": files[key].bytes if key in files else None,
                "mime_type": f"image/{PurePosixPath(key).suffix[1:].lower()}",
            }

        await SharedImageRepository.insert_new(
            connection,
            [
                {
                    "file_path": key,
                    **described(key, picture.width, picture.height),
                    "metadata": (
                        {"channels": files[key].channels}
                        if key in files and files[key].channels
                        else {}
                    ),
                    "registered_by": self._owner.id,
                }
                for key, picture in by_key.items()
            ],
        )
        shared = await SharedImageRepository.get_by_file_paths(connection, list(by_key))
        await ProjectImageRepository.bulk_add_to_pool(
            connection, project_id, [image["id"] for image in shared.values()], self._owner.id
        )
        columns = ["id", "job_id", "sequence_number", "s3_key", "s3_bucket", "shared_image_id"]
        details = ["filename", "width", "height", "file_size_bytes", "mime_type"]
        await CvatImportRepository.copy(
            connection,
            "images",
            [*columns, *details],
            [
                (
                    picture.id,
                    picture.job_id,
                    picture.position,
                    picture.key,
                    "file-share",
                    shared[picture.key]["id"],
                    *(
                        described(picture.key, picture.width, picture.height)[name]
                        for name in details
                    ),
                )
                for picture in pictures.values()
            ],
        )

    async def _shapes(
        self,
        connection: AsyncConnection,
        cvat_id: int,
        pictures: dict[tuple[int, int], _Picture],
        labels: dict[int, _Label],
        report: ProjectReport,
    ) -> None:
        async for batch in self._source.shapes(cvat_id):
            boxes, polygons = [], []
            for shape in batch:
                report.counts["shapes_read"] += 1
                try:
                    kind, row, attributes, defaults, moved = self._shape(shape, pictures, labels)
                except cvat_mapping.NotImportedError as reason:
                    self._leave_out(report, shape, shape["type"], str(reason))
                    continue
                (boxes if kind == "boxes" else polygons).append(row)
                report.counts[kind] += 1
                report.counts["attribute_values"] += attributes
                report.counts["default_values"] += defaults
                report.counts["moved_to_the_edge"] += moved
            if self._write:
                await CvatImportRepository.copy(connection, "detections", BOX_COLUMNS, boxes)
                await CvatImportRepository.copy(
                    connection, "segmentations", POLYGON_COLUMNS, polygons
                )

    @staticmethod
    def _shape(
        shape: dict, pictures: dict[tuple[int, int], _Picture], labels: dict[int, _Label]
    ) -> tuple[str, tuple, int, int, bool]:
        """Kind, row, number of attributes and of defaults among them, and whether points were moved to the edge of the image."""
        if shape["type"] not in ("rectangle", "polygon"):
            raise cvat_mapping.NotImportedError(f"no place for a {shape['type']}")
        picture = pictures.get((shape["job_id"], shape["frame"]))
        label = labels.get(shape["label_id"])
        if picture is None or label is None:
            raise cvat_mapping.NotImportedError("its image or label is not in the project")
        corners, moved = cvat_mapping.points(shape, *picture.labelled, picture.orientation)
        attributes, defaults = cvat_mapping.attributes(shape, label.specs)
        rest = (json.dumps(attributes), "import" if shape["source"] == "auto" else "manual")
        if shape["type"] == "rectangle":
            row = (picture.id, label.id, *cvat_mapping.box(corners), *rest)
            return "boxes", row, len(attributes), defaults, moved
        around, area = cvat_mapping.outline(corners)
        row = (picture.id, label.id, json.dumps(corners), *around, area, *rest)
        return "polygons", row, len(attributes), defaults, moved

    async def _tags(
        self,
        connection: AsyncConnection,
        cvat_id: int,
        pictures: dict[tuple[int, int], _Picture],
        labels: dict[int, _Label],
        report: ProjectReport,
    ) -> None:
        rows = {}
        for tag in await self._source.image_tags(cvat_id):
            report.counts["tags_read"] += 1
            picture = pictures.get((tag["job_id"], tag["frame"]))
            label = labels.get(tag["label_id"])
            if picture is None or label is None:
                self._leave_out(report, tag, "tag", "its image or label is not in the project")
            elif (picture.id, label.id) in rows:
                self._leave_out(report, tag, "tag", "the image has this tag already")
            else:
                source = "import" if tag["source"] == "auto" else "manual"
                rows[picture.id, label.id] = (picture.id, label.id, source)
                if tag["attribute_count"]:
                    self._leave_out(
                        report, tag, "tag attributes", "image tags have no attributes here"
                    )
        report.counts["image_tags"] = len(rows)
        if self._write:
            await CvatImportRepository.copy(
                connection, "image_tags", ["image_id", "label_id", "source"], list(rows.values())
            )

    @staticmethod
    def _leave_out(report: ProjectReport, row: dict, kind: str, reason: str) -> None:
        report.not_imported.append(
            {
                "kind": kind,
                "cvat_id": row["id"],
                "cvat_job": row["job_id"],
                "frame": row["frame"],
                "reason": reason,
            }
        )
