"""Schemas for models that look at many images on the server."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.schemas.image_filters import FilterScope

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Percent = Annotated[int, Field(ge=1, le=100, description="Confidence in whole percent")]


def plain(name: str) -> str:
    """A name as it is compared: neither capitals nor spaces around it make a difference."""
    return name.strip().lower()


class ImageChoice(BaseModel):
    """Which images of the project a model looks at. Images in no task and those of approved jobs are always left out."""

    which: Literal["unlabelled", "all", "tasks", "chosen"]
    task_ids: list[int] | None = Field(None, max_length=10_000, description="For `tasks`")
    scope: FilterScope | None = Field(
        None, description="For `chosen`: a filter as in Explore, looked up when the run starts"
    )

    @model_validator(mode="after")
    def complete(self):
        if self.which == "tasks" and not self.task_ids:
            raise ValueError("Choose at least one task")
        if self.which == "chosen" and self.scope is None:
            raise ValueError("Say which images")
        return self


class SelectionRequest(BaseModel):
    images: ImageChoice
    seed: str = Field("", max_length=40, description="Another one gives other samples")


class SamplePicture(BaseModel):
    """One of the images, to try the model on."""

    id: UUID = Field(description="The image of the job")
    filename: str
    width: int | None
    height: int | None
    thumbnail_url: str | None


class SelectionResponse(BaseModel):
    """What a choice of images comes to."""

    count: int = Field(description="Images the model would look at")
    in_no_task: int = Field(description="Left out, because suggestions belong to a job")
    in_approved_jobs: int = Field(description="Left out, because nobody changes those any more")
    samples: list[SamplePicture]


class TryRequest(BaseModel):
    """Ask a model about one image without keeping anything."""

    model_config = ConfigDict(protected_namespaces=())

    model_id: str = Field(..., min_length=1, max_length=64)
    names: list[Name] = Field(..., min_length=1, max_length=2000)
    image_id: UUID
    percent: Percent = 30


class FoundShape(BaseModel):
    """An object a model found, in shares of the image."""

    name: str
    confidence: float | None
    x_min: float
    y_min: float
    x_max: float
    y_max: float
    polygon: list[tuple[float, float]] | None


class TryResponse(BaseModel):
    shapes: list[FoundShape]
    took_ms: int


class NamedLabel(BaseModel):
    """What to look for, or a class of the model, and the label it gets."""

    name: Name
    label_id: UUID


class AutoLabelStart(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    model_id: str = Field(..., min_length=1, max_length=64)
    names: list[NamedLabel] = Field(..., min_length=1, max_length=2000)
    images: ImageChoice
    percent: Percent = 80

    @model_validator(mode="after")
    def each_name_once(self):
        if len({plain(item.name) for item in self.names}) < len(self.names):
            raise ValueError("A name can only be there once")
        return self


class ContinueRequest(BaseModel):
    retry_failed: bool = Field(
        False, description="Look again at the images that could not be read or answered"
    )


class RunCounts(BaseModel):
    total: int
    done: int
    failed: int


class AutoLabelRun(BaseModel):
    """A run as the list shows it."""

    model_config = ConfigDict(protected_namespaces=())

    id: UUID
    name: str
    model_id: str
    model_name: str
    status: Literal["waiting", "running", "done", "stopped", "failed"]
    error: str | None
    ahead: int | None = Field(description="While it waits: how many runs come first")
    images: RunCounts
    seconds_left: int | None = Field(
        description="While it works, going by how long the images took so far"
    )
    suggested: int
    known: int = Field(description="Found again, and so not suggested once more")
    percent: int
    names: list[NamedLabel]
    which: Literal["unlabelled", "all", "tasks", "chosen"]
    task_count: int = Field(description="For `tasks`: how many were chosen")
    created_by: str | None
    stopped_by: str | None
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None


class Person(BaseModel):
    id: UUID
    name: str


class AutoLabelRuns(BaseModel):
    active: list[AutoLabelRun] = Field(description="Those that work or wait, in their order")
    earlier: list[AutoLabelRun] = Field(description="The rest, the newest first")
    total_earlier: int
    models: list[str] = Field(description="The names of all models that ever ran here")
    people: list[Person] = Field(description="Everybody who ever started a run here")


class LabelOutcome(BaseModel):
    """What became of the suggestions with one label."""

    label_id: UUID
    name: str
    color: str
    suggested: int
    decided: int
    right: int = Field(description="Decided on, and the label was the one suggested")


class JobToReview(BaseModel):
    job_id: int
    sequence_number: int
    task_name: str
    open: int
    image_id: UUID = Field(description="Its first image with an open suggestion")


class FailedImage(BaseModel):
    filename: str
    error: str | None


class AutoLabelDetails(BaseModel):
    """What came of a run so far."""

    accepted: int
    corrected: int
    rejected: int
    open: int
    right: int
    labels: list[LabelOutcome]
    jobs: list[JobToReview] = Field(description="Those with the most open suggestions")
    job_count: int
    failures: list[FailedImage] = Field(description="The first ones")
    choice: ImageChoice = Field(description="As it was asked for, to do the same again")


class RemovedSuggestions(BaseModel):
    removed: int
