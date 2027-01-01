"""What the pixels of single boxes and polygons measure: their colors, light, contrast and sharpness.

The numbers mean the same as those of a whole image (`ImageQualityService.measure_pixels`), but only the pixels inside the box or the outline count. They are measured in the original size, because a smaller copy of an object is a sharper one.

A worker measures them when somebody starts it. How far it is stands in Redis, in a record that names the task. A task goes on only while the record names it, so to stop one it is enough to delete the record, and a task that is started anew takes the place of the one before. What was measured is saved several times a minute and never lost.
"""

import asyncio
import logging
from collections import defaultdict
from itertools import batched
from math import ceil, floor
from typing import Any
from uuid import uuid4

import cv2
import numpy as np
from fastapi import HTTPException, status
from PIL import Image
from redis import asyncio as aioredis
from sqlalchemy.ext.asyncio import AsyncConnection

from app.config import settings
from app.helpers.images import colours, upright
from app.repositories.object_measures import ObjectMeasuresRepository
from app.repositories.shape_filters import TABLES
from app.schemas.explore_board import ObjectMeasuring
from app.services.image_quality_service import (
    IMAGES_AT_ONCE,
    ImageQualityService,
    is_gone,
    measuring,
    room_for,
)
from app.services.object_crop import corners_of
from app.services.quality_job import get_redis
from app.services.task_queue import commit_and_queue

logger = logging.getLogger(__name__)

#: Photos between two looks at the record, which is about a second of work
PHOTOS_A_ROUND = 2 * IMAGES_AT_ONCE

#: How long the record stays when nobody writes it: while the task waits for a worker, while it runs, and after it ended with an error
KEPT_SECONDS = {"waiting": 3600, "running": 120, "failed": 3600, "done": 1}

#: The numbers of an object whose photo cannot be read
NOTHING = dict.fromkeys(
    ("red", "green", "blue", "brightness", "contrast", "laplacian", "pixel_histogram")
)

#: In one step, or a task could write the record again right after somebody deleted it
_WRITE_OWN = """
if redis.call('HGET', KEYS[1], 'task_id') ~= ARGV[1] then return 0 end
redis.call('HSET', KEYS[1], 'status', ARGV[2], 'done', ARGV[3], 'total', ARGV[4])
redis.call('EXPIRE', KEYS[1], ARGV[5])
return 1
"""


def measure_object(photo: np.ndarray, row: dict) -> dict[str, Any]:
    """The numbers of one object on its photo, which is an RGB image the way up it is shown."""
    height, width = photo.shape[:2]
    corners = np.array(corners_of(row, width, height)) * (width, height)
    left, top = (min(floor(edge), end - 1) for edge, end in zip(corners.min(0), (width, height)))
    right, bottom = (ceil(edge) for edge in corners.max(0))
    right, bottom = max(right, left + 1), max(bottom, top + 1)
    # With the pixels right around it, which the sharpness at its edge looks at
    x, y = max(left - 1, 0), max(top - 1, 0)
    around = photo[y : min(bottom + 1, height), x : min(right + 1, width)]
    inside = np.zeros(around.shape[:2], dtype=np.uint8)
    if row["polygon"] is None and not row["rotation"]:
        inside[top - y : bottom - y, left - x : right - x] = 255
    else:
        # Whole numbers are the middle of a pixel here, and OpenCV reads 16ths of one
        ends = (width - 1, height - 1)
        points = (np.clip(corners - 0.5, 0, ends) - (x, y)) * 16
        cv2.fillPoly(inside, [np.round(points).astype(np.int32)], 255, shift=4)
    found = ImageQualityService.measure_pixels(around, inside)
    return {
        "red": found["red_avg"],
        "green": found["green_avg"],
        "blue": found["blue_avg"],
        "brightness": found["brightness"],
        "contrast": found["contrast"],
        "laplacian": found["laplacian_variance"],
        "pixel_histogram": found["pixel_histogram"],
    }


def measure_photo(file_path: str, rows: list[dict]) -> list[tuple[dict, dict[str, Any]]]:
    """The numbers of the objects on one photo, which is opened once. Blocking.

    Raises when the folder of the photos is not there. A photo that is gone or broken leaves its objects without numbers, and they are not tried again.
    """
    try:
        with Image.open(settings.SHARE_ROOT / file_path) as img, room_for(img, None):
            photo = np.asarray(colours(upright(img)))
            return [(row, measure_object(photo, row)) for row in rows]
    except FileNotFoundError:
        if not is_gone(file_path):
            raise
        logger.warning("The objects of %s cannot be measured: it is gone", file_path)
    except Exception as error:
        # Pillow raises nearly anything for a damaged file
        logger.warning("The objects of %s cannot be measured: %s", file_path, error)
    return [(row, NOTHING) for row in rows]


