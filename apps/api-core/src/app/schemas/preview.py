"""Pydantic schemas for the pictures that lists show of a project, task or job."""

from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.image_filters import AnnotationSummaryWithTruncation


class PreviewPicture(BaseModel):
    """One picture of a project, task or job, with the outlines to draw on it."""

    id: UUID = Field(..., description="The picture in the shared pool")
    filename: str
    width: int | None
    height: int | None
    thumbnail_url: str | None = Field(..., description="Relative to the API")
    annotation_summary: AnnotationSummaryWithTruncation | None = Field(
        ...,
        description="Its annotations in this project: exact counts, and the largest shapes with normalized coordinates",
    )
