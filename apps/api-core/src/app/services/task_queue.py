"""Hand work to the Celery workers without them overtaking the database."""

import asyncio
import logging

from sqlalchemy.ext.asyncio import AsyncConnection

logger = logging.getLogger(__name__)


async def commit_and_queue(
    connection: AsyncConnection, task, *, task_id: str | None = None, **kwargs
) -> bool:
    """Commit what the task will read, then queue it. False when the queue could not be reached.

    A worker can pick a task up within a millisecond. Queued before the commit, it looks for a row that is not there yet, or works on one that is then rolled back. A failed commit raises and queues nothing. An unreachable queue does not raise, since the rows are already saved: the caller records that the work will not start.
    """
    await connection.commit()
    try:
        # Publishing talks to Redis synchronously and retries for a while when it is down
        await asyncio.to_thread(task.apply_async, kwargs=kwargs, task_id=task_id)
    except Exception:
        logger.exception("Could not queue %s", task.name)
        return False
    return True
