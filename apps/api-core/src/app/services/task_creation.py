"""Create a task from images: split them into jobs and write everything in sets."""

import asyncio
import hashlib
import random
from itertools import islice
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncConnection

from app.repositories.history import HistoryRepository
from app.repositories.image import ImageRepository
from app.repositories.job import JobRepository
from app.repositories.project_image import ProjectImageRepository
from app.repositories.shared_image import SharedImageRepository
from app.repositories.task import TaskRepository
from app.schemas.data_management import TaskCreateWithFilePaths
from app.schemas.task import TaskCreateWithMockImages
from app.services.filesystem import FileSystemService
from app.services.history import record
from app.services.thumbnail import ThumbnailService

#: Image headers read at the same time
READERS = 16

_filesystem = FileSystemService()
_thumbnails = ThumbnailService()


def job_sizes(total_images: int, chunk_size: int) -> list[int]:
    """Images in each job: full jobs, then one with the rest."""
    full, rest = divmod(total_images, chunk_size)
    return [chunk_size] * full + ([rest] if rest else [])


class TaskCreationService:
    @staticmethod
    async def with_images(
        connection: AsyncConnection, project: dict, payload: TaskCreateWithMockImages
    ) -> tuple[dict, list[dict]]:
        """Create a task from image descriptions alone; the files themselves are not stored."""
        described = list(payload.images)
        if payload.distribution_order == "random":
            random.shuffle(described)

        def row(task_id: int, job_id: int, image) -> dict:
            location = f"{task_id}/{job_id}/{image.filename}"
            checksum = (
                image.checksum_sha256
                or hashlib.sha256(f"{project['slug']}/{location}".encode()).hexdigest()
            )
            return {
                "filename": image.filename,
                "s3_key": f"{project['slug']}/tasks/{task_id}/jobs/{job_id}/{image.filename}",
                "s3_bucket": "annotate-anu",
                "width": image.width,
                "height": image.height,
                "file_size_bytes": image.file_size_bytes,
                "mime_type": f"image/{image.filename.split('.')[-1].lower()}",
                "checksum_sha256": checksum,
            }

        return await TaskCreationService._write(connection, project, payload, described, row)

    @staticmethod
    async def with_file_paths(
        connection: AsyncConnection, project: dict, payload: TaskCreateWithFilePaths, user_id: UUID
    ) -> tuple[dict, list[dict], int, list[str]] | None:
        """Create a task from files of the share, registering and pooling the images it needs.

        Returns the task, its jobs, the number of images and the paths that could not be used, or None when no path could be.
        """
        found, failed = await TaskCreationService._register(connection, payload.file_paths, user_id)
        if not found:
            return None

        await ProjectImageRepository.bulk_add_to_pool(
            connection, project["id"], list({image["id"] for image in found}), user_id
        )
        if payload.distribution_order == "random":
            random.shuffle(found)

        def row(_task_id: int, _job_id: int, image: dict) -> dict:
            return {
                "filename": image["filename"],
                "s3_key": image["file_path"],
                "s3_bucket": "file-share",  # Tells readers that the key is a path in the file share
                "width": image["width"] or 1920,
                "height": image["height"] or 1080,
                "file_size_bytes": image["file_size_bytes"],
                "mime_type": image["mime_type"],
                "checksum_sha256": image["checksum_sha256"],
                "shared_image_id": image["id"],
            }

        task, jobs = await TaskCreationService._write(connection, project, payload, found, row)
        return task, jobs, len(found), failed

    @staticmethod
    async def _register(
        connection: AsyncConnection, paths: list[str], user_id: UUID
    ) -> tuple[list[dict], list[str]]:
        """The registered image of every usable path, in the order given, and the paths that are not usable."""
        known = await SharedImageRepository.get_by_file_paths(connection, paths)
        missing = [path for path in dict.fromkeys(paths) if path not in known]
        if missing:
            readers = asyncio.Semaphore(READERS)
            described = await asyncio.gather(
                *(TaskCreationService._describe(path, user_id, readers) for path in missing)
            )
            rows = [row for row in described if row]
            if rows:
                # Somebody else may register the same file right now; then theirs is used
                await SharedImageRepository.insert_new(connection, rows)
                known |= await SharedImageRepository.get_by_file_paths(
                    connection, [row["file_path"] for row in rows]
                )
        return (
            [known[path] for path in paths if path in known],
            [path for path in paths if path not in known],
        )

    @staticmethod
    async def _describe(path: str, user_id: UUID, readers: asyncio.Semaphore) -> dict | None:
        """A row for a file that is not registered yet, or None when it is not a readable image."""
        async with readers:
            try:
                absolute = _filesystem.get_absolute_path(path)
                info = await _thumbnails.get_image_info(path)
            except Exception:
                return None
        return {
            "file_path": path,
            "filename": absolute.name,
            "width": info["width"],
            "height": info["height"],
            "file_size_bytes": info["size"],
            "mime_type": info["mime_type"],
            "metadata": {"channels": info["channels"]},
            "registered_by": user_id,
        }

    @staticmethod
    async def _write(
        connection: AsyncConnection, project: dict, payload, images: list, row
    ) -> tuple[dict, list[dict]]:
        """Store the task, its jobs and their images; `row(task_id, job_id, image)` describes one image. All of it is one entry in the history."""
        task = await TaskRepository.create(
            connection,
            project["id"],
            {
                "name": payload.name,
                "description": payload.description,
                "assignee_id": payload.assignee_id,
                "split": payload.split,
                "total_images": len(images),
            },
        )
        jobs = await JobRepository.create_bulk(
            connection,
            [
                {
                    "task_id": task["id"],
                    "sequence_number": number,
                    "assignee_id": payload.assignee_id,
                    "total_images": size,
                }
                for number, size in enumerate(job_sizes(len(images), payload.chunk_size))
            ],
        )
        remaining = iter(images)
        rows = [
            {**row(task["id"], job["id"], image), "job_id": job["id"], "sequence_number": at}
            for job in jobs
            for at, image in enumerate(islice(remaining, job["total_images"]))
        ]
        await ImageRepository.insert_many(connection, rows)
        await record(
            connection,
            project["id"],
            project["_user_id"],
            "task",
            "created",
            task=task,
            detail={
                "count": len(images),
                "jobs": len(jobs),
                "to": await HistoryRepository.name_of(connection, payload.assignee_id),
            },
        )
        return task, jobs
