"""Schemas for what models suggest and what people decide about it."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

#: A position as a share of the picture. Models look slightly past the edge, so what lies outside is cut off instead of refused.
Share = Annotated[
    float, Field(allow_inf_nan=False), AfterValidator(lambda value: min(1.0, max(0.0, value)))
]


class PredictionRunCreate(BaseModel):
    """One question to a model. The caller chooses the id and repeats it for every image the question is about."""

    model_config = ConfigDict(protected_namespaces=())

    id: UUID
    model_id: str = Field(..., min_length=1, max_length=64)
    model_name: str = Field(..., min_length=1, max_length=255)
    settings: dict = Field(
        default_factory=dict, description="Prompt, threshold, label mapping and the like"
    )


class PredictionCreate(BaseModel):
    """One object a model found: a box, or an outline whose box is worked out here."""

    label_id: UUID
    x_min: Share | None = None
    y_min: Share | None = None
    x_max: Share | None = None
    y_max: Share | None = None
    polygon: list[tuple[Share, Share]] | None = Field(None, min_length=3)
    confidence: float | None = Field(None, ge=0.0, le=1.0)

    @model_validator(mode="after")
    def box_around_the_outline(self):
        if self.polygon:
            xs, ys = zip(*self.polygon)
            self.x_min, self.y_min, self.x_max, self.y_max = min(xs), min(ys), max(xs), max(ys)
        elif None in (self.x_min, self.y_min, self.x_max, self.y_max):
            raise ValueError("Give either a box or a polygon")
        return self

    @property
    def is_empty(self) -> bool:
        """It covers nothing, for example because it lies outside the picture."""
        return self.x_max <= self.x_min or self.y_max <= self.y_min


class PredictionsCreate(BaseModel):
    """What a model found on one image."""

    run: PredictionRunCreate
    items: list[PredictionCreate] = Field(..., max_length=2000)


class PredictionResponse(BaseModel):
    """An open suggestion."""

    model_config = ConfigDict(protected_namespaces=())

    id: UUID
    run_id: UUID
    image_id: UUID
    label_id: UUID
    x_min: float
    y_min: float
    x_max: float
    y_max: float
    polygon: list[list[float]] | None
    confidence: float | None
    model_id: str
    model_name: str
    created_at: datetime


class PredictionsCreated(BaseModel):
    """Which suggestions are new. `known` were on the image already, as a label or as an open suggestion; `rejected_before` are not brought up again."""

    predictions: list[PredictionResponse]
    known: int
    rejected_before: int


class PredictionDecision(BaseModel):
    """A decision about many open suggestions of a job at once. Everything given has to hold; without any of it, it is about all of them."""

    model_config = ConfigDict(protected_namespaces=())

    action: Literal["accept", "reject"]
    min_percent: int | None = Field(
        None,
        ge=0,
        le=100,
        description="Confidence in whole percent. Leaves out suggestions without a confidence",
    )
    model_id: str | None = None
    label_ids: list[UUID] | None = None
    image_ids: list[UUID] | None = None


class PredictionReopen(BaseModel):
    """Takes back a decision about many suggestions."""

    ids: list[UUID] = Field(..., min_length=1, max_length=100_000)


class PredictionsDecided(BaseModel):
    """The suggestions that changed, and the images they are on."""

    ids: list[UUID]
    image_ids: list[UUID]


class ModelSuggestions(BaseModel):
    """How many open suggestions one model has in a job."""

    model_config = ConfigDict(protected_namespaces=())

    model_id: str
    model_name: str
    open: int


class LabelSuggestions(BaseModel):
    """The open suggestions with one label in a job."""

    label_id: UUID
    open: int
    by_percent: list[int] = Field(description="Per whole percent of confidence, from 0 to 100")


class PredictionSummary(BaseModel):
    """The open suggestions of a job, counted."""

    open: int
    images: dict[UUID, int] = Field(description="Per image, those without any left out")
    by_percent: list[int] = Field(description="Per whole percent of confidence, from 0 to 100")
    without_confidence: int
    labels: list[LabelSuggestions]
    models: list[ModelSuggestions]


class PredictionExample(BaseModel):
    """An open suggestion to look at up close."""

    id: UUID
    label_id: UUID
    confidence: float
    outline: list[tuple[float, float]] = Field(
        description="Its corners as shares of the crop, from the top left"
    )


class PredictionExamples(BaseModel):
    """What a confidence would mean for a job: how many images it changes, and the suggestions nearest to it on both sides."""

    images: int
    above: list[PredictionExample]
    below: list[PredictionExample]
