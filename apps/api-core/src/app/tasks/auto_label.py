"""Celery task that works on auto-label runs, a slice at a time."""

import asyncio

from celery.signals import worker_ready

from app.config import settings
from app.helpers.database import get_async_engine
from app.helpers.logger import logger
from app.services.auto_label_worker import work
from app.services.inference_proxy import InferenceProxyService
from app.tasks.main import celery_app


async def _work() -> bool:
    engine = get_async_engine()
    proxy = InferenceProxyService(settings.SAM3_API_URL)
    try:
        return await work(engine, proxy)
    finally:
        await proxy.aclose()
        # Each task has its own event loop, and with it its own engine
        await engine.dispose()


@celery_app.task(bind=True, max_retries=10, default_retry_delay=30)
def work_on_auto_label(self) -> None:
    """Work for a while on whichever run is next, then queue itself again if there is more. It is not told which run: the line is in the database."""
    try:
        is_more = asyncio.run(_work())
    except Exception as error:
        logger.exception("Auto-label work was interrupted")
        raise self.retry(exc=error)
    if is_more:
        work_on_auto_label.apply_async()


@worker_ready.connect
def _go_on_after_a_restart(**_) -> None:
    """A run whose worker was switched off waits for nobody else. With nothing to do the task ends at once."""
    work_on_auto_label.apply_async()
