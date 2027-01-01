"""Celery task for processing image quality metrics."""

import asyncio
import logging
from time import monotonic
from uuid import UUID

import redis
from sqlalchemy.ext.asyncio import AsyncConnection

from app.config import settings
from app.helpers.database import get_async_engine
from app.helpers.errors import public_message
from app.helpers.memory import keep_freed_memory
from app.repositories.image_quality import ImageQualityRepository
from app.repositories.quality_job import QualityJobRepository
from app.services.image_quality_service import ImageQualityService
from app.services.quality_job import (
    has_stalled,
    now_as_text,
    upload_progress_key,
    upload_stop_key,
    was_stopped,
)
from app.tasks.main import celery_app

logger = logging.getLogger(__name__)

# The progress of a check without a job is gone this many seconds after its last update, so that a worker that died leaves nothing behind
REDIS_PROGRESS_TTL = 120

# What was measured is saved, and the progress with it, after this many seconds and the image that was begun by then
SAVE_EVERY_SECONDS = 1.0

# A check that was stopped or that hands over ends within seconds. One that holds its project for longer hangs, and a job does not wait for it any more
LONGEST_WAIT_SECONDS = 60.0


@celery_app.task(bind=True, max_retries=3, default_retry_delay=60)
def process_quality_metrics_task(
    self,
    job_id: str | None,
    project_id: int,
    batch_size: int = 50,
) -> dict:
    """Background task to process quality metrics for a project.

    Args:
        job_id: UUID string of quality_job record (None for auto-triggered jobs)
        project_id: Project ID to process
        batch_size: Number of images per batch, at most. A batch ends after about a second

    Returns:
        dict with processing results
    """
    logger.info(f"Starting quality metrics processing for project {project_id}")

    try:
        with keep_freed_memory():
            return asyncio.run(
                _process_quality_async(self.request.id, job_id, project_id, batch_size)
            )
    except Exception as e:
        logger.exception(f"Quality processing failed for project {project_id}: {e}")
        if job_id:
            message = public_message(e, f"processing quality job {job_id}")
            asyncio.run(_update_job_failed(job_id, message))
        raise self.retry(exc=e)


async def _process_quality_async(
    task_id: str,
    job_id: str | None,
    project_id: int,
    batch_size: int,
) -> dict:
    """Async implementation of quality processing.

    What was measured is saved about once a second. At the same moment the check looks whether somebody stopped it."""
    engine = get_async_engine()
    progress = _JobProgress(UUID(job_id)) if job_id else _UploadProgress(project_id, task_id)
    processed = failed = total = 0

    def result(status: str) -> dict:
        logger.info(
            f"Quality processing {status} for project {project_id}: processed={processed}, failed={failed}"
        )
        return {"status": status, "processed": processed, "failed": failed, "total": total}

    async def count_waiting(connection: AsyncConnection) -> int:
        return await ImageQualityRepository.count_images_without_metrics(
            connection, project_id
        ) + await ImageQualityRepository.count_pending_for_project(connection, project_id)

    try:
        async with engine.connect() as connection:
            # One check at a time in a project: two would measure the same images
            wait_until = monotonic() + LONGEST_WAIT_SECONDS
            while not (is_alone := await ImageQualityRepository.try_lock(connection, project_id)):
                is_late = monotonic() >= wait_until
                if not job_id and (is_late or await progress.is_taken_care_of(connection)):
                    return result("skipped")
                if is_late:
                    break
                await connection.commit()
                await asyncio.sleep(0.2)

            waiting = total = await count_waiting(connection)
            if not await progress.start(connection, total):
                return result("cancelled")

            while True:
                while waiting > 0:
                    batch = await ImageQualityService.process_pending_for_project(
                        connection, project_id, batch_size=batch_size, seconds=SAVE_EVERY_SECONDS
                    )
                    processed += batch["processed"]
                    failed += batch["failed"]
                    waiting = batch["remaining"]
                    # Images can be added meanwhile
                    total = max(total, processed + failed + waiting)
                    # Saved on its own, so that the work is kept whatever happened to the job
                    await connection.commit()
                    if not await progress.update(connection, processed, failed, total):
                        return result("cancelled")
                    if batch["processed"] + batch["failed"] == 0:
                        break
                if waiting > 0 or not is_alone:
                    break
                # The check of an upload that came after the last look has ended, because this one was at it
                await ImageQualityRepository.unlock(connection, project_id)
                waiting = await count_waiting(connection)
                is_alone = waiting > 0 and await ImageQualityRepository.try_lock(
                    connection, project_id
                )
                if not is_alone:
                    break

            await progress.finish(connection)
            return result("completed")
    finally:
        progress.close()
        # Each Celery task gets its own event loop and engine; without this the pool leaks per task, and the lock stays
        await engine.dispose()


