"""Background computation of image quality: start it, follow it, cancel it.

A job that somebody started has a row in `quality_jobs`, which its worker updates about once a second. The check after an upload has no row and reports to Redis instead.
"""

import asyncio
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi import HTTPException, status
from redis import asyncio as aioredis
from sqlalchemy.ext.asyncio import AsyncConnection

from app.config import settings
from app.repositories.image_quality import ImageQualityRepository
from app.repositories.quality_job import QualityJobRepository
from app.schemas.analytics import (
    CancelQualityJobResponse,
    QualityProgressResponse,
    StartQualityJobResponse,
)
from app.services.task_queue import commit_and_queue

#: A job that showed no sign of life for this long has lost its worker, or never got one
STALLED_AFTER = timedelta(seconds=60)

#: Longer than a task may run
STOP_KEPT_FOR = timedelta(hours=2)

# One async Redis client (with its own connection pool) shared across requests,
# created on first use so importing this module never touches the network.
_redis_client: aioredis.Redis | None = None


def _get_redis() -> aioredis.Redis:
    global _redis_client
    if _redis_client is None:
        _redis_client = aioredis.from_url(settings.REDIS_URL, decode_responses=True)
    return _redis_client


def has_stalled(job: dict) -> bool:
    return datetime.now(timezone.utc) - job["updated_at"] > STALLED_AFTER


def _stop_task(job: dict) -> None:
    """Keep a job that still waits in the queue from starting. One that runs is not killed: it sees in the database that it was stopped, after it has saved what it measured."""
    from app.tasks.main import celery_app

    if job.get("celery_task_id"):
        try:
            celery_app.control.revoke(job["celery_task_id"])
        except Exception:
            pass  # Best effort


def upload_progress_key(project_id: int) -> str:
    return f"quality:progress:{project_id}"


def upload_stop_key(project_id: int) -> str:
    """Holds when somebody pressed Stop. A check that began before that ends, a later one does not."""
    return f"quality:stop:{project_id}"


def now_as_text() -> str:
    """Always of the same length, so that two of them compare like the times they stand for."""
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def was_stopped(started_at: str, stopped_at: str | None) -> bool:
    return stopped_at is not None and stopped_at >= started_at


async def _check_after_upload(project_id: int) -> dict[str, str] | None:
    """The progress of the check after an upload, while it runs. It goes away by itself when nobody updates it."""
    try:
        live = await _get_redis().hgetall(upload_progress_key(project_id))
        if live.get("status") != "processing" or live.get("job_id"):
            return None
        stopped_at = await _get_redis().get(upload_stop_key(project_id))
        return None if was_stopped(live["started_at"], stopped_at) else live
    except Exception:
        return None  # Without Redis there is no such check either


