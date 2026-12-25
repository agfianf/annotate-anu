"""Celery task that works on versions of a dataset, a slice at a time."""

import asyncio
from uuid import UUID

from celery.signals import worker_ready

from app.helpers.database import get_async_engine
from app.helpers.logger import logger
from app.services.dataset_version_worker import BUSY_SECONDS, BusyError, unfinished, work
from app.tasks.main import celery_app


async def _with_engine(function, *args):
    engine = get_async_engine()
    try:
        return await function(engine, *args)
    finally:
        # Each task has its own event loop, and with it its own engine
        await engine.dispose()


@celery_app.task(bind=True, max_retries=10, default_retry_delay=30)
def work_on_version(self, version_id: str) -> None:
    """Freeze a version or check its files for a while, then queue itself again if there is more."""
    try:
        is_more = asyncio.run(_with_engine(work, UUID(version_id)))
    except BusyError:
        # Whoever has it may be dead or about to finish, and this message must not be the last one
        work_on_version.apply_async(kwargs={"version_id": version_id}, countdown=BUSY_SECONDS)
        return
    except Exception as error:
        logger.exception("Work on a dataset version was interrupted")
        raise self.retry(exc=error)
    if is_more:
        work_on_version.apply_async(kwargs={"version_id": version_id})


@celery_app.task(bind=True, max_retries=10, default_retry_delay=30)
def go_on_with_versions(self) -> None:
    try:
        waiting = asyncio.run(_with_engine(unfinished))
    except Exception as error:
        raise self.retry(exc=error)
    for version_id in waiting:
        work_on_version.apply_async(kwargs={"version_id": str(version_id)})


@worker_ready.connect
def _go_on_after_a_restart(**_) -> None:
    """A version whose worker was switched off waits for nobody else."""
    go_on_with_versions.apply_async()
