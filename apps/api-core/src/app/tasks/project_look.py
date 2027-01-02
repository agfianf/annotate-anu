"""Celery task that looks for what is probably wrong in a project, asked for by whoever opens its overview."""

import asyncio

from app.helpers.database import get_async_engine
from app.helpers.logger import logger
from app.services.project_look import look_at
from app.tasks.main import celery_app


async def _look(project_id: int) -> bool:
    # Each task has its own event loop, and with it its own engine
    engine = get_async_engine()
    try:
        return await look_at(engine, project_id)
    finally:
        await engine.dispose()


@celery_app.task(ignore_result=True)
def look_at_project(project_id: int) -> None:
    """Not tried again by itself: the next visit asks for it again."""
    if asyncio.run(_look(project_id)):
        logger.info("Looked at project %s", project_id)
