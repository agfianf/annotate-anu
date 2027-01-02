"""Write down who did what in a project.

Everything here runs in the transaction of the change, so an entry exists exactly when the change does. An error is not caught: a statement that fails makes the whole transaction useless, and a request that goes on after it would lose the change without saying so.
"""

from collections import Counter
from collections.abc import Mapping
from datetime import datetime, timedelta, timezone
from random import randrange
from typing import Any, Literal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.project import labels
from app.repositories.history import HistoryRepository
from app.schemas.history import Action, Entity
from app.services.job_status import (
    APPROVED,
    COMPLETED,
    CURATE,
    IN_PROGRESS,
    OPEN_STATUSES,
    REJECTED,
    REVIEW,
)

#: `created`, `changed` and `deleted` annotations
Work = Counter[str]

#: Entries of a project, about
KEPT = 5000
#: Looking for entries beyond that takes longer than writing one, so only one in so many does
TRIM_EVERY = 100
#: The longest period that fits into the days of every time zone
PERIOD = timedelta(minutes=15)
NAME_LENGTH = 255


def period_of(moment: datetime) -> datetime:
    return moment - (moment - datetime(1970, 1, 1, tzinfo=timezone.utc)) % PERIOD


async def record(
    connection: AsyncConnection,
    project_id: int,
    actor_id: UUID | None,
    entity: Entity,
    action: Action,
    *,
    entity_id: UUID | None = None,
    name: str | None = None,
    task: Mapping | None = None,
    job: Mapping | None = None,
    detail: dict[str, Any] | None = None,
) -> None:
    """Add one entry. Without an actor it was the system.

    An entry about a task, a job or the images of a job has the name of the task. `detail` takes what `HistoryDetail` has, and is left as it is for entries that were written before.
    """
    detail = {key: value for key, value in (detail or {}).items() if value is not None}
    if entity in ("task", "job", "images") and task:
        name = task["name"]
    about = {"task": task, "job": job}.get(entity)
    await HistoryRepository.add(
        connection,
        actor_id,
        project_id=project_id,
        entity_type=entity,
        entity_id=entity_id,
        entity_number=about and about["id"],
        task_id=task and task["id"],
        job_id=job and job["id"],
        entity_name=name and name[:NAME_LENGTH],
        action=action,
        new_data=detail or None,
    )
    if randrange(TRIM_EVERY) == 0:
        await HistoryRepository.forget_old(connection, project_id, KEPT)


async def record_work(
    connection: AsyncConnection, project_id: int, user_id: UUID | None, work: Mapping[int, Work]
) -> None:
    """Add to what a person did with the annotations of some jobs, in one statement for all.

    Call it last, after the jobs were changed: then two saves in one job already follow each other.
    """
    done = {job_id: counts for job_id, counts in sorted(work.items()) if counts.total()}
    if not done or user_id is None:
        return
    now = datetime.now(timezone.utc)
    await HistoryRepository.add_work(
        connection,
        [
            {
                "project_id": project_id,
                "job_id": job_id,
                "user_id": user_id,
                "period": period_of(now),
                "created": counts["created"],
                "changed": counts["changed"],
                "deleted": counts["deleted"],
                "last_at": now,
            }
            for job_id, counts in done.items()
        ],
    )


# ---------------------------------------------------------------------- what changed


async def _record_assignee(
    connection: AsyncConnection,
    project_id: int,
    actor_id: UUID,
    entity: Literal["task", "job"],
    before: Mapping,
    after: Mapping,
    **about: Mapping,
) -> None:
    if before["assignee_id"] == after["assignee_id"]:
        return
    was = await HistoryRepository.name_of(connection, before["assignee_id"])
    now = await HistoryRepository.name_of(connection, after["assignee_id"])
    action = "assigned" if after["assignee_id"] else "unassigned"
    await record(
        connection, project_id, actor_id, entity, action, **about, detail={"from": was, "to": now}
    )


async def record_task_change(
    connection: AsyncConnection, actor_id: UUID, before: Mapping, after: Mapping
) -> None:
    """Write down what is different about a task: its name, who it is for, and whether it is in the archive."""
    project_id = after["project_id"]
    if before["name"] != after["name"]:
        names = {"from": before["name"], "to": after["name"]}
        await record(connection, project_id, actor_id, "task", "renamed", task=after, detail=names)
    await _record_assignee(connection, project_id, actor_id, "task", before, after, task=after)
    if before["is_archived"] != after["is_archived"]:
        action = "archived" if after["is_archived"] else "restored"
        await record(connection, project_id, actor_id, "task", action, task=after)


def _job_action(before: str, after: str) -> Action | None:
    """What a new status means for people. Moves between the steps of a review mean nothing to them."""
    was_open = before in OPEN_STATUSES
    if before == after:
        return None
    if after == APPROVED:
        return "approved"
    if after == REJECTED:
        return "returned"
    if after in (COMPLETED, REVIEW, CURATE):
        if was_open:
            return "sent"
        # An approval that was taken back
        return "returned" if before == APPROVED else None
    if not was_open:
        return "returned"
    return "started" if after == IN_PROGRESS else None


async def record_job_change(
    connection: AsyncConnection, actor_id: UUID, task: Mapping, before: Mapping, after: Mapping
) -> None:
    """Write down what is different about a job: who it is for, how far it is, and whether it is in the archive."""
    project_id, about = task["project_id"], {"task": task, "job": after}
    await _record_assignee(connection, project_id, actor_id, "job", before, after, **about)
    if action := _job_action(before["status"], after["status"]):
        reason = after["rejection_reason"] if after["status"] == REJECTED else None
        await record(
            connection, project_id, actor_id, "job", action, **about, detail={"reason": reason}
        )
    if before["is_archived"] != after["is_archived"]:
        action = "archived" if after["is_archived"] else "restored"
        await record(connection, project_id, actor_id, "job", action, **about)


async def record_label_change(
    connection: AsyncConnection, actor_id: UUID, before: Mapping, after: Mapping
) -> None:
    if all(before[column.name] == after[column.name] for column in labels.c):
        return
    is_renamed = before["name"] != after["name"]
    await record(
        connection,
        after["project_id"],
        actor_id,
        "label",
        "renamed" if is_renamed else "changed",
        entity_id=after["id"],
        name=after["name"],
        detail={"from": before["name"], "to": after["name"]} if is_renamed else None,
    )


async def record_project_change(
    connection: AsyncConnection, actor_id: UUID, before: Mapping, after: Mapping
) -> None:
    if before["name"] != after["name"]:
        names = {"from": before["name"], "to": after["name"]}
        await record(
            connection,
            after["id"],
            actor_id,
            "project",
            "renamed",
            name=after["name"],
            detail=names,
        )
    if before["is_archived"] != after["is_archived"]:
        action = "archived" if after["is_archived"] else "restored"
        await record(connection, after["id"], actor_id, "project", action, name=after["name"])


async def record_member(
    connection: AsyncConnection,
    actor_id: UUID,
    before: Mapping | None,
    after: Mapping | None,
) -> None:
    """Write down that somebody came, went, or has another role."""
    member = after or before
    was, now = before and before["role"], after and after["role"]
    if was == now:
        return
    await record(
        connection,
        member["project_id"],
        actor_id,
        "member",
        "added" if not before else "changed" if after else "removed",
        entity_id=member["id"],
        name=await HistoryRepository.name_of(connection, member["user_id"]),
        detail={"from": was, "to": now},
    )
