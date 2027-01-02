"""Read who did what in a project, the latest first."""

import base64
from collections.abc import Mapping
from datetime import date, datetime, time, timedelta, timezone
from heapq import merge
from typing import Annotated
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status
from pydantic import AwareDatetime, BaseModel, Field, ValidationError
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.rbac import has_role, is_restricted
from app.repositories.history import SYSTEM, HistoryRepository, WorkPlace
from app.schemas.history import HistoryEntry, HistoryKind, HistoryPage
from app.services.history import period_of

#: What an entry of each kind is about. Annotations are added up somewhere else
ENTITIES = {
    "work": ("task", "job"),
    "data": ("label", "images", "set", "version", "member", "project", "export", "import"),
}
#: Work is looked for in so many days, and in more when that is not enough for a page
DAYS = 7
#: A save that began before the first page was read may end after that. It counts as one that came later
UNDER_WAY = timedelta(seconds=10)


class _Cursor(BaseModel):
    """The last entry of a page: one of `project_activity` with its `entry_id`, or work on annotations with its job and person."""

    at: AwareDatetime
    entry_id: UUID | None = None
    job_id: Annotated[int, Field(ge=0, lt=2**31)] | None = None
    user_id: UUID | None = None
    #: When the first page was read
    as_of: AwareDatetime
    #: Work from around then that was shown. It may have moved since, and must not come again
    shown: list[str] = []

    def encode(self) -> str:
        text = self.model_dump_json(exclude_none=True)
        return base64.urlsafe_b64encode(text.encode()).decode().rstrip("=")

    @classmethod
    def decode(cls, text: str) -> "_Cursor":
        try:
            content = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
            cursor = cls.model_validate_json(content)
            # Days around it are worked out, which the first and the last years have no room for
            if not all(1970 <= moment.year < 9999 for moment in (cursor.at, cursor.as_of)):
                raise ValueError("No such time")
            return cursor
        except (ValueError, ValidationError):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT, "before: has to be `next` of another page"
            ) from None


def _work_id(row: Mapping, day: date) -> str:
    return f"work-{row['job_id']}-{row['user_id'] or ''}-{day}"


class ProjectHistoryService:
    """`project` is what `ProjectPermission` returned, so it knows the role of the caller and the tasks and jobs they are limited to."""

    @staticmethod
    async def page(
        connection: AsyncConnection,
        project: dict,
        *,
        kind: HistoryKind | None,
        mine: bool,
        limit: int,
        before: str | None,
        time_zone: ZoneInfo,
    ) -> HistoryPage:
        cursor = _Cursor.decode(before) if before else None
        as_of = cursor.as_of if cursor else datetime.now(timezone.utc) - UNDER_WAY
        membership = project.get("_membership")
        limits = membership if is_restricted(membership) else None
        person_id = project["_user_id"] if mine else None

        kinds = ["work"] if limits else ["work", "data"]
        entities = [entity for one in kinds if kind in (None, one) for entity in ENTITIES[one]]
        entries, work = [], []
        if entities:
            entries = await HistoryRepository.entries(
                connection,
                project["id"],
                entities,
                limits,
                person_id,
                cursor and (cursor.at, cursor.entry_id),
                limit + 1,
            )
        if kind in (None, "annotations"):
            work = await ProjectHistoryService._work(
                connection, project["id"], limits, person_id, cursor, as_of, limit + 1, time_zone
            )

        # At the same moment entries come before work, as the cursor has it
        found = list(
            merge(
                ((row["created_at"], True, row) for row in entries),
                ((row["place"], False, row) for row in work),
                key=lambda one: one[:2],
                reverse=True,
            )
        )
        shown = found[:limit]
        next_page = None
        if len(found) > limit:
            at, is_entry, last = shown[-1]
            place = (
                {"entry_id": last["id"]}
                if is_entry
                else {"job_id": last["job_id"], "user_id": last["user_id"]}
            )
            recent = [
                row["id"]
                for at_, is_entry_, row in shown
                if not is_entry_ and at_ >= period_of(as_of)
            ]
            next_page = _Cursor(
                at=at, **place, as_of=as_of, shown=(cursor.shown if cursor else []) + recent
            ).encode()

        there = await HistoryRepository.still_there(
            connection, _things([row for _, is_entry, row in shown if is_entry])
        )
        reader = _Reader(project, there)
        return HistoryPage(
            entries=[
                reader.entry(row) if is_entry else reader.work(row) for _, is_entry, row in shown
            ],
            next=next_page,
        )

    @staticmethod
    async def _work(
        connection: AsyncConnection,
        project_id: int,
        membership: dict | None,
        person_id: UUID | None,
        cursor: _Cursor | None,
        as_of: datetime,
        limit: int,
        time_zone: ZoneInfo,
    ) -> list[dict]:
        began = await HistoryRepository.work_began(connection, project_id)
        if not began:
            return []
        first = began.astimezone(time_zone).date()
        now = datetime.now(timezone.utc)
        latest = min(cursor.at, now) if cursor else now
        # Where the day of that ends. What was done on a later day was shown already
        end = latest.astimezone(time_zone).date() + timedelta(days=1)
        before = None
        if cursor:
            is_work = cursor.job_id is not None
            before = (cursor.at, WorkPlace(cursor.job_id, cursor.user_id) if is_work else None)
        shown = set(cursor.shown) if cursor else set()
        found, start, days = [], end, DAYS
        while start > first and len(found) < limit:
            start = max(first, end - timedelta(days=days))
            dates = [start + timedelta(days=ahead) for ahead in range((end - start).days + 1)]
            rows = await HistoryRepository.work(
                connection,
                project_id,
                # In UTC, because Postgres does not have to know the time zone, and a day can have 23 or 25 hours
                [
                    datetime.combine(one, time(), time_zone).astimezone(timezone.utc)
                    for one in dates
                ],
                membership,
                person_id,
                before,
                as_of,
                period_of(as_of),
                limit + len(shown),
            )
            found = [{**row, "id": _work_id(row, dates[row["day"] - 1])} for row in rows]
            found = [row for row in found if row["id"] not in shown][:limit]
            days *= 8
        return found


