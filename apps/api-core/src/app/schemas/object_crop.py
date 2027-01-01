"""What Explore shows of single objects: each box and polygon as a small picture of its own."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


class ExploreObject(BaseModel):
    """One box or polygon. Its picture comes from `/explore/crops`, which wants `<kind>:<id>:<crop>`."""

    kind: Literal["box", "polygon"]
    id: UUID
    image_id: UUID = Field(description="The shared image it is on")
    filename: str
    label_id: UUID | None
    label_name: str | None
    label_color: str
    confidence: float | None
    width: int | None = Field(
        description="Of the object in pixels; null when the image's size is unknown"
    )
    height: int | None
    frame: tuple[float, float, float, float] = Field(
        description="What its picture shows of the image: left, top, right and bottom as shares"
    )
    outline: list[tuple[float, float]] = Field(
        description="The corners of the object in percent of its picture, which shows a little of what is around it"
    )
    crop_width: int | None = Field(description="What the picture shows, in pixels of the image")
    crop_height: int | None
    crop: str = Field(description="Another one as soon as the picture would be another one")


class ExploreObjectsResponse(BaseModel):
    """One page of objects, in the order of the gallery."""

    objects: list[ExploreObject]
    total: int = Field(description="Of all pages")
    image_total: int = Field(description="How many images those are on")
    page: int
    page_size: int
