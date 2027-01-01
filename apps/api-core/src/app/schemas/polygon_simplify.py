"""Taking points out of many polygons at once, and putting them back."""

from datetime import datetime
from typing import Annotated, Self
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

from app.schemas.image_set import MAX_SET_IMAGES

#: How far an outline may move, as a share of the diagonal of its box
Tolerance = Annotated[float, Field(gt=0, le=0.05, allow_inf_nan=False)]


class PolygonScope(BaseModel):
    """Which polygons of the project. Without any of the three, all of them."""

    task_ids: list[int] | None = Field(default=None, min_length=1, max_length=1000)
    job_ids: list[int] | None = Field(default=None, min_length=1, max_length=1000)
    job_image_ids: list[UUID] | None = Field(
        default=None, min_length=1, max_length=MAX_SET_IMAGES, description="The images of a set"
    )
    include_approved: bool = Field(
        default=False,
        description="Approved jobs too, for those who may approve. They are left out otherwise, so that accepted work does not change unseen",
    )

    @model_validator(mode="after")
    def _at_most_one(self) -> Self:
        if sum(x is not None for x in (self.task_ids, self.job_ids, self.job_image_ids)) > 1:
            raise ValueError("Provide at most one of task_ids, job_ids and job_image_ids")
        return self


class SimplifyPreviewRequest(PolygonScope):
    tolerances: list[Tolerance] = Field(..., min_length=1, max_length=5)


class SimplifyLevel(BaseModel):
    """What one tolerance would do."""

    tolerance: float
    polygons: int = Field(description="Polygons that would have fewer points")
    points: int = Field(description="Points of all polygons afterwards")


class SimplifyExample(BaseModel):
    """One polygon before and after, in pixels from the top left of its box."""

    id: UUID
    label_id: UUID
    width: float
    height: float
    before: list[tuple[float, float]]
    after: list[list[tuple[float, float]]] = Field(description="One outline for each tolerance")


class SimplifyRun(BaseModel):
    """An earlier run of this user that can be undone."""

    run_id: UUID
    created_at: datetime
    polygons: int


class SimplifyPreview(BaseModel):
    images: int
    polygons: int
    points: int
    levels: list[SimplifyLevel]
    is_estimate: bool = Field(
        description="The levels were worked out from a part of the polygons, because there are many"
    )
    approved_jobs: int = Field(description="Approved jobs with polygons among them")
    may_include_approved: bool
    examples: list[SimplifyExample]
    last_run: SimplifyRun | None


class SimplifyRequest(PolygonScope):
    run_id: UUID = Field(description="Chosen by the caller, and the same for every part of one run")
    tolerance: Tolerance
    after: UUID | None = Field(default=None, description="`next` of the part before")


class SimplifyPart(BaseModel):
    """What one request did, or had done already when it is sent again. A large scope takes several."""

    image_ids: list[UUID] = Field(description="Job images with a polygon that changed")
    polygons: int
    seen: int = Field(description="Polygons that were looked at")
    points_before: int = Field(description="Of the polygons that changed")
    points_after: int
    next: UUID | None = Field(description="Send it as `after` to go on. Null when it is done")


class SimplifyUndoRequest(BaseModel):
    run_id: UUID


class SimplifyUndone(BaseModel):
    """What one request put back."""

    image_ids: list[UUID]
    restored: int
    changed_since: int = Field(description="Polygons that somebody edited since, which stay")
    left_approved: int = Field(
        description="Polygons in jobs that were approved since, which the caller may not change. Only with the last part"
    )
    is_done: bool
