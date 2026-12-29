"""SQLAlchemy Core models for imports from a CVAT server that were started in the app."""

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Table,
    Text,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID

from app.helpers.database import metadata

cvat_imports = Table(
    "cvat_imports",
    metadata,
    Column("id", UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")),
    Column("address", String(500), nullable=False, comment="The CVAT server"),
    Column("username", String(150), nullable=False, comment="Who signs in there"),
    Column(
        "secret",
        Text,
        nullable=True,
        comment="Encrypted password for CVAT. Removed when the work ends",
    ),
    Column(
        "is_check",
        Boolean,
        nullable=False,
        comment="Only looks at what would come over, and stores nothing",
    ),
    Column("allow_missing_files", Boolean, nullable=False, server_default=text("false")),
    Column(
        "status",
        String(20),
        nullable=False,
        server_default=text("'waiting'"),
        comment="waiting, running, done, stopped or failed",
    ),
    Column("error", String(500), nullable=True, comment="Why it failed, worded for the user"),
    Column(
        "started_by",
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        comment="Owns the projects that come over",
    ),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=text("now()")),
    Column("finished_at", DateTime(timezone=True), nullable=True),
    CheckConstraint(
        "status IN ('waiting', 'running', 'done', 'stopped', 'failed')",
        name="ck_cvat_imports_status",
    ),
    Index("ix_cvat_imports_created_at", "created_at"),
)

cvat_import_projects = Table(
    "cvat_import_projects",
    metadata,
    Column(
        "import_id",
        UUID(as_uuid=True),
        ForeignKey("cvat_imports.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("cvat_id", Integer, primary_key=True, comment="0 for the tasks without a project"),
    Column("name", String(255), nullable=False),
    Column("position", Integer, nullable=False),
    Column(
        "state",
        String(20),
        nullable=False,
        server_default=text("'waiting'"),
        comment="waiting, working, checked, imported, here, failed or stopped",
    ),
    Column("step", String(20), nullable=True, comment="reading, pictures or storing"),
    Column("done", Integer, nullable=False, server_default=text("0")),
    Column("total", Integer, nullable=False, server_default=text("0")),
    Column("message", String(500), nullable=True, comment="Why it failed, worded for the user"),
    Column("report", JSONB, nullable=True, comment="What came over and what did not"),
    Column(
        "project_id",
        Integer,
        ForeignKey("projects.id", ondelete="SET NULL"),
        nullable=True,
        comment="The project here",
    ),
    CheckConstraint(
        "state IN ('waiting', 'working', 'checked', 'imported', 'here', 'failed', 'stopped')",
        name="ck_cvat_import_projects_state",
    ),
)
