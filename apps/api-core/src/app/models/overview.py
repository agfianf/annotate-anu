"""SQLAlchemy Core models for the overview of a project: who has which panels, private notes, and what needs a look."""

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Identity,
    Index,
    Integer,
    String,
    Table,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID

from app.helpers.database import metadata


def _belongs_to(name: str, target: str, type_=None, **options) -> Column:
    return Column(
        name, type_ or UUID(as_uuid=True), ForeignKey(target, ondelete="CASCADE"), **options
    )


def _moment(name: str) -> Column:
    return Column(name, DateTime(timezone=True), nullable=False, server_default=text("now()"))


#: The panels of one person, or where everybody with a role starts
project_boards = Table(
    "project_boards",
    metadata,
    Column("id", BigInteger, Identity(), primary_key=True),
    _belongs_to("project_id", "projects.id", Integer, nullable=False),
    _belongs_to("user_id", "users.id", nullable=True),
    Column(
        "role",
        String(20),
        nullable=True,
        comment="Instead of a user: where everybody with this role starts",
    ),
    Column("panels", JSONB, nullable=False),
    Column(
        "updated_by", UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    ),
    _moment("updated_at"),
    CheckConstraint("num_nonnulls(user_id, role) = 1", name="of_a_user_or_a_role"),
    UniqueConstraint("project_id", "user_id", name="uq_project_boards_user"),
    UniqueConstraint("project_id", "role", name="uq_project_boards_role"),
    Index("ix_project_boards_user_id", "user_id"),
)

project_notes = Table(
    "project_notes",
    metadata,
    _belongs_to("project_id", "projects.id", Integer, primary_key=True),
    _belongs_to("user_id", "users.id", primary_key=True),
    Column("body", Text, nullable=False),
    _moment("updated_at"),
    Index("ix_project_notes_user_id", "user_id"),
)

look_runs = Table(
    "look_runs",
    metadata,
    _belongs_to("project_id", "projects.id", Integer, primary_key=True),
    _moment("requested_at"),
    Column("started_at", DateTime(timezone=True), nullable=True),
    Column("finished_at", DateTime(timezone=True), nullable=True),
    Column("error", Text, nullable=True),
)

#: Written anew by each run. An object may have been deleted since, so readers join the live rows
look_findings = Table(
    "look_findings",
    metadata,
    Column("id", BigInteger, Identity(), primary_key=True),
    _belongs_to("project_id", "projects.id", Integer, nullable=False),
    Column(
        "kind",
        String(20),
        nullable=False,
        comment="twice, large, speck, unsure, empty or bad_image",
    ),
    _belongs_to("image_id", "images.id", nullable=False),
    Column(
        "object_kind",
        String(20),
        nullable=True,
        comment="detections or segmentations. Null when the finding is about the image",
    ),
    Column("object_id", UUID(as_uuid=True), nullable=True),
    Column("other_kind", String(20), nullable=True, comment="Of the second shape of `twice`"),
    Column("other_id", UUID(as_uuid=True), nullable=True),
    _belongs_to("label_id", "labels.id", nullable=True),
    Column(
        "value",
        Float,
        nullable=True,
        comment="How much they overlap, how many times the usual size, or how sure the model was",
    ),
    Column("detail", String(40), nullable=True, comment="What is bad about an image"),
    Index("ix_look_findings_project_kind", "project_id", "kind"),
    Index("ix_look_findings_image_id", "image_id"),
    Index("ix_look_findings_label_id", "label_id"),
)
