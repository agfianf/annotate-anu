"""SQLAlchemy Core models for frozen versions of a project's dataset.

A version holds a copy of everything it consists of: which pictures, their checksums, and every label as it was. Nothing in it points at the live tables, so labels can be changed or deleted afterwards without the version noticing.
"""

from sqlalchemy import (
    BigInteger,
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

dataset_versions = Table(
    "dataset_versions",
    metadata,
    Column("id", UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")),
    Column("project_id", Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
    Column("number", Integer, nullable=False, comment="Counts up in the project, never reused"),
    Column(
        "state",
        String(20),
        nullable=False,
        server_default=text("'freezing'"),
        comment="freezing, frozen, failed, or deleted: the row stays so that its number stays taken",
    ),
    Column("error", String(500), nullable=True, comment="Why it failed, worded for the user"),
    Column("note", String(500), nullable=False, server_default=text("''")),
    Column("rules", JSONB, nullable=False, comment="Which images and labels were asked for"),
    Column(
        "parent_id",
        UUID(as_uuid=True),
        ForeignKey("dataset_versions.id", ondelete="SET NULL"),
        nullable=True,
        comment="The newest version when this one was made",
    ),
    Column(
        "changes",
        JSONB(none_as_null=True),
        nullable=True,
        comment="How many images are new, changed, gone and the same since the parent",
    ),
    Column(
        "labels",
        JSONB,
        nullable=False,
        server_default=text("'[]'::jsonb"),
        comment="Every label of the project at the time, by name, with its count",
    ),
    Column("image_count", Integer, nullable=False, server_default=text("0")),
    Column("label_count", Integer, nullable=False, server_default=text("0")),
    Column(
        "kind_counts",
        JSONB,
        nullable=False,
        server_default=text("'{}'::jsonb"),
        comment="Number of outlines, boxes and tags",
    ),
    Column("split_counts", JSONB, nullable=False, server_default=text("'{}'::jsonb")),
    Column("size_bytes", BigInteger, nullable=False, server_default=text("0")),
    Column("checksum", String(64), nullable=True, comment="SHA-256 over the list of images"),
    Column(
        "covers",
        JSONB,
        nullable=False,
        server_default=text("'[]'::jsonb"),
        comment="Positions of the images a list shows",
    ),
    Column(
        "left_out",
        JSONB,
        nullable=False,
        server_default=text("'{}'::jsonb"),
        comment="Images whose file was missing: how many, and the first names",
    ),
    Column("files_done", Integer, nullable=False, server_default=text("0")),
    Column("files_total", Integer, nullable=False, server_default=text("0")),
    Column(
        "is_checking",
        Boolean,
        nullable=False,
        server_default=text("false"),
        comment="Its files are being compared with their checksums again",
    ),
    Column("files_checked_at", DateTime(timezone=True), nullable=True),
    Column(
        "file_problems",
        JSONB,
        nullable=False,
        server_default=text("'{}'::jsonb"),
        comment="Files that were changed or went missing afterwards: how many, and the first names",
    ),
    Column("download_count", Integer, nullable=False, server_default=text("0")),
    Column("last_downloaded_at", DateTime(timezone=True), nullable=True),
    Column(
        "created_by", UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    ),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=text("now()")),
    Column(
        "frozen_at",
        DateTime(timezone=True),
        nullable=True,
        comment="When its labels were copied, all in one moment",
    ),
    CheckConstraint(
        "state IN ('freezing', 'frozen', 'failed', 'deleted')", name="ck_dataset_versions_state"
    ),
    Index("ix_dataset_versions_number", "project_id", "number", unique=True),
)

dataset_version_images = Table(
    "dataset_version_images",
    metadata,
    Column(
        "version_id",
        UUID(as_uuid=True),
        ForeignKey("dataset_versions.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("position", Integer, primary_key=True, autoincrement=False),
    Column(
        "image_id",
        UUID(as_uuid=True),
        nullable=False,
        comment="The picture in the shared pool. No foreign key: the version outlives it",
    ),
    Column("job_id", Integer, nullable=False, comment="The job whose labels these are"),
    Column("task_name", Text, nullable=False),
    Column("file_path", String(1024), nullable=False),
    Column("width", Integer, nullable=True),
    Column("height", Integer, nullable=True),
    Column("split", String(10), nullable=False, comment="train, val, test or none"),
    Column("size_bytes", BigInteger, nullable=True),
    Column("sha256", String(64), nullable=True, comment="Empty until the file has been read"),
    Column("label_count", Integer, nullable=False),
    Column("shapes", JSONB, nullable=False, comment="Every label on it, coordinates 0-1"),
    Column(
        "content_hash",
        String(32),
        nullable=False,
        comment="Equal when two versions have the same labels on the image, whoever drew them",
    ),
    Index("ix_dataset_version_images_image", "version_id", "image_id", unique=True),
)
