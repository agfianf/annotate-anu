"""Pydantic schemas for who did what in a project. `apps/web/src/lib/history-client.ts` has the same."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

HistoryKind = Literal["work", "annotations", "data"]
Entity = Literal[
    "task", "job", "label", "images", "set", "version", "member", "project", "export", "import"
]
Action = Literal[
    "created",
    "renamed",
    "changed",
    "deleted",
    "archived",
    "restored",
    "assigned",
    "unassigned",
    "started",
    "sent",
    "approved",
    "returned",
    "added",
    "removed",
    "completed",
    "failed",
]


class HistoryActor(BaseModel):
    id: UUID | None = Field(None, description="Missing when it was the system")
    name: str


class HistoryJob(BaseModel):
    id: int
    number: int = Field(..., description="What people call it by: its id, as everywhere in the app")


class HistoryDetail(BaseModel):
    """What belongs to the action."""

    from_: str | None = Field(None, alias="from", description="Old name, role or assignee")
    to: str | None = Field(None, description="New name, role or assignee")
    reason: str | None = Field(None, description="Why a job was returned")
    count: int | None = Field(None, description="Images, or things of the entity that have no name")
    jobs: int | None = None


class HistoryWork(BaseModel):
    """Annotations that somebody made, changed and deleted on one day in one job."""

    created: int
    changed: int
    deleted: int


class HistoryEntry(BaseModel):
    id: str
    at: datetime = Field(..., description="Of work on annotations the last save")
    kind: HistoryKind
    actor: HistoryActor | None = Field(None, description="Null for a deleted account")
    is_me: bool
    entity: Entity
    action: str
    name: str | None = Field(
        None, description="Its name when it happened, for a job that of its task"
    )
    task_id: int | None
    job: HistoryJob | None
    exists: bool = Field(..., description="Whether it is still there")
    detail: HistoryDetail
    work: HistoryWork | None = Field(
        None, description="Only of `annotated`, and only for that person and for maintainers"
    )


class HistoryPage(BaseModel):
    entries: list[HistoryEntry]
    next: str | None = Field(None, description="`before` of the next page, null at the end")
