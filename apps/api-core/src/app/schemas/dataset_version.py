"""Schemas for frozen versions of a project's dataset."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.schemas.image_filters import FilterScope
from app.schemas.preview import PreviewPicture

Which = Literal["approved", "completed", "all", "chosen"]
Group = Literal["new", "changed", "gone"]
Kind = Literal["relabelled", "added", "removed", "moved", "details", "split", "file"]
Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]


class VersionRules(BaseModel):
    """What goes into a version."""

    which: Which = Field(
        "approved",
        description="Images of approved jobs, of completed ones too, of every job, or those a filter of Explore finds",
    )
    scope: FilterScope | None = Field(None, description="For `chosen`")
    label_ids: list[UUID] | None = Field(
        None, min_length=1, max_length=5000, description="Only these labels; all when left out"
    )
    duplicates: Literal["last", "leave_out"] = Field(
        "last",
        description="A picture that is in several jobs: with the labels of the job approved last, or not at all",
    )

    @model_validator(mode="after")
    def complete(self):
        if self.which == "chosen" and self.scope is None:
            raise ValueError("Say which images")
        return self


class VersionLabel(BaseModel):
    id: UUID
    name: str
    color: str | None
    count: int


class JobsLeftOut(BaseModel):
    images: int = 0
    jobs: int = 0
    tasks: list[str] = Field(default_factory=list, description="The first names")
    task_count: int = 0


class FilesNamed(BaseModel):
    count: int = 0
    files: list[str] = Field(default_factory=list, description="The first of them")


class VersionPreview(BaseModel):
    """What a version would hold."""

    number: int = Field(description="The number it would get, if nobody else is quicker")
    is_freezing: bool = Field(description="Another version is being made, so this one has to wait")
    choices: dict[str, int] = Field(description="How many images each plain choice comes to")
    images: int
    labels: list[VersionLabel]
    splits: dict[str, int]
    duplicates: int = Field(description="Pictures that are in more than one job")
    unapproved: JobsLeftOut
    unfinished: JobsLeftOut
    in_no_task: int
    suggestions: int = Field(description="Open suggestions on these images")
    missing: FilesNamed
    previous_number: int | None
    previous_labels: list[VersionLabel]


class ChangeRequest(VersionRules):
    group: Group | None = Field(None, description="Only these images; some of each when left out")
    limit: int = Field(8, ge=1, le=60)
    offset: int = Field(0, ge=0)


class GroupCounts(BaseModel):
    new: int
    changed: int
    gone: int
    same: int


class ChangedPicture(PreviewPicture):
    group: Group
    kinds: dict[Kind, int] = Field(default_factory=dict, description="What changed on it")


class ChangePreview(BaseModel):
    """How the images of a choice differ from the newest version."""

    number: int | None = Field(description="The version compared with; none when it is the first")
    counts: GroupCounts
    pictures: list[ChangedPicture]


class VersionCreate(VersionRules):
    note: Note = ""


class VersionEdit(BaseModel):
    note: Note


class BucketCopy(BaseModel):
    connection_id: UUID
    bucket: str | None = Field(description="Empty when you may not see that connection")
    key: str
    sent_at: datetime


class VersionChanges(GroupCounts):
    number: int = Field(description="The version compared with")


class DatasetVersion(BaseModel):
    id: UUID
    number: int
    state: Literal["freezing", "frozen", "failed"]
    error: str | None
    note: str
    which: Which
    label_filter: int | None = Field(description="How many labels it was limited to")
    duplicates: Literal["last", "leave_out"]
    images: int
    labels: list[VersionLabel]
    label_count: int
    kinds: dict[str, int] = Field(description="Number of outlines, boxes and tags")
    splits: dict[str, int]
    size_bytes: int
    checksum: str | None
    changes: VersionChanges | None
    missing: FilesNamed
    files_done: int
    files_total: int
    is_checking: bool
    files_checked_at: datetime | None
    file_problems: FilesNamed
    download_count: int
    last_downloaded_at: datetime | None
    created_by: str | None
    created_at: datetime
    frozen_at: datetime | None


class VersionDetails(BaseModel):
    buckets: list[BucketCopy]


class Person(BaseModel):
    id: UUID
    name: str


class DatasetVersions(BaseModel):
    versions: list[DatasetVersion]
    total: int
    newest: int | None = Field(description="Number of the newest frozen version")
    people: list[Person]


class DownloadRequest(BaseModel):
    content: Literal["outlines", "boxes", "tags"]
    format: Literal["yolo", "coco", "csv"]
    with_images: bool = False
    connection_id: UUID | None = Field(None, description="Send it to this bucket as well")

    @model_validator(mode="after")
    def fits(self):
        if (self.content == "tags") != (self.format == "csv"):
            raise ValueError("Tags come as CSV, outlines and boxes as YOLO or COCO")
        return self


class VersionDownload(BaseModel):
    id: UUID
    status: Literal["pending", "processing", "completed", "failed"]
    error: str | None
    size_bytes: int | None
    key: str | None = Field(description="Where in the bucket it lies")


class ComparedLabel(BaseModel):
    id: UUID
    name: str
    color: str | None
    before: int
    after: int


class VersionShort(BaseModel):
    id: UUID
    number: int
    frozen_at: datetime


class Comparison(BaseModel):
    before: VersionShort
    after: VersionShort
    counts: GroupCounts
    labels: list[ComparedLabel]
    kinds: dict[Kind, int] = Field(description="What changed on the changed images, all together")


class ComparedImage(PreviewPicture):
    changes: int = Field(description="How many labels differ; the number of labels for a new image")


class ComparedImages(BaseModel):
    images: list[ComparedImage]
    total: int


class Shape(BaseModel):
    """A label of a version, coordinates in shares of the image."""

    label: UUID
    kind: Literal["outline", "box", "tag"]
    box: list[float | None] | None = None
    polygon: list[list[float]] | None = None


class Change(BaseModel):
    kind: Kind
    before: Shape | None
    after: Shape | None


class Side(BaseModel):
    """The image in one of the two versions."""

    split: str
    task_name: str
    shapes: list[Shape] = Field(description="Labels that are the same in both")


class ImageComparison(BaseModel):
    id: UUID
    filename: str
    file_path: str
    width: int | None
    height: int | None
    thumbnail_url: str
    before: Side | None
    after: Side | None
    changes: list[Change]
