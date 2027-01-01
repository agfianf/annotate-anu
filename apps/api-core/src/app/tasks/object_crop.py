"""Celery task that cuts the objects of a finished job, a slice at a time, so that they are there when somebody looks."""

import asyncio
from uuid import UUID

from fastapi import BackgroundTasks

from app.helpers.database import get_async_engine
from app.helpers.logger import logger
from app.services.job_status import COMPLETED
from app.services.object_crop import BusyError, clean_up, prepare_job
from app.tasks.main import celery_app

BUSY_SECONDS = 30


async def _prepare(job_id: int, after: UUID | None) -> UUID | None:
    engine = get_async_engine()
    try:
        return await prepare_job(engine, job_id, after)
    finally:
        # Each task has its own event loop, and with it its own engine
        await engine.dispose()


@celery_app.task(bind=True, max_retries=3, default_retry_delay=60)
def prepare_job_crops(self, job_id: int, after: str | None = None) -> None:
    try:
        reached = asyncio.run(_prepare(job_id, UUID(after) if after else None))
    except BusyError:
        prepare_job_crops.apply_async(
            kwargs={"job_id": job_id, "after": after}, countdown=BUSY_SECONDS
        )
        return
    except Exception as error:
        logger.exception("Cutting the objects of job %s was interrupted", job_id)
        raise self.retry(exc=error)
    if reached:
        prepare_job_crops.apply_async(kwargs={"job_id": job_id, "after": str(reached)})
    else:
        clean_up()


def _queue(job_id: int) -> None:
    try:
        prepare_job_crops.apply_async(kwargs={"job_id": job_id}, retry=False)
    except Exception as error:
        # Nothing is lost: what is missing is cut when somebody looks at it
        logger.warning("The objects of job %s are not cut ahead of time: %s", job_id, error)


def prepare_when_done(background: BackgroundTasks, job: dict | None) -> None:
    """Call it after a job got another status. It runs after the answer, so nobody waits for the queue, and after the commit."""
    if job and job["status"] == COMPLETED:
        background.add_task(_queue, job["id"])
