"""SQLAlchemy Core models for temporary sets: lists of job images that people of a project work through together.

What is in a set is the union of its additions. So two people who add at once lose nothing, and taking an addition back leaves what others asked for. Annotations are those of the jobs, and nothing here holds any.
"""

from sqlalchemy import (
    BigInteger,
    Column,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    Integer,
    Table,
    Text,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID

from app.helpers.database import metadata


def _moment(name: str, comment: str | None = None) -> Column:
    return Column(
        name, DateTime(timezone=True), nullable=False, server_default=text("now()"), comment=comment
    )


image_sets = Table(
    "image_sets",
    metadata,
    Column("id", UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")),
    Column("project_id", Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
    Column("name", Text, nullable=False, comment="The filters in words, or how many were selected"),
    Column(
        "explore",
        JSONB,
        nullable=False,
        server_default=text("'{}'::jsonb"),
        comment="Address of Explore it was made from, to go back to its filters",
    ),
    Column(
        "created_by",
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    ),
    Column("made_with", Integer, nullable=False, comment="How many images it was made with"),
    Column(
        "image_count",
        Integer,
        nullable=False,
        comment="How many were put in. Fewer are left when images were deleted from the project",
    ),
    _moment("created_at"),
    _moment("changed_at", "When other images or matches were in it for the last time"),
    _moment("used_at", "When somebody made it, opened an image of it or added to it"),
    Column(
        "archived_at",
        DateTime(timezone=True),
        nullable=True,
        comment="When somebody put it away. One that nobody used for 14 days counts as archived without this",
    ),
    Index("ix_image_sets_project_id", "project_id"),
)

image_set_additions = Table(
    "image_set_additions",
    metadata,
    Column("id", BigInteger, Identity(), primary_key=True),
    Column(
        "set_id",
        UUID(as_uuid=True),
        ForeignKey("image_sets.id", ondelete="CASCADE"),
        nullable=False,
    ),
    Column(
        "user_id", UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    ),
    Column("why", Text, nullable=False, comment="What its matches have in common, in words"),
    Column("without_job", Integer, nullable=False, server_default=text("0")),
    Column("over_limit", Integer, nullable=False, server_default=text("0")),
    _moment("created_at"),
    Index("ix_image_set_additions_set_id", "set_id"),
)

image_set_images = Table(
    "image_set_images",
    metadata,
    Column(
        "addition_id",
        BigInteger,
        ForeignKey("image_set_additions.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "image_id",
        UUID(as_uuid=True),
        ForeignKey("images.id", ondelete="CASCADE"),
        primary_key=True,
        comment="An image in a job",
    ),
    Column("position", Integer, nullable=False),
    Column(
        "matches",
        ARRAY(UUID(as_uuid=True)),
        nullable=False,
        server_default=text("'{}'"),
        comment="Boxes and polygons that were asked for. Some may be deleted since",
    ),
    Index("ix_image_set_images_image_id", "image_id"),
)

image_set_opened = Table(
    "image_set_opened",
    metadata,
    Column(
        "set_id",
        UUID(as_uuid=True),
        ForeignKey("image_sets.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "user_id", UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    ),
    Column(
        "image_id",
        UUID(as_uuid=True),
        ForeignKey("images.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Index("ix_image_set_opened_image_id", "image_id"),
    Index("ix_image_set_opened_user_id", "user_id"),
)

image_set_limits = Table(
    "image_set_limits",
    metadata,
    Column("project_id", Integer, ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True),
    Column("max_sets", Integer, nullable=False, comment="Without a row here it is 200"),
)
