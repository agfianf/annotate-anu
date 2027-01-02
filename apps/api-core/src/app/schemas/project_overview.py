"""What the overview of a project reads and saves. The types of the web app are in `apps/web/src/lib/overview-client.ts`."""

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints, field_validator

from app.schemas.project import PersonName

MAX_PANELS = 40
MAX_NOTE_LENGTH = 5000

SaveFor = Literal["me", "annotators", "maintainers", "viewers", "everybody"]


class BoardPanel(BaseModel):
    """A panel on a board. The app decides which ids there are, so one that is unknown here is no mistake."""

    id: Annotated[str, StringConstraints(pattern=r"^[a-z0-9_-]{1,64}$")]
    span: int = Field(..., ge=3, le=12, description="Width in twelfths of the sheet")
    filter_id: UUID | None = Field(
        default=None,
        exclude_if=lambda value: value is None,
        description="Of a filter from Explore: which one. It may have been deleted since",
    )


class BoardSave(BaseModel):
    panels: list[BoardPanel] = Field(..., max_length=MAX_PANELS)
    save_for: SaveFor = "me"

    @field_validator("panels")
    @classmethod
    def _each_once(cls, panels: list[BoardPanel]) -> list[BoardPanel]:
        if len({panel.id for panel in panels}) < len(panels):
            raise ValueError("a panel can be on a board only once")
        return panels


class Board(BaseModel):
    panels: list[BoardPanel] | None = Field(
        ..., description="Null when neither the user nor a maintainer saved one"
    )
    is_own: bool


class Note(BaseModel):
    # Postgres cannot store the character 0
    body: str = Field(..., max_length=MAX_NOTE_LENGTH, pattern=r"^[^\x00]*$")


class OverviewJob(BaseModel):
    id: int
    number: int = Field(..., description="What the app calls it, which is its id")
    status: str
    total_images: int
    annotated_images: int
    assignee: PersonName | None
    rejection_reason: str | None
    completed_at: datetime | None
    updated_at: datetime
    worked_at: datetime | None = Field(
        ..., description="When somebody last saved annotations in it"
    )
    worked_by: PersonName | None


class OverviewTask(BaseModel):
    id: int
    name: str
    total_images: int
    annotated_images: int
    jobs: list[OverviewJob]


class OverviewJobs(BaseModel):
    tasks: list[OverviewTask]


class LastJob(BaseModel):
    id: int
    number: int
    task_id: int
    task_name: str


class PersonAtWork(PersonName):
    role: str
    is_me: bool
    is_now: bool = Field(..., description="Saved annotations within the last ten minutes")
    last_at: datetime | None
    last_job: LastJob | None
    days: list[int] = Field(..., description="Objects by day, the last one is today")


class PeopleAtWork(BaseModel):
    people: list[PersonAtWork]


class ObjectsByDay(BaseModel):
    days: list[date]
    mine: list[int]
    all: list[int]


class PaceWeek(BaseModel):
    start: date
    images: int = Field(..., description="Annotated in all at the end of the week")
    by_people: int = Field(..., description="Annotated in this week and not imported")


class Pace(BaseModel):
    total_images: int
    annotated_images: int
    weeks: list[PaceWeek]
