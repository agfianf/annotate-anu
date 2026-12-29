"""Celery task that works on imports from CVAT, a slice at a time."""

import asyncio
import logging

from celery.signals import worker_ready

from app.helpers.database import get_async_engine
from app.helpers.logger import logger
from app.services.cvat_import_worker import BUSY_SECONDS, BusyError, work
from app.tasks.main import celery_app


async def _work() -> bool:
    engine = get_async_engine()
    # A line for each picture would bury everything else in the log of the worker
    requests = logging.getLogger("httpx")
    level = requests.level
    requests.setLevel(logging.WARNING)
    try:
        return await work(engine)
    finally:
        requests.setLevel(level)
        # Each task has its own event loop, and with it its own engine
        await engine.dispose()


@celery_app.task(bind=True, max_retries=10, default_retry_delay=30)
def work_on_cvat_imports(self) -> None:
    """Work on the oldest import for a while, then queue itself again if there is more."""
    try:
        is_more = asyncio.run(_work())
    except BusyError:
        # Whoever is at it may be dead or about to finish, and this message must not be the last one
        work_on_cvat_imports.apply_async(countdown=BUSY_SECONDS)
        return
    except Exception as error:
        logger.exception("Work on an import from CVAT was interrupted")
        raise self.retry(exc=error)
    if is_more:
        work_on_cvat_imports.apply_async()


@worker_ready.connect
def _go_on_after_a_restart(**_) -> None:
    """An import whose worker was switched off waits for nobody else."""
    work_on_cvat_imports.apply_async()
