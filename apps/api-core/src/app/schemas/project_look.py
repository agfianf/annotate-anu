"""What the overview of a project says about its annotations. The web app has the same types in `overview-client.ts`."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

LookKind = Literal["twice", "large", "speck", "unsure", "empty", "bad_image"]


class LookJob(BaseModel):
    id: int
    number: int = Field(..., description="Its id, by which the whole app names a job")
    task_id: int
    task_name: str


class LookShape(BaseModel):
    box: tuple[float, float, float, float] = Field(
        ..., description="Left, top, width and height as parts of the image (0-1)"
    )
    label_id: UUID | None
    label_name: str | None
    color: str | None


class LookSample(BaseModel):
    image_id: UUID = Field(..., description="Of the image in its job")
    shared_image_id: UUID | None
    width: int | None
    height: int | None
    job: LookJob
    shapes: list[LookShape] = Field(
        ..., description="Two for `twice`, one for the others about objects, none about an image"
    )
    value: float | None = Field(
        ...,
        description="`twice`: how much they overlap (0-1). `large` and `speck`: times the usual size of the label. `unsure`: how sure the model was (0-1)",
    )
    detail: str | None = Field(..., description="`bad_image`: blurred, dark, bright or duplicate")


class LookedAt(BaseModel):
    """What was found of one kind."""

    kind: LookKind
    objects: int = Field(
        ..., description="Of `twice` the shapes that are too many. 0 for the kinds about images"
    )
    images: int = Field(..., description="A picture counts once for each job it is in")
    samples: list[LookSample]


class Look(BaseModel):
    state: Literal["never", "running", "ready", "failed"] = Field(
        ...,
        description="`never`: nobody looked yet and it has been asked for. `running`: what is here is from before",
    )
    looked_at: datetime | None
    kinds: list[LookedAt]


class LookImages(BaseModel):
    """The images of one kind, the worst first, in the form in which a set is made."""

    job_image_ids: list[UUID]
    shared_image_ids: list[UUID]
    matches: dict[UUID, list[UUID]] = Field(
        ...,
        description="The objects on each job image. Of `twice` only those that are too many, so that deleting them leaves one of each",
    )


class ObjectSize(BaseModel):
    """Side of a square as large as the object, in pixels: a tenth are smaller, half are smaller, a tenth are larger."""

    low: float
    middle: float
    high: float


class LabelObjects(BaseModel):
    id: UUID
    name: str
    color: str
    objects: int
    size: ObjectSize | None


class ObjectSources(BaseModel):
    people: int = 0
    model: int = 0
    imported: int = 0


class ObjectsOnImage(BaseModel):
    """How many images have from `from` up to and including `to` objects. `to` is null for the last one."""

    from_: int = Field(..., alias="from")
    to: int | None
    images: int


class LabelPair(BaseModel):
    labels: tuple[UUID, UUID]
    images: int


class ProjectObjects(BaseModel):
    labels: list[LabelObjects] = Field(..., description="Every label, the most used first")
    by_source: ObjectSources
    per_image: list[ObjectsOnImage]
    pairs: list[LabelPair]


class SinceVersion(BaseModel):
    new: int
    changed: int
    same: int
    gone: int


class VersionsNow(BaseModel):
    since: SinceVersion
    newest: int | None = Field(..., description="Number of the newest version")
    drawn_twice: int | None = Field(
        ...,
        description="Shapes that are too many on the approved images. Null as long as nobody looked",
    )
