"""Pydantic schemas for Projects, Labels, and Project Members."""

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field


# ============================================================================
# Label Schemas
# ============================================================================
class LabelCreate(BaseModel):
    """Schema for creating a label."""

    name: str = Field(..., max_length=255, description="Label name")
    color: str = Field(default="#FF0000", pattern=r"^#[0-9A-Fa-f]{6}$", description="Hex color")
    parent_id: UUID | None = Field(None, description="Parent label for hierarchy")
    hotkey: str | None = Field(None, max_length=1, description="Keyboard shortcut")
    applicable_types: list[str] = Field(
        default=["classification", "detection", "segmentation"],
        description="Annotation types this label applies to",
    )
    attributes_schema: list[dict] | None = Field(
        None, description="Per-annotation attribute schema"
    )


class LabelUpdate(BaseModel):
    """Schema for updating a label."""

    name: str | None = Field(None, max_length=255)
    color: str | None = Field(None, pattern=r"^#[0-9A-Fa-f]{6}$")
    parent_id: UUID | None = None
    hotkey: str | None = None
    applicable_types: list[str] | None = None
    attributes_schema: list[dict] | None = None


class LabelResponse(BaseModel):
    """Label response schema."""

    id: UUID
    project_id: int
    name: str
    color: str
    parent_id: UUID | None
    hotkey: str | None
    applicable_types: list[str]
    attributes_schema: list[dict] | None
    created_at: datetime


# ============================================================================
# Project Member Schemas
# ============================================================================
class ProjectMemberCreate(BaseModel):
    """Schema for adding a project member."""

    user_id: UUID = Field(..., description="User to add")
    role: str = Field(default="annotator", description="Role: owner, maintainer, annotator, viewer")
    allowed_task_ids: list[int] | None = Field(None, description="Restrict to specific tasks")
    allowed_job_ids: list[int] | None = Field(None, description="Restrict to specific jobs")


class ProjectMemberUpdate(BaseModel):
    """Schema for updating a project member."""

    role: str | None = None
    allowed_task_ids: list[int] | None = None
    allowed_job_ids: list[int] | None = None


class MemberUserInfo(BaseModel):
    """Minimal user info for member listings."""

    email: str
    username: str
    full_name: str | None


class ProjectMemberResponse(BaseModel):
    """Project member response schema."""

    id: UUID
    project_id: int
    user_id: UUID
    role: str
    allowed_task_ids: list[int] | None
    allowed_job_ids: list[int] | None
    created_at: datetime
    updated_at: datetime
    user: MemberUserInfo | None = None


# ============================================================================
# Project Schemas
# ============================================================================
MOST_TAGS = 10
LONGEST_TAG = 40


def _tidy_tags(tags: list[str]) -> list[str]:
    """Without spaces around them, empty ones and repeats. "Night" and "night" are the same tag, and the first one stays."""
    tidy: dict[str, str] = {}
    for tag in tags:
        if name := " ".join(tag.split()):
            tidy.setdefault(name.casefold(), name)
    if len(tidy) > MOST_TAGS:
        raise ValueError(f"A project has at most {MOST_TAGS} tags")
    if any(len(name) > LONGEST_TAG for name in tidy.values()):
        raise ValueError(f"A tag has at most {LONGEST_TAG} characters")
    return list(tidy.values())


ProjectTags = Annotated[list[str], AfterValidator(_tidy_tags)]


class ModelSettings(BaseModel):
    """How one model is used in a project, by everybody in it. What is not there was never set, and each tool has a start of its own for it."""

    model_config = ConfigDict(extra="forbid")

    percent: Annotated[int, Field(ge=1, le=100)] | None = Field(
        None, description="How sure the model must be, in whole percent"
    )
    shape: Literal["polygon", "bbox"] | None = Field(
        None, description="What becomes of an object. A model that gives only boxes draws boxes"
    )
    mask_percent: Annotated[int, Field(ge=0, le=100)] | None = Field(
        None, description="For outlines: which pixels belong to the object"
    )
    tolerance: Annotated[float, Field(ge=0, le=10)] | None = Field(
        None,
        description="For outlines: how many pixels a line may move to save points. 0 keeps all",
    )
    classes: (
        Annotated[
            dict[Annotated[str, Field(min_length=1, max_length=200)], UUID | None],
            Field(max_length=10_000),
        ]
        | None
    ) = Field(
        None,
        description="The label of a class of the model; null leaves the class out. One that is not named here gets the label of the same name, if there is one",
    )
    question: UUID | None = Field(
        None,
        description="For a model that sorts whole images: the tag category it answers. Without one its answers are shown and not kept",
    )
    answers: (
        Annotated[
            dict[Annotated[str, Field(min_length=1, max_length=200)], UUID | None],
            Field(max_length=10_000),
        ]
        | None
    ) = Field(
        None,
        description="The tag of a class, one of the category in `question`; null leaves the class out. One that is not named here gets the tag of the same name, if there is one",
    )


