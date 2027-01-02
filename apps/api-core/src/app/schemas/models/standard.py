"""The standard for registered models: what one says about itself and how it answers.

`GET {address}/info` gives a `ModelInfo`. `POST {address}/predict` takes one or more pictures as `image` and gives `{"results": [...]}` with one entry for each of them, in the same order: `Objects`, `Scores` or `Refused`. Both may be wrapped in `{"data": ...}`. Fields that are not known are ignored, so that the standard can grow.
"""

from typing import Annotated, Any, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from app.schemas.models.base import ModelCapabilities

#: `objects` finds things on a picture, `labels` sorts whole pictures
ModelKind = Literal["objects", "labels"]

Number = Annotated[float, Field(allow_inf_nan=False)]
Point = Annotated[list[Number], Field(min_length=2, max_length=2)]


def _rounded(score: float) -> float:
    """Numbers of 32 bits can end a hair beyond the scale."""
    return min(1.0, max(0.0, score)) if -1e-4 < score < 1.0001 else score


def _within(score: float) -> float:
    score = _rounded(score)
    if not 0 <= score <= 1:
        raise ValueError(f"a score of {score:g} is not between 0 and 1")
    return score


Score = Annotated[Number, AfterValidator(_within)]


class ModelInfo(BaseModel):
    """What a model says about itself."""

    model_config = ConfigDict(coerce_numbers_to_str=True, protected_namespaces=())

    name: str = Field(..., min_length=1, max_length=200)
    kind: ModelKind
    labels: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(
        ..., min_length=1, max_length=10_000, description="Every name the model can answer with"
    )
    version: str | None = Field(default=None, max_length=200)
    max_batch: int = Field(default=1, ge=1, description="Pictures it takes in one request")
    outlines: bool = Field(default=False, description="Whether objects come with an outline")
    threshold: float | None = Field(
        default=None, ge=0, le=1, description="What it uses when it is not told a threshold"
    )
    weights_sha256: str | None = Field(default=None, max_length=200)
    input: dict[str, Any] | None = Field(
        default=None,
        description="How it prepares a picture, for people who look for a mistake. Nothing here acts on it",
    )

    def capabilities(self) -> ModelCapabilities:
        """The same in the words the rest of the app goes by."""
        finds = self.kind == "objects"
        return ModelCapabilities(
            supports_auto_detect=finds,
            supports_class_filter=finds,
            supports_classification=not finds,
            output_types=["polygon", "bbox"] if finds and self.outlines else ["bbox"],
            classes=self.labels,
        )


class FoundObject(BaseModel):
    """One thing on a picture, in pixels of the picture that was sent."""

    label: str
    score: Score
    box: Annotated[list[Number], Field(min_length=4, max_length=4)]
    polygon: Annotated[list[Point], Field(min_length=3)] | None = None


class Objects(BaseModel):
    objects: list[FoundObject]


class Scores(BaseModel):
    """A score for every label, together 1. The highest is the answer."""

    scores: dict[str, Score]


class Refused(BaseModel):
    """In place of an answer, for a picture the model could not read."""

    error: str
