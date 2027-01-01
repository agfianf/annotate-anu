"""What the two boards of charts in Explore are made of."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


class Bars(BaseModel):
    """A chart of bars.

    Bar `n` goes from `edges[n]` up to `edges[n + 1]`, which belongs to the next one. As a filter it is `<name>_min=edges[n]` and `<name>_max=highs[n]`. The first bar also has everything below it and the last one everything above, so as a filter the first has no minimum and the last no maximum.
    """

    edges: list[float] = Field(..., description="Where the bars begin and end, one more than bars")
    highs: list[float] = Field(
        ..., description="The largest number that is still in the bar: the filter includes its ends"
    )
    counts: list[int] = Field(
        ..., description="Images, or on the annotations board boxes or polygons"
    )
    images: list[int] | None = Field(
        default=None, description="Images that the filter finds, where `counts` has objects"
    )
    median: float | None = None


class Points(BaseModel):
    """A chart of dots, each a list of numbers."""

    points: list[list[float]]
    shown: int = Field(..., description="What the dots stand for")
    total: int = Field(
        ..., description="What there is, so more than `shown` when a part is left out"
    )


class CheckState(BaseModel):
    """How far the quality check is for the images in view."""

    images: int
    measured: int = Field(..., description="Images with numbers")
    failed: int = Field(..., description="Images that could not be read")
    waiting: int = Field(
        ...,
        description="Images a new run would look at. Images measured by an earlier version are among them and among `measured`",
    )


class NamedCount(BaseModel):
    id: str
    name: str
    color: str | None = None
    images: int


class AnnotatedImages(BaseModel):
    """Images with an annotation of any kind in the job or the tasks of the filters, and those without. It leaves its own filter, `is_annotated`, out."""

    yes: int
    no: int


class ImageBoard(BaseModel):
    """Statistics of images. Every chart follows all filters but its own."""

    total: int = Field(..., description="Images that match all filters")
    check: CheckState
    bars: dict[str, Bars]
    landscape: int = Field(
        ..., description="Images wider than tall, of those in the bars of `aspect_ratio`"
    )
    sizes: Points = Field(..., description="Dots of width, height and number of images")
    colors: Points = Field(..., description="Dots of average red, green and blue (0-1)")
    strongest: list[int] = Field(
        ...,
        description="Images in which red, green and blue is the strongest on average. Of several that are equal, the first. Under all filters",
    )
    pixels: Points | None = Field(
        default=None,
        description="Red, green and blue: the part of all pixels in each of 32 steps. Only when asked for",
    )
    issues: list[NamedCount]
    tags: list[NamedCount]
    formats: list[NamedCount] = Field(
        ..., description="File formats, the most frequent first. `id` is what the filter takes"
    )
    channels: list[NamedCount] = Field(
        ..., description="Numbers of channels, the fewest first and `unknown` last"
    )
    channels_waiting: int = Field(
        ...,
        description="Images that match all filters and into which nobody looked for their channels yet. A worker does so after this answer",
    )
    total_bytes: int = Field(..., description="Size of all files that match all filters")
    is_annotated: AnnotatedImages


class LabelStatistics(BaseModel):
    id: UUID
    name: str
    color: str | None
    boxes: int
    polygons: int
    images: int = Field(..., description="Images that are left when the label is chosen")
    sizes: list[float] | None = Field(
        ...,
        description="Sizes in pixels below which 10, 25, 50, 75 and 90 of 100 objects stay. Null when no image has a known size",
    )


class Together(BaseModel):
    """How often two labels are on the same image."""

    labels: list[UUID]
    pairs: list[tuple[int, int, int]] = Field(
        ..., description="Places of the two labels in `labels`, the smaller one first, and images"
    )


class Heat(BaseModel):
    """Objects over each cell of a grid, row by row from the upper left."""

    columns: int
    rows: int
    cells: list[int]
    objects: int


class AnnotationBoard(BaseModel):
    """Statistics of boxes and polygons. Every chart follows all filters but its own."""

    total: int = Field(..., description="Images that match all filters")
    boxes: int = Field(..., description="Boxes on them that meet the filters about objects")
    polygons: int
    bars: dict[str, Bars]
    box_heat: Heat
    polygon_heat: Heat
    extent_edges: list[float] = Field(
        ..., description="Where the cells of `extent` begin and end, as parts of the image"
    )
    extent_highs: list[float]
    extent: list[tuple[int, int, int, int]] = Field(
        ..., description="Boxes by size: the cell of the width, of the height, boxes, images"
    )
    labels: list[LabelStatistics]
    together: Together
    is_annotated: AnnotatedImages


class MeasuredObjects(BaseModel):
    """How many of the objects have numbers about their pixels."""

    objects: int
    measured: int
    failed: int = Field(..., description="Objects on images that could not be read")
    waiting: int = Field(..., description="Objects that nobody measured since they got their shape")


class ObjectBoard(BaseModel):
    """Statistics of the pixels inside boxes and polygons. Every chart follows all filters but its own and counts the objects that Explore lists one by one."""

    total: int = Field(..., description="Images with an object that meets all filters")
    boxes: int = Field(..., description="Boxes that meet all filters")
    polygons: int
    check: MeasuredObjects = Field(..., description="Of the objects that meet all filters")
    bars: dict[str, Bars]
    colors: Points = Field(
        ..., description="Dots of average red, green and blue (0-1), one for each object"
    )
    strongest: list[int] = Field(
        ...,
        description="Objects in which red, green and blue is the strongest on average. Of several that are equal, the first. Under all filters",
    )
    pixels: Points | None = Field(
        default=None,
        description="Red, green and blue: the part of the pixels in each of 32 steps, every object counting the same. Only when asked for",
    )


class ObjectMeasuring(BaseModel):
    """How far the measuring of a project is."""

    status: Literal["idle", "waiting", "running", "failed"] = Field(
        ..., description="`waiting` until a worker takes it. `failed` until it is started again"
    )
    done: int = Field(..., description="Objects measured since it was started")
    total: int = Field(..., description="Objects there were to measure")


class BoardValuesRequest(BaseModel):
    image_ids: list[UUID] = Field(..., min_length=1, max_length=200)


class ObjectValues(BaseModel):
    kind: Literal["box", "polygon"]
    id: UUID
    label: UUID
    around: list[float | None] = Field(..., description="Left, top, right and bottom (0-1)")
    size: float | None = None
    ratio: float | None = None
    width: float | None = None
    height: float | None = None
    points: int | None = None
    fill: float | None = None
    red: float | None = None
    green: float | None = None
    blue: float | None = None
    brightness: float | None = None
    contrast: float | None = None
    laplacian: float | None = None
    colorfulness: float | None = None
    warmth: float | None = None


class ImageValues(BaseModel):
    """Where one image stands in the charts."""

    numbers: dict[str, float | None]
    objects: list[ObjectValues]