class QualityJobService:
    @staticmethod
    async def sync(connection: AsyncConnection, project_id: int) -> dict:
        """Give images without a quality record a pending one, and count the project's records."""
        images_without = await ImageQualityRepository.get_images_without_metrics(
            connection, project_id, limit=10000
        )
        if images_without:
            await ImageQualityRepository.bulk_create_pending(
                connection, [img["id"] for img in images_without]
            )
        stats = await ImageQualityRepository.get_statistics_for_project(connection, project_id)
        return {
            "synced": len(images_without),
            "pending": stats["status_counts"].get("pending", 0),
            "completed": stats["status_counts"].get("completed", 0),
            "total": sum(stats["status_counts"].values()),
        }

    @staticmethod
    async def start(
        connection: AsyncConnection, project_id: int, batch_size: int
    ) -> tuple[StartQualityJobResponse, str]:
        """Start a job unless one is active or nothing is left to do. Returns the answer and its message."""
        from app.tasks.quality import process_quality_metrics_task

        existing_job = await QualityJobRepository.get_active_for_project(connection, project_id)
        if existing_job and has_stalled(existing_job):
            # It would block every later attempt. Should its worker be alive after all, that one ends at its next look at the job
            await QualityJobRepository.update_status(
                connection,
                existing_job["id"],
                "cancelled",
                error_message="Replaced by a new job, because it did not move any more",
            )
            await connection.commit()
            await asyncio.to_thread(_stop_task, existing_job)
        elif existing_job:
            return (
                StartQualityJobResponse(
                    job_id=str(existing_job["id"]),
                    total_images=existing_job["total_images"],
                    status=existing_job["status"],
                    message="Quality processing job already running",
                ),
                "Job already in progress",
            )

        total_without = await ImageQualityRepository.count_images_without_metrics(
            connection, project_id
        )
        total_pending = await ImageQualityRepository.count_pending_for_project(
            connection, project_id
        )
        total_to_process = total_without + total_pending
        if total_to_process == 0:
            return (
                StartQualityJobResponse(
                    job_id="",
                    total_images=0,
                    status="completed",
                    message="All images already have quality metrics",
                ),
                "No images to process",
            )

        # The task id is chosen here so that it is saved together with the job
        task_id = str(uuid4())
        job = await QualityJobRepository.create(
            connection,
            project_id=project_id,
            total_images=total_to_process,
            celery_task_id=task_id,
        )
        queued = await commit_and_queue(
            connection,
            process_quality_metrics_task,
            task_id=task_id,
            job_id=str(job["id"]),
            project_id=project_id,
            batch_size=batch_size,
        )
        if not queued:
            # Left pending, the job would count as the active one and block every later attempt
            await QualityJobRepository.update_status(
                connection, job["id"], "failed", error_message="The job queue is unavailable"
            )
            await connection.commit()
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Quality processing could not be started because the job queue is unavailable",
            )
        return (
            StartQualityJobResponse(
                job_id=str(job["id"]),
                total_images=total_to_process,
                status="pending",
                message="Quality processing job started",
            ),
            f"Started processing {total_to_process} images",
        )

    @staticmethod
    async def progress(
        connection: AsyncConnection, project_id: int
    ) -> tuple[QualityProgressResponse, str]:
        """How far the active job is, else how the last one ended. Returns the answer and where it came from."""
        job = await QualityJobRepository.get_active_for_project(connection, project_id)
        if job:
            return (
                _running(
                    job_id=str(job["id"]),
                    total=job["total_images"],
                    processed=job["processed_count"],
                    failed=job["failed_count"],
                    job_status=job["status"],
                    started_at=_started_at(job),
                    is_stalled=has_stalled(job),
                ),
                "Progress from database",
            )

        if live := await _check_after_upload(project_id):
            return (
                _running(
                    job_id=None,
                    total=int(live["total"]),
                    processed=int(live["processed"]),
                    failed=int(live["failed"]),
                    job_status="processing",
                    started_at=live["started_at"],
                ),
                "Progress from real-time tracking",
            )

        latest_job = await QualityJobRepository.get_latest_for_project(connection, project_id)
        if latest_job and latest_job["status"] in ("completed", "failed", "cancelled"):
            return (
                QualityProgressResponse(
                    job_id=str(latest_job["id"]),
                    total=latest_job["total_images"],
                    processed=latest_job["processed_count"],
                    failed=latest_job["failed_count"],
                    remaining=0,
                    status=latest_job["status"],
                    progress_pct=100.0 if latest_job["status"] == "completed" else 0.0,
                    started_at=_started_at(latest_job),
                ),
                f"Last job {latest_job['status']}",
            )

        return (
            QualityProgressResponse(
                job_id=None,
                total=0,
                processed=0,
                failed=0,
                remaining=0,
                status="idle",
                progress_pct=0,
                started_at=None,
            ),
            "No active or recent quality jobs",
        )

    @staticmethod
    async def cancel(connection: AsyncConnection, project_id: int) -> CancelQualityJobResponse:
        job = await QualityJobRepository.get_active_for_project(connection, project_id)
        if not job and await _check_after_upload(project_id):
            await _get_redis().set(upload_stop_key(project_id), now_as_text(), ex=STOP_KEPT_FOR)
            return CancelQualityJobResponse(
                cancelled=True, message="Quality check cancelled successfully"
            )
        if not job:
            return CancelQualityJobResponse(
                cancelled=False, message="No active quality job to cancel"
            )

        await QualityJobRepository.update_status(connection, job["id"], "cancelled")
        await connection.commit()
        # Talks to Redis synchronously
        await asyncio.to_thread(_stop_task, job)
        return CancelQualityJobResponse(
            cancelled=True, message="Quality job cancelled successfully"
        )


def _started_at(job: dict) -> str | None:
    return job["started_at"].isoformat() if job.get("started_at") else None


def _running(
    *,
    job_id: str | None,
    total: int,
    processed: int,
    failed: int,
    job_status: str,
    started_at: str | None,
    is_stalled: bool = False,
) -> QualityProgressResponse:
    return QualityProgressResponse(
        job_id=job_id,
        total=total,
        processed=processed,
        failed=failed,
        remaining=max(0, total - processed - failed),
        status=job_status,
        progress_pct=round((processed + failed) / total * 100 if total > 0 else 0, 1),
        started_at=started_at,
        is_stalled=is_stalled,
    )
