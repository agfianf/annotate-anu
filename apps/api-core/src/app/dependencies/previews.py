"""The query parameters the preview routes share."""

from typing import Annotated

from fastapi import Query
from pydantic import BeforeValidator, Field

MAX_PREVIEW_IDS = 24
MAX_PREVIEW_PICTURES = 6

#: Ids are integer columns; a larger number would be an error of the database instead of the caller
_Id = Annotated[int, Field(ge=1, le=2**31 - 1)]


def _split(values: list[str]) -> list[str]:
    return [part for value in values for part in value.split(",")]


PreviewIds = Annotated[
    list[_Id],
    BeforeValidator(_split),
    Query(min_length=1, max_length=MAX_PREVIEW_IDS, description="Ids separated by commas"),
]
PreviewLimit = Annotated[int, Query(ge=1, le=MAX_PREVIEW_PICTURES, description="Pictures per id")]
