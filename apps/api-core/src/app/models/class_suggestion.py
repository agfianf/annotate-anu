"""SQLAlchemy Core model for what models suggest as the class of a whole image.

The class of an image is a tag: its category is the question, such as how ripe something is, and an image has one tag per category. A suggestion lies apart from the tags, so that every filter and export, which read `shared_image_tags`, sees it only once a person has accepted it.
"""

from sqlalchemy import (
    CheckConstraint,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Table,
    text,
)
from sqlalchemy.dialects.postgresql import UUID

from app.helpers.database import metadata


def _reference(name: str, to: str) -> Column:
    return Column(name, UUID(as_uuid=True), ForeignKey(to, ondelete="CASCADE"), nullable=False)


class_suggestions = Table(
    "class_suggestions",
    metadata,
    Column(
        "id",
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    ),
    _reference("run_id", "prediction_runs.id"),
    Column(
        "model_id",
        String(64),
        nullable=False,
        comment="As in the run, for the index that allows one open suggestion per model",
    ),
    Column(
        "project_id",
        Integer,
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
    ),
    _reference("shared_image_id", "shared_images.id"),
    _reference("category_id", "tag_categories.id"),
    _reference("tag_id", "tags.id"),
    Column("confidence", Float, nullable=True, comment="Empty when the model does not say"),
    Column(
        "state",
        String(20),
        nullable=False,
        server_default=text("'open'"),
        comment="open, accepted, corrected or rejected",
    ),
    Column(
        "decided_by",
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    ),
    Column("decided_at", DateTime(timezone=True), nullable=True),
    Column(
        "created_at",
        DateTime(timezone=True),
        nullable=False,
        server_default=text("now()"),
    ),
    CheckConstraint(
        "state IN ('open', 'accepted', 'corrected', 'rejected')", name="ck_class_suggestions_state"
    ),
    Index(
        "ix_class_suggestions_open",
        "project_id",
        "shared_image_id",
        "category_id",
        "model_id",
        unique=True,
        postgresql_where=text("state = 'open'"),
    ),
    Index("ix_class_suggestions_image", "shared_image_id", "project_id"),
    *(Index(f"ix_class_suggestions_{name}", name) for name in ("run_id", "tag_id", "category_id")),
)
