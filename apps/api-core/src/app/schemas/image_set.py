"""A set: a temporary list of job images out of any tasks and jobs of one project, to work on them together."""

from datetime import datetime, timedelta
from typing import Any, Literal, Self
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

from app.schemas.image import ImageResponse
from app.schemas.image_filters import FilterScope
from app.schemas.project import LabelResponse, ModelSettings

#: Images in one set, at most
MAX_SET_IMAGES = 2000
#: Objects that a set can be made from
MAX_SET_OBJECTS = 5000
#: Sets of one project, with those in the archive, unless a maintainer chose another number
MAX_SETS = 200
#: The list has no pages, and everybody in Explore reads it again every minute
MOST_SETS = 1000
#: After this long without anybody in it, a set counts as archived
UNUSED_FOR = timedelta(days=14)
#: Longer names are of filters with very many labels
MAX_WORDS = 2000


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
    model_settings: dict[str, ModelSettings] = {}
    total: int = Field(..., description="Job images that were found, also those above `limit`")
    skipped: SetSkipped


class SetLeftOut(BaseModel):
    """Images that somebody wanted in the set and that are not in it."""

    without_job: int = 0
    over_limit: int = 0


class SetInfo(BaseModel):
    """A stored set without its images."""

    id: UUID
    project_id: int
    name: str
    image_count: int = Field(
        ..., description="As many as were put in, also those deleted from the project since"
    )
    added_count: int = Field(..., description="How many of them came after it was made")
    opened_count: int = Field(..., description="How many the caller had on the screen")
    made_by: str | None = Field(None, description="Name of who made it")
    is_mine: bool
    can_manage: bool = Field(
        ...,
        description="Whether the caller may archive, bring back and delete it: who made it, or a maintainer or more",
    )
    created_at: datetime
    changed_at: datetime = Field(..., description="When its images or matches last became others")
    kept_until: datetime | None = Field(
        None, description="When it goes to the archive if nobody opens it. Null in the archive"
    )
    archived_at: datetime | None = None


class SetLimit(BaseModel):
    limit: int = Field(
        ...,
        ge=1,
        le=MOST_SETS,
        description="How many sets the project can have, with those in the archive. Below the number there is, no set is deleted and no new one can be made",
    )


class SetList(SetLimit):
    sets: list[SetInfo] = Field(..., description="The newest first, with those in the archive")
    can_change_limit: bool = Field(..., description="Whether the caller is a maintainer or more")


class SetsDelete(BaseModel):
    set_ids: list[UUID] = Field(..., min_length=1, max_length=MOST_SETS)


class SetsDeleted(BaseModel):
    deleted: int = Field(..., description="Without those that were gone already")


class StoredSetImage(SetImage):
    why: str = Field(default="", description="What the matches have in common, in words")


class SetContent(ResolvedSet):
    """A stored set with its images in their order."""

    images: list[StoredSetImage]
    set: SetInfo
    explore: dict[str, Any] = Field(..., description="Address of Explore it was made from")
    opened: list[UUID] = Field(..., description="Images of it that the caller had on the screen")
    left_out: SetLeftOut


class SetAdd(BaseModel):
    request: SetRequest
    why: str = Field(default="", max_length=MAX_WORDS, description="The filters in words")


class SetCreate(SetAdd):
    name: str = Field(..., min_length=1, max_length=MAX_WORDS)
    explore: dict[str, Any] = Field(default_factory=dict, max_length=50)
    matches: dict[UUID, list[UUID]] = Field(
        default_factory=dict,
        max_length=MAX_SET_IMAGES,
        description="With `job_image_ids`, the objects to select on each of these images",
    )


class SetAdded(BaseModel):
    """What an addition did."""

    set: SetInfo
    addition_id: int | None = Field(None, description="To take it back. Null when nothing is new")
    images: int = Field(..., description="How many images are new in the set")
    objects: int = Field(..., description="How many objects are newly marked on images in it")
    known: int = Field(..., description="How many of the images were in it already")
    first_image_id: UUID | None = Field(
        None, description="The first new image, or else the first that was asked for"
    )
    left_out: SetLeftOut


class SetUpdate(BaseModel):
    is_archived: bool


class SetOpened(BaseModel):
    image_ids: list[UUID] = Field(..., min_length=1, max_length=MAX_SET_IMAGES)
