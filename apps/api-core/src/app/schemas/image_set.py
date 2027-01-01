"""A set: a temporary list of job images out of any tasks and jobs of one project, to work on them together. Nothing about it is stored here."""

from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

from app.schemas.image import ImageResponse
from app.schemas.image_filters import FilterScope
from app.schemas.project import LabelResponse

#: Images in one set, at most
MAX_SET_IMAGES = 2000
#: Objects that a set can be made from
MAX_SET_OBJECTS = 5000


class ObjectId(BaseModel):
    kind: Literal["box", "polygon"]
    id: UUID


class SetRequest(BaseModel):
    """What the set is made from. Exactly one of the three."""

    scope: FilterScope | None = Field(
        default=None,
        description="Every image of the gallery with these filters, minus `excluded_image_ids`. These are ids of shared images, as in the gallery",
    )
    object_ids: list[ObjectId] | None = Field(
        default=None,
        min_length=1,
        max_length=MAX_SET_OBJECTS,
        description="The images these boxes and polygons are on",
    )
    job_image_ids: list[UUID] | None = Field(
        default=None,
        min_length=1,
        max_length=MAX_SET_IMAGES,
        description="The images of a set that was saved",
    )
    limit: int = Field(default=MAX_SET_IMAGES, ge=1, le=MAX_SET_IMAGES)

    @model_validator(mode="after")
    def _exactly_one_source(self) -> Self:
        given = [self.scope, self.object_ids, self.job_image_ids]
        if sum(source is not None for source in given) != 1:
            raise ValueError("Provide exactly one of scope, object_ids and job_image_ids")
        return self


class SetImage(ImageResponse):
    """An image as in the list of its job. A picture that is in two jobs is there twice."""

    matches: list[UUID] = Field(
        default_factory=list,
        description="The boxes and polygons on it that meet the filters about objects, or that were chosen. Empty when nothing was asked of objects",
    )


class SetJob(BaseModel):
    """A job that images of the set are in."""

    id: int
    sequence_number: int
    status: str
    is_archived: bool
    task_id: int
    task_name: str
    can_edit: bool = Field(
        ...,
        description="Whether the caller may change annotations in it: as an annotator or more, and when it is approved only as a maintainer or more",
    )


class SetSkipped(BaseModel):
    """What is not in the set."""

    without_job: int = Field(0, description="Images the filters find that are in no job")
    gone: int = Field(
        0, description="Ids of the request that are not in the project, or not any more"
    )


class ResolvedSet(BaseModel):
    """The images in the order of the gallery, then of their jobs, with what the annotation page needs to know."""

    images: list[SetImage]
    jobs: list[SetJob]
    labels: list[LabelResponse]
    allowed_model_ids: list[str] | None = None
    total: int = Field(..., description="Job images that were found, also those above `limit`")
    skipped: SetSkipped
