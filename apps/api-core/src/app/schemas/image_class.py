"""Schemas for the classes of a whole image. A question is a tag category, its tags are the possible answers."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.prediction import PredictionRunCreate


class ClassChoice(BaseModel):
    """One of the possible answers."""

    id: UUID
    name: str
    color: str


class ClassAnswer(BaseModel):
    """The class an image has."""

    model_config = ConfigDict(protected_namespaces=())

    tag_id: UUID
    by: str | None = Field(description="Who gave it or accepted it")
    model_name: str | None = Field(description="The model whose suggestion it was")
    confidence: float | None


class ClassSuggestion(BaseModel):
    """What a model would answer. It counts once somebody accepts it."""

    model_config = ConfigDict(protected_namespaces=())

    id: UUID
    tag_id: UUID
    model_id: str
    model_name: str
    confidence: float | None


class ClassQuestion(BaseModel):
    """A category with what is known about it for one image."""

    id: UUID
    name: str
    choices: list[ClassChoice]
    answer: ClassAnswer | None
    suggestions: list[ClassSuggestion] = Field(
        description="Open ones that differ from the answer, the surest first"
    )


class ClassAnswerSet(BaseModel):
    """Gives an image a class by hand, or takes it away."""

    tag_id: UUID | None


class ModelClassification(BaseModel):
    """What a model said about an image, in its own words. The settings of the project say which tag that is."""

    run: PredictionRunCreate
    predicted_class: str = Field(..., min_length=1, max_length=200)
    confidence: float | None = Field(None, ge=0.0, le=1.0)


class ClassificationOutcome(BaseModel):
    """What became of the answer of a model."""

    outcome: Literal["suggested", "known", "decided_before", "no_question", "no_tag"] = Field(
        description="`known`: the image has this class already. `decided_before`: somebody turned the same answer of this model down. `no_question`: the project has not said what this model answers. `no_tag`: this class leads to no tag"
    )
    question: str | None = None
    questions: list[ClassQuestion]


class SuggestionDecision(BaseModel):
    action: Literal["accept", "reject"]
