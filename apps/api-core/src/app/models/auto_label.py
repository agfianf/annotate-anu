"""SQLAlchemy Core models for models that look at many images on the server.

What such a run finds lies in `predictions`, like every other suggestion. Its row in `prediction_runs` says which model was asked what. The tables here hold what is left to do, so that a run can stop, go on and survive a restart.
"""

from sqlalchemy import (
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Table,
    text,
)
from sqlalchemy.dialects.postgresql import UUID

from app.helpers.database import metadata

auto_label_runs = Table(
    "auto_label_runs",
    metadata,
    Column(
        "id",
        UUID(as_uuid=True),
        ForeignKey("prediction_runs.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("name", String(200), nullable=False),
    Column(
        "status",
        String(20),
        nullable=False,
        server_default=text("'waiting'"),
        comment="waiting, running, done, stopped or failed",
    ),
    Column("error", String(500), nullable=True, comment="Why it failed, worded for the user"),
    Column(
        "acts_for",
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        comment="Who started it or last let it go on. Their rights are checked while it works",
    ),
    Column(
        "stopped_by",
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    ),
    Column(
        "queued_at",
        DateTime(timezone=True),
        nullable=False,
        server_default=text("now()"),
        comment="Its place in the line: one run works at a time",
    ),
    Column("started_at", DateTime(timezone=True), nullable=True),
    Column("finished_at", DateTime(timezone=True), nullable=True),
    CheckConstraint(
        "status IN ('waiting', 'running', 'done', 'stopped', 'failed')",
        name="ck_auto_label_runs_status",
    ),
    Index(
        "ix_auto_label_runs_in_line",
        "queued_at",
        postgresql_where=text("status IN ('waiting', 'running')"),
    ),
)

auto_label_images = Table(
    "auto_label_images",
    metadata,
    Column(
        "run_id",
        UUID(as_uuid=True),
        ForeignKey("auto_label_runs.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "image_id",
        UUID(as_uuid=True),
        ForeignKey("images.id", ondelete="CASCADE"),
        primary_key=True,
        comment="The image of a job, as in predictions",
    ),
    Column("position", Integer, nullable=False),
    Column(
        "state",
        String(20),
        nullable=False,
        server_default=text("'waiting'"),
        comment="waiting, done or failed",
    ),
    Column("found", Integer, nullable=True, comment="New suggestions"),
    Column(
        "known",
        Integer,
        nullable=True,
        comment="Found again: on the image already, or rejected there before",
    ),
    Column("took_ms", Integer, nullable=True),
    Column("error", String(300), nullable=True, comment="Why it failed, worded for the user"),
    Column("finished_at", DateTime(timezone=True), nullable=True),
    CheckConstraint("state IN ('waiting', 'done', 'failed')", name="ck_auto_label_images_state"),
    Index("ix_auto_label_images_state", "run_id", "state", "position"),
    Index("ix_auto_label_images_image_id", "image_id"),
)
