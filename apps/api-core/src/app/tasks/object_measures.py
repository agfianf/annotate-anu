"""Celery task that measures the pixels of single boxes and polygons of a project."""

import asyncio

from redis import asyncio as aioredis

from app.config import settings
from app.helpers.database import get_async_engine
from app.helpers.logger import logger
from app.helpers.memory import keep_freed_memory
from app.services.object_measures import measure_project
from app.tasks.main import celery_app


async def _measure(project_id: int, task_id: str) -> int:
    # Each task has its own event loop, and with it its own connections
    engine, redis = get_async_engine(), aioredis.from_url(settings.REDIS_URL, decode_responses=True)
    try:
        async with engine.connect() as connection:
            return await measure_project(connection, redis, project_id, task_id)
    finally:
        await redis.aclose()
        await engine.dispose()


@celery_app.task(bind=True)
def measure_objects(self, project_id: int) -> None:
    """Not tried again by itself: the page says that it ended, and what was measured is kept."""
    with keep_freed_memory():
        done = asyncio.run(_measure(project_id, self.request.id))
    logger.info("Measured %s objects of project %s", done, project_id)