class _JobProgress:
    """Progress of a job that somebody started, in its row. Each answer says whether the job should go on."""

    def __init__(self, job_id: UUID) -> None:
        self.job_id = job_id

    async def start(self, connection: AsyncConnection, total: int) -> bool:
        # Also from `failed`, which is how a job that is tried again begins
        job = await QualityJobRepository.update_status(
            connection, self.job_id, "processing", only_from=("pending", "processing", "failed")
        )
        if job:
            await QualityJobRepository.update_progress(connection, self.job_id, 0, 0, total)
        await connection.commit()
        return job is not None

    async def update(
        self, connection: AsyncConnection, processed: int, failed: int, total: int
    ) -> bool:
        job = await QualityJobRepository.update_progress(
            connection, self.job_id, processed, failed, total
        )
        await connection.commit()
        return job is not None

    async def finish(self, connection: AsyncConnection) -> None:
        await QualityJobRepository.update_status(
            connection, self.job_id, "completed", only_from=("processing",)
        )
        await connection.commit()

    def close(self) -> None:
        pass


class _UploadProgress:
    """Progress of the check after an upload, which has no job, in Redis. It gives way to a job, which measures the same images."""

    def __init__(self, project_id: int, task_id: str) -> None:
        self.redis = redis.from_url(settings.REDIS_URL, decode_responses=True)
        self.key = upload_progress_key(project_id)
        self.stop_key = upload_stop_key(project_id)
        self.project_id = project_id
        self.task_id = task_id
        self.started_at = now_as_text()
        self.is_shown = False

    def _save(self, processed: int, failed: int, total: int) -> None:
        self.redis.hset(
            self.key,
            mapping={
                "task_id": self.task_id or "",
                "total": total,
                "processed": processed,
                "failed": failed,
                "status": "processing",
                "started_at": self.started_at,
            },
        )
        self.redis.expire(self.key, REDIS_PROGRESS_TTL)
        self.is_shown = True

    async def is_taken_care_of(self, connection: AsyncConnection) -> bool:
        """Whether the check that is at it will see the images of this upload too. One that was stopped will not."""
        if await QualityJobRepository.get_active_for_project(connection, self.project_id):
            return True
        other = self.redis.hgetall(self.key)
        return bool(other) and not was_stopped(other["started_at"], self.redis.get(self.stop_key))

    async def start(self, _connection: AsyncConnection, total: int) -> bool:
        if total > 0:
            self._save(0, 0, total)
        return True

    async def update(
        self, connection: AsyncConnection, processed: int, failed: int, total: int
    ) -> bool:
        if was_stopped(self.started_at, self.redis.get(self.stop_key)):
            return False
        job = await QualityJobRepository.get_active_for_project(connection, self.project_id)
        if job and job["status"] == "pending" and not has_stalled(job):
            return False
        self._save(processed, failed, total)
        return True

    async def finish(self, _connection: AsyncConnection) -> None:
        pass

    def close(self) -> None:
        try:
            # One that was skipped leaves the progress of the other alone
            if self.is_shown:
                self.redis.delete(self.key)
        finally:
            self.redis.close()


async def _update_job_failed(job_id: str, error_message: str) -> None:
    """Update job status to failed, unless somebody stopped it before."""
    engine = get_async_engine()
    try:
        async with engine.connect() as connection:
            await QualityJobRepository.update_status(
                connection,
                UUID(job_id),
                "failed",
                error_message=error_message[:500],
                only_from=("pending", "processing"),
            )
            await connection.commit()
    finally:
        await engine.dispose()
