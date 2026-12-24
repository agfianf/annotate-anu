"""What Moondream answers. Positions are shares of the upright image, from 0 to 1."""

from pydantic import BaseModel, Field, FiniteFloat


class MoondreamBox(BaseModel):
    """Bounding box of an object."""

    x_min: FiniteFloat = Field(..., description="Left edge (0-1)")
    y_min: FiniteFloat = Field(..., description="Top edge (0-1)")
    x_max: FiniteFloat = Field(..., description="Right edge (0-1)")
    y_max: FiniteFloat = Field(..., description="Bottom edge (0-1)")


class MoondreamPoint(BaseModel):
    """Centre of an object."""

    x: FiniteFloat = Field(..., description="Position from the left (0-1)")
    y: FiniteFloat = Field(..., description="Position from the top (0-1)")


class DetectData(BaseModel):
    """Every object that was found."""

    objects: list[MoondreamBox] = Field(..., description="Boxes of the objects")


class SegmentData(BaseModel):
    """The outline of one object."""

    path: str = Field(
        default="", description="SVG path in shares of the box; empty if nothing was found"
    )
    bbox: MoondreamBox | None = Field(
        default=None, description="Bounding box of the object, if one was found"
    )


class PointData(BaseModel):
    """The centre of every object that was found."""

    points: list[MoondreamPoint] = Field(..., description="Centres of the objects")


class QueryData(BaseModel):
    """The answer to a question, as it was given."""

    answer: str = Field(..., description="Answer to the question")


class CaptionData(BaseModel):
    """A description of the image."""

    caption: str = Field(..., description="Generated caption")


class ConnectionTestData(BaseModel):
    """Whether a model answers."""

    success: bool = Field(..., description="Whether the model answered")
    message: str = Field(..., description="What happened, in words")
    latency_ms: float = Field(..., description="Time until the answer in milliseconds")
