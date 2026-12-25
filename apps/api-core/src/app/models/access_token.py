"""SQLAlchemy Core model for personal access tokens."""

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Index, String, Table, text
from sqlalchemy.dialects.postgresql import UUID

from app.helpers.database import metadata

personal_access_tokens = Table(
    "personal_access_tokens",
    metadata,
    Column(
        "id",
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    ),
    Column(
        "user_id",
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        comment="Whose rights the token has",
    ),
    Column("name", String(100), nullable=False, comment="What the owner uses it for"),
    Column(
        "token_hash",
        String(64),
        nullable=False,
        unique=True,
        comment="SHA256 hash of the token, which itself is stored nowhere",
    ),
    Column(
        "is_read_only",
        Boolean,
        nullable=False,
        server_default=text("false"),
        comment="Refused by every route that can change something",
    ),
    Column("expires_at", DateTime(timezone=True), nullable=False),
    Column(
        "last_used_at",
        DateTime(timezone=True),
        nullable=True,
        comment="Accurate to about a minute",
    ),
    Column(
        "revoked_at",
        DateTime(timezone=True),
        nullable=True,
        comment="When the owner withdrew it",
    ),
    Column(
        "created_at",
        DateTime(timezone=True),
        nullable=False,
        server_default=text("now()"),
    ),
    Index("ix_personal_access_tokens_user_id", "user_id"),
)
