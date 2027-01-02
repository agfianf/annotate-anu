"""SQLAlchemy Core model for Project Activity (Change Tracking)."""

from sqlalchemy import (
    BigInteger,
    Column,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    Integer,
    String,
    Table,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID

from app.helpers.database import metadata

# ============================================================================
# PROJECT ACTIVITY (Change Tracking for Tasks/Jobs)
# ============================================================================
project_activity = Table(
    "project_activity",
    metadata,
    Column(
        "id",
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
        comment="UUID primary key",
    ),
    Column(
        "project_id",
        Integer,
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        comment="Parent project",
    ),
    Column(
        "entity_type",
        String(20),
        nullable=False,
        comment="Type: task, job, label, member, project",
    ),
    Column(
        "entity_id",
        UUID(as_uuid=True),
        nullable=True,
        comment="ID of the affected entity",
    ),
    Column("entity_number", Integer, nullable=True, comment="ID of a task or a job"),
    Column(
        "task_id", Integer, nullable=True, comment="Task it is about, also when that is deleted"
    ),
    Column("job_id", Integer, nullable=True, comment="Job it is about, also when that is deleted"),
    Column(
        "entity_name",
        String(255),
        nullable=True,
        comment="Name of the entity at time of action",
    ),
    Column(
        "action",
        String(30),
        nullable=False,
        comment="Action: created, updated, deleted, status_changed, assigned",
    ),
    Column(
        "actor_id",
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        comment="User who performed the action",
    ),
    Column(
        "actor_name",
        String(255),
        nullable=True,
        comment="Denormalized actor name for display",
    ),
    Column(
        "previous_data",
        JSONB,
        nullable=True,
        comment="State before change (null for create)",
    ),
    Column(
        "new_data",
        JSONB,
        nullable=True,
        comment="State after change (null for delete)",
    ),
    Column(
        "created_at",
        DateTime(timezone=True),
        nullable=False,
        server_default=text("now()"),
    ),
    # Indexes
    Index("ix_project_activity_project_id", "project_id"),
    Index("ix_project_activity_created_at", "created_at"),
    Index("ix_project_activity_entity", "project_id", "entity_type", "entity_id"),
)

# Activity feed: newest first within a project. Declared outside the Table so the DESC expression can reference the column.
Index(
    "ix_project_activity_project_created",
    project_activity.c.project_id,
    project_activity.c.created_at.desc(),
)

#: One row for a person, a job and a quarter of an hour, the longest period that fits into the days of every time zone
annotation_work = Table(
    "annotation_work",
    metadata,
    Column("id", BigInteger, Identity(), primary_key=True),
    Column("project_id", Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
    Column("job_id", Integer, ForeignKey("jobs.id", ondelete="CASCADE"), nullable=False),
    Column(
        "user_id", UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    ),
    Column(
        "period",
        DateTime(timezone=True),
        nullable=False,
        comment="Start of the quarter of an hour",
    ),
    Column("created", Integer, nullable=False, server_default=text("0")),
    Column("changed", Integer, nullable=False, server_default=text("0")),
    Column("deleted", Integer, nullable=False, server_default=text("0")),
    Column("last_at", DateTime(timezone=True), nullable=False, server_default=text("now()")),
    UniqueConstraint("job_id", "user_id", "period", name="uq_annotation_work_period"),
    Index("ix_annotation_work_project_period", "project_id", "period"),
    Index("ix_annotation_work_user_id", "user_id"),
)
