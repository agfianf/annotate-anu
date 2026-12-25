"""Pydantic schemas for personal access tokens."""

from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints

#: Postgres stores no NUL character in a text
TokenName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=100, pattern=r"^[^\x00]+$"),
]


class AccessTokenCreate(BaseModel):
    """What the owner decides about a new token."""

    name: TokenName = Field(..., description="What it is for, to recognise it by later")
    expires_in_days: int = Field(90, ge=1, le=365, description="Days until it stops working")
    is_read_only: bool = Field(False, description="Refuse it on every route that can change data")


class AccessTokenResponse(BaseModel):
    """A token as its owner sees it in the list, without the token itself."""

    id: UUID
    name: str
    is_read_only: bool
    created_at: datetime
    expires_at: datetime
    last_used_at: datetime | None = Field(description="Accurate to about a minute")
    revoked_at: datetime | None = Field(description="When it was withdrawn")


class AccessTokenCreated(AccessTokenResponse):
    """The answer to creating a token, the only one that holds it."""

    token: str = Field(..., description="Shown once. Only a hash of it is kept")