ModelId = Annotated[str, Field(min_length=1, max_length=64)]


class ProjectCreate(BaseModel):
    """Schema for creating a project."""

    name: str = Field(..., max_length=255, description="Project name")
    slug: str = Field(
        ..., max_length=255, pattern=r"^[a-z0-9-]+$", description="URL-safe identifier"
    )
    description: str | None = Field(None, description="Project description")
    readme: str | None = Field(None, description="Markdown readme")
    annotation_types: list[str] = Field(
        default=["classification"],
        description="Enabled annotation types",
    )
    allowed_model_ids: list[str] | None = Field(
        None,
        description="Allowed BYOM model IDs (null = all models)",
    )
    tags: ProjectTags = Field(default=[], description="Words to find the project by")


class ProjectUpdate(BaseModel):
    """Schema for updating a project."""

    name: str | None = Field(None, max_length=255)
    description: str | None = None
    readme: str | None = None
    annotation_types: list[str] | None = None
    is_archived: bool | None = None
    allowed_model_ids: list[str] | None = None
    model_settings: Annotated[dict[ModelId, ModelSettings | None], Field(max_length=500)] | None = (
        Field(
            None,
            description="Only what is given changes: null clears one setting, or everything about a model",
        )
    )
    tags: ProjectTags | None = None


class ProjectResponse(BaseModel):
    """Project response schema."""

    id: int
    name: str
    slug: str
    description: str | None
    readme: str | None
    annotation_types: list[str]
    owner_id: UUID
    storage_prefix: str | None
    is_archived: bool
    allowed_model_ids: list[str] | None
    tags: list[str]
    created_at: datetime
    updated_at: datetime


class LabelName(BaseModel):
    """What a label looks like in a list."""

    id: UUID
    name: str
    color: str


class PersonName(BaseModel):
    """A person by the name to show."""

    id: UUID
    name: str


class ProjectOverview(BaseModel):
    """What a list of projects shows of one besides its name."""

    project_id: int
    task_count: int = Field(..., description="Tasks that are not archived")
    total_images: int = Field(..., description="Images in those tasks")
    annotated_images: int = Field(..., description="Annotated images in those tasks")
    changed_at: datetime = Field(
        ...,
        description="Last change to the project, those tasks or their jobs, annotating included",
    )
    labels: list[LabelName] = Field(..., description="By name")
    member_count: int
    members: list[PersonName] = Field(
        ..., description="The owner, then the first to join, at most four"
    )
    can_manage: bool = Field(
        ..., description="Whether the caller may change the project, such as its tags"
    )


class DailyAnnotations(BaseModel):
    """How many annotations were made on one day."""

    date: date
    mine: int = Field(
        ..., description="Made by the caller, or in a job of theirs by nobody knows whom"
    )
    others: int = Field(..., description="All the others")


class ExamplePicture(BaseModel):
    """The picture an example is on."""

    id: UUID = Field(..., description="The picture in the shared pool")
    filename: str
    width: int | None
    height: int | None
    thumbnail_url: str = Field(..., description="Relative to the API")


class ExampleBox(BaseModel):
    """Where a shape is, with normalized coordinates."""

    x_min: float
    y_min: float
    x_max: float
    y_max: float


class LabelExample(BaseModel):
    """One shape with a label, to show what the label looks like."""

    picture: ExamplePicture
    box: ExampleBox
    points: list[tuple[float, float]] | None = Field(
        ..., description="The outline with normalized coordinates, null for a box"
    )


class LabelOverview(BaseModel):
    """How a label is used in the jobs the caller may open."""

    label_id: UUID
    image_count: int = Field(..., description="Different pictures with a box or an outline of it")
    annotation_count: int = Field(..., description="Boxes and outlines with it")
    examples: list[LabelExample] = Field(
        ..., description="Its largest shapes, each on another picture"
    )


class OpenJob(BaseModel):
    """A job that waits for the person it is assigned to."""

    id: int
    task_id: int
    task_name: str
    sequence_number: int
    status: str
    total_images: int
    annotated_images: int


class MemberOverview(BaseModel):
    """The open jobs of a member, as far as the caller may open them."""

    user_id: UUID
    open_job_count: int
    total_images: int = Field(..., description="Images in all of the open jobs")
    annotated_images: int = Field(..., description="Annotated images in all of the open jobs")
    jobs: list[OpenJob] = Field(..., description="At most 20, those that were begun first")


class ProjectDetailResponse(ProjectResponse):
    """Project response with labels and member count."""

    model_settings: dict[str, ModelSettings] = {}
    labels: list[LabelResponse] = []
    member_count: int = 0
    task_count: int = 0
    user_role: str = "viewer"  # User's role in this project: owner, maintainer, annotator, viewer