def _things(rows: list[Mapping]) -> dict[str, set]:
    """What these entries are about, to ask whether it is still there."""
    things: dict[str, set] = {"task": set(), "job": set()}
    for row in rows:
        for kind in ("task", "job"):
            if row[f"{kind}_id"] is not None:
                things[kind].add(row[f"{kind}_id"])
        if row["entity_id"] is not None and row["entity_type"] not in ("task", "job"):
            things.setdefault(row["entity_type"], set()).add(row["entity_id"])
    return things


def _job(job_id: int | None) -> dict | None:
    return None if job_id is None else {"id": job_id, "number": job_id}


def _detail(stored: dict) -> dict:
    """What was stored with an entry, without what nobody reads here. Once anybody could store anything, so what is of another type is left out."""
    # Exports count their images under another name
    numbers = {"image_count": "count", "count": "count", "jobs": "jobs"}
    found = {
        key: stored[key] for key in ("from", "to", "reason") if isinstance(stored.get(key), str)
    }
    return found | {
        name: stored[key] for key, name in numbers.items() if isinstance(stored.get(key), int)
    }


class _Reader:
    """Who looks at the history, and what of it is still there."""

    def __init__(self, project: dict, there: set[tuple[str, str]]):
        self._user_id = project["_user_id"]
        self._sees_numbers = has_role(project["_user_role"], "maintainer")
        self._there = there

    def _exists(self, row: Mapping) -> bool:
        kind, place = row["entity_type"], None
        if row["action"] == "deleted":
            return False
        if row["entity_id"] is not None:
            return (kind, str(row["entity_id"])) in self._there
        # Several jobs at once, or images: where they are
        if row["job_id"] is not None:
            place = ("job", str(row["job_id"]))
        elif row["task_id"] is not None:
            place = ("task", str(row["task_id"]))
        return place is None or place in self._there

    def _actor(self, user_id: UUID | None, name: str | None) -> dict | None:
        return None if name is None else {"id": user_id, "name": name}

    def entry(self, row: Mapping) -> HistoryEntry:
        detail = _detail(row["new_data"] or {})
        is_system = row["actor_id"] is None and row["actor_name"] == SYSTEM
        return HistoryEntry(
            id=str(row["id"]),
            at=row["created_at"],
            kind="work" if row["entity_type"] in ENTITIES["work"] else "data",
            actor=self._actor(row["actor_id"], SYSTEM if is_system else row["actor"]),
            is_me=row["actor_id"] == self._user_id,
            entity=row["entity_type"],
            action=row["action"],
            name=row["entity_name"],
            task_id=row["task_id"],
            job=_job(row["job_id"]),
            exists=self._exists(row),
            detail=detail,
        )

    def work(self, row: Mapping) -> HistoryEntry:
        is_me = row["user_id"] == self._user_id
        return HistoryEntry(
            id=row["id"],
            at=row["at"],
            kind="annotations",
            actor=self._actor(row["user_id"], row["actor"]),
            is_me=is_me,
            entity="job",
            action="annotated",
            name=row["task_name"],
            task_id=row["task_id"],
            job=_job(row["job_id"]),
            exists=True,
            detail={},
            work={key: row[key] for key in ("created", "changed", "deleted")}
            if is_me or self._sees_numbers
            else None,
        )
