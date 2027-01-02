"""Pydantic schemas for Jobs."""

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.project import LabelResponse, ModelSettings


class JobCreate(BaseModel):
    """Schema for creating a job (usually auto-created via task chunking)."""

    sequence_number: int = Field(..., ge=0, description="Order within task")
    assignee_id: UUID | None = Field(None, description="Assigned annotator")


class JobUpdate(BaseModel):
    """Schema for updating a job."""

    assignee_id: UUID | None = None
    status: str | None = Field(
        None,
        description="Status: pending, assigned, in_progress, completed, review, approved, rejected",
    )


class JobApprove(BaseModel):
    """Schema for approving/rejecting a job."""

    is_approved: bool = Field(..., description="Approve or reject")
    rejection_reason: str | None = Field(None, description="Reason for rejection")


class JobAssigneeInfo(BaseModel):
    """User info for job assignee."""

    id: UUID
    email: str
    username: str
    full_name: str | None


class JobResponse(BaseModel):
    """Job response schema."""

    id: int
    task_id: int
    sequence_number: int
    assignee_id: UUID | None
    assignee: JobAssigneeInfo | None = None
    status: str
    is_archived: bool
    is_approved: bool
    approved_by: UUID | None
    approved_at: datetime | None
    rejection_reason: str | None
    version: int
    total_images: int
    annotated_images: int
    started_at: datetime | None
    completed_at: datetime | None
    created_at: datetime
    updated_at: datetime


class JobDetailResponse(JobResponse):
    """Job response with image count and project context for annotation mode."""

    image_count: int = 0
    project_id: int | None = None
    labels: list["LabelResponse"] = []
    allowed_model_ids: list[str] | None = None
    model_settings: dict[str, ModelSettings] = {}


class JobAssign(BaseModel):
    """Schema for assigning a job to a user."""

    assignee_id: UUID = Field(..., description="User ID to assign the job to")


class WorkPlace(BaseModel):
    """The task or project a job is in, as a list names it."""

    id: int
    name: str


class WorkItem(BaseModel):
    """A job with where it belongs."""

    job: JobResponse
    task: WorkPlace
    project: WorkPlace


class MyWork(BaseModel):
    """What waits for one person."""

    next: list[WorkItem] = Field(description="Open jobs assigned to the person, most urgent first")
    to_review: list[WorkItem] = Field(
        description="Finished jobs in the person's own projects that wait for a decision"
    )
    has_more_next: bool = Field(description="Whether `next` was cut off")
    has_more_to_review: bool = Field(description="Whether `to_review` was cut off")