async def _measure_on(
    connection: AsyncConnection, project_id: int, image_ids: tuple, loop: asyncio.AbstractEventLoop
) -> int:
    photos = defaultdict(list)
    for row in await ObjectMeasuresRepository.waiting_on(connection, project_id, image_ids):
        photos[row["file_path"]].append(row)
    # No transaction stays open while photos are read
    await connection.commit()
    measured = await asyncio.gather(
        *(loop.run_in_executor(measuring, measure_photo, *photo) for photo in photos.items())
    )
    found = [pair for photo in measured for pair in photo]
    saved = 0
    for kind in TABLES:
        of_kind = [pair for pair in found if pair[0]["kind"] == kind]
        saved += await ObjectMeasuresRepository.save(connection, kind, of_kind)
    await connection.commit()
    return saved


def _key(project_id: int) -> str:
    return f"objects:measuring:{project_id}"


class _Record:
    """What Redis holds about one task."""

    def __init__(self, redis: aioredis.Redis, project_id: int, task_id: str) -> None:
        self._redis, self._key, self._task_id = redis, _key(project_id), task_id
        self.done = self.total = 0

    async def write(self, state: str) -> bool:
        """False when the record is about another task or gone. Then this one has to end."""
        own = await self._redis.eval(
            _WRITE_OWN,
            1,
            self._key,
            self._task_id,
            state,
            self.done,
            self.total,
            KEPT_SECONDS[state],
        )
        return bool(own)


async def measure_project(
    connection: AsyncConnection, redis: aioredis.Redis, project_id: int, task_id: str
) -> int:
    """Measure every object of the project that was not measured yet. Returns how many were."""
    record, loop = _Record(redis, project_id, task_id), asyncio.get_running_loop()
    try:
        # More than one look, because people annotate meanwhile
        while waiting := await ObjectMeasuresRepository.waiting(connection, project_id):
            await connection.commit()
            before = record.done
            record.total = before + sum(count for _, count in waiting)
            if not await record.write("running"):
                return record.done
            for part in batched((image for image, _ in waiting), PHOTOS_A_ROUND):
                record.done += await _measure_on(connection, project_id, part, loop)
                record.total = max(record.total, record.done)
                if not await record.write("running"):
                    return record.done
            if record.done == before:
                break
        await record.write("done")
    except Exception:
        await record.write("failed")
        raise
    return record.done


class ObjectMeasuringService:
    """Start the measuring of a project, follow it and stop it."""

    @staticmethod
    async def progress(project_id: int) -> ObjectMeasuring:
        try:
            record = await get_redis().hgetall(_key(project_id))
        except Exception:
            # Without Redis there is no such task either
            record = {}
        if record.get("status") not in ("waiting", "running", "failed"):
            return ObjectMeasuring(status="idle", done=0, total=0)
        return ObjectMeasuring(**{name: record[name] for name in ("status", "done", "total")})

    @staticmethod
    async def start(connection: AsyncConnection, project_id: int) -> ObjectMeasuring:
        """Start it, unless it runs already or there is nothing to do."""
        from app.tasks.object_measures import measure_objects

        now = await ObjectMeasuringService.progress(project_id)
        if now.status in ("waiting", "running"):
            return now
        waiting = await ObjectMeasuresRepository.waiting(connection, project_id)
        if not waiting:
            return ObjectMeasuring(status="idle", done=0, total=0)
        total, task_id, key = sum(count for _, count in waiting), str(uuid4()), _key(project_id)
        record = {"task_id": task_id, "status": "waiting", "done": 0, "total": total}
        is_queued = False
        try:
            await get_redis().hset(key, mapping=record)
            await get_redis().expire(key, KEPT_SECONDS["waiting"])
            is_queued = await commit_and_queue(
                connection, measure_objects, task_id=task_id, project_id=project_id
            )
            if not is_queued:
                await get_redis().delete(key)
        except aioredis.RedisError:
            logger.exception("The objects of project %s cannot be measured", project_id)
        if not is_queued:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="The objects could not be measured because the job queue is unavailable",
            )
        return ObjectMeasuring(status="waiting", done=0, total=total)

    @staticmethod
    async def stop(project_id: int) -> None:
        """The task ends at its next look at the record, after it saved what it measured."""
        await get_redis().delete(_key(project_id))
