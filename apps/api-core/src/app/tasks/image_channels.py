"""Celery task that reads the channels of the images of a project, started by the charts of Explore when they find images without."""

import asyncio
from time import monotonic

import redis
from redis import asyncio as aioredis

from app.config import settings
from app.helpers.database import get_async_engine
from app.helpers.logger import logger
from app.services.image_channels import read_project
from app.tasks.main import celery_app

#: How long nobody else starts it for the project, counted from the last files it read. It is also how long the task may wait for a worker, and how long files whose folder is not there are left alone
LOCK_SECONDS = 600
#: After the queue could not be reached, this process does not try again for so long
REST_SECONDS = 60
_rest_until = 0.0


def lock_key(project_id: int) -> str:
    return f"images:channels:{project_id}"


async def _read(project_id: int) -> tuple[int, int]:
    # Each task has its own event loop, and with it its own connections
    engine, lock = get_async_engine(), aioredis.from_url(settings.REDIS_URL, decode_responses=True)

    async def keep_lock() -> None:
        await lock.set(lock_key(project_id), "1", ex=LOCK_SECONDS)

    try:
        async with engine.connect() as connection:
            done, left = await read_project(connection, project_id, keep_lock)
        if not left:
            await lock.delete(lock_key(project_id))
        return done, left
    finally:
        await lock.aclose()
        await engine.dispose()


@celery_app.task
def read_image_channels(project_id: int) -> None:
    """Not tried again by itself: the charts start it again when something is left."""
    done, left = asyncio.run(_read(project_id))
    logger.info("Read the channels of %s images of project %s, %s are left", done, project_id, left)


def look_into_files_soon(project_id: int) -> None:
    """Start the task unless it was started already. For after an answer: it blocks, for a while when Redis is gone. Nothing depends on it, so it never raises."""
    global _rest_until
    if monotonic() < _rest_until:
        return
    try:
        with redis.from_url(settings.REDIS_URL, socket_connect_timeout=2, socket_timeout=2) as lock:
            if not lock.set(lock_key(project_id), "1", nx=True, ex=LOCK_SECONDS):
                return
        read_image_channels.apply_async(
            kwargs={"project_id": project_id}, retry=False, expires=LOCK_SECONDS
        )
    except Exception as error:
        _rest_until = monotonic() + REST_SECONDS
        logger.warning("The channels of project %s are not read now: %s", project_id, error)
