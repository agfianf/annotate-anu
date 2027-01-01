"""How many channels each image of a project has, for those that were registered before this was read from every new file.

It stands in the header of the file, so a worker reads hundreds of files a second. What it finds is kept in `shared_images.metadata`.
"""

import asyncio
import logging
from collections.abc import Awaitable, Callable
from concurrent.futures import ThreadPoolExecutor

from PIL import Image
from sqlalchemy.ext.asyncio import AsyncConnection

from app.helpers.images import channels_of
from app.repositories.shared_image import SharedImageRepository
from app.services.image_file import resolve_image_path
from app.services.image_quality_service import is_gone

logger = logging.getLogger(__name__)

#: Files read at the same time. Most of it is waiting for the disk or the network
READERS = 16
#: Files between two saves
FILES_A_ROUND = 500


def read_channels(file_path: str) -> int | None:
    """The channels of a file, 0 when it is gone or no picture, and None when that cannot be told now: its folder is not there, or the disk or the network failed. Blocking."""
    try:
        with Image.open(resolve_image_path(file_path)) as img:
            return channels_of(img)
    except FileNotFoundError:
        try:
            return 0 if is_gone(file_path) else None
        except OSError:
            return None
    except Exception as error:
        # An error of the system has a number, and can be over by the next time
        if isinstance(error, OSError) and error.errno is not None:
            logger.warning("%s cannot be opened now: %s", file_path, error)
            return None
        # Pillow raises nearly anything for a damaged file
        logger.warning("The channels of %s cannot be read: %s", file_path, error)
        return 0


async def read_project(
    connection: AsyncConnection, project_id: int, after_each_round: Callable[[], Awaitable[None]]
) -> tuple[int, int]:
    """Look into every file of the project that nobody looked into. Returns how many were, and how many have to wait because they could not be opened now."""
    done = left = 0
    after, loop = None, asyncio.get_running_loop()
    with ThreadPoolExecutor(READERS) as pool:
        while waiting := await SharedImageRepository.without_channels(
            connection, project_id, after, FILES_A_ROUND
        ):
            # No transaction stays open while files are read
            await connection.commit()
            found = await asyncio.gather(
                *(loop.run_in_executor(pool, read_channels, path) for _, path in waiting)
            )
            known = {
                id_: channels
                for (id_, _), channels in zip(waiting, found, strict=True)
                if channels is not None
            }
            await SharedImageRepository.save_channels(connection, known)
            await connection.commit()
            done, left = done + len(known), left + len(waiting) - len(known)
            after = waiting[-1][0]
            await after_each_round()
    return done, left
