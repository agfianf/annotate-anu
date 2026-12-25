"""add dataset versions

A version is a frozen copy of the project's pictures and labels. Downloads of a version are rows of `exports` that name it. No existing row changes.

Revision ID: w8d9e0f1a2b3
Revises: v7c8d9e0f1a2
Create Date: 2026-12-25 20:00:00.000000
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql
from sqlalchemy.dialects.postgresql import JSONB

revision = "w8d9e0f1a2b3"
down_revision = "v7c8d9e0f1a2"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.create_table(
        "dataset_versions",
        sa.Column("id", UUID, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column(
            "project_id",
            sa.Integer,
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "number", sa.Integer, nullable=False, comment="Counts up in the project, never reused"
        ),
        sa.Column(
            "state",
            sa.String(20),
            nullable=False,
            server_default=sa.text("'freezing'"),
            comment="freezing, frozen, failed, or deleted: the row stays so that its number stays taken",
        ),
        sa.Column(
            "error", sa.String(500), nullable=True, comment="Why it failed, worded for the user"
        ),
        sa.Column("note", sa.String(500), nullable=False, server_default=sa.text("''")),
        sa.Column("rules", JSONB, nullable=False, comment="Which images and labels were asked for"),
        sa.Column(
            "parent_id",
            UUID,
            sa.ForeignKey("dataset_versions.id", ondelete="SET NULL"),
            nullable=True,
            comment="The newest version when this one was made",
        ),
        sa.Column(
            "changes",
            JSONB(none_as_null=True),
            nullable=True,
            comment="How many images are new, changed, gone and the same since the parent",
        ),
        sa.Column(
            "labels",
            JSONB,
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
            comment="Every label of the project at the time, by name, with its count",
        ),
        sa.Column("image_count", sa.Integer, nullable=False, server_default=sa.text("0")),
        sa.Column("label_count", sa.Integer, nullable=False, server_default=sa.text("0")),
        sa.Column(
            "kind_counts",
            JSONB,
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
            comment="Number of outlines, boxes and tags",
        ),
        sa.Column("split_counts", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("size_bytes", sa.BigInteger, nullable=False, server_default=sa.text("0")),
        sa.Column(
            "checksum", sa.String(64), nullable=True, comment="SHA-256 over the list of images"
        ),
        sa.Column(
            "covers",
            JSONB,
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
            comment="Positions of the images a list shows",
        ),
        sa.Column(
            "left_out",
            JSONB,
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
            comment="Images whose file was missing: how many, and the first names",
        ),
        sa.Column("files_done", sa.Integer, nullable=False, server_default=sa.text("0")),
        sa.Column("files_total", sa.Integer, nullable=False, server_default=sa.text("0")),
        sa.Column(
            "is_checking",
            sa.Boolean,
            nullable=False,
            server_default=sa.text("false"),
            comment="Its files are being compared with their checksums again",
        ),
        sa.Column("files_checked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "file_problems",
            JSONB,
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
            comment="Files that were changed or went missing afterwards: how many, and the first names",
        ),
        sa.Column("download_count", sa.Integer, nullable=False, server_default=sa.text("0")),
        sa.Column("last_downloaded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_by", UUID, sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "frozen_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="When its labels were copied, all in one moment",
        ),
        sa.CheckConstraint(
            "state IN ('freezing', 'frozen', 'failed', 'deleted')", name="ck_dataset_versions_state"
        ),
    )
    op.create_index(
        "ix_dataset_versions_number", "dataset_versions", ["project_id", "number"], unique=True
    )
    op.create_table(
        "dataset_version_images",
        sa.Column(
            "version_id",
            UUID,
            sa.ForeignKey("dataset_versions.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("position", sa.Integer, primary_key=True, autoincrement=False),
        sa.Column(
            "image_id",
            UUID,
            nullable=False,
            comment="The picture in the shared pool. No foreign key: the version outlives it",
        ),
        sa.Column("job_id", sa.Integer, nullable=False, comment="The job whose labels these are"),
        sa.Column("task_name", sa.Text, nullable=False),
        sa.Column("file_path", sa.String(1024), nullable=False),
        sa.Column("width", sa.Integer, nullable=True),
        sa.Column("height", sa.Integer, nullable=True),
        sa.Column("split", sa.String(10), nullable=False, comment="train, val, test or none"),
        sa.Column("size_bytes", sa.BigInteger, nullable=True),
        sa.Column(
            "sha256", sa.String(64), nullable=True, comment="Empty until the file has been read"
        ),
        sa.Column("label_count", sa.Integer, nullable=False),
        sa.Column("shapes", JSONB, nullable=False, comment="Every label on it, coordinates 0-1"),
        sa.Column(
            "content_hash",
            sa.String(32),
            nullable=False,
            comment="Equal when two versions have the same labels on the image, whoever drew them",
        ),
    )
    op.create_index(
        "ix_dataset_version_images_image",
        "dataset_version_images",
        ["version_id", "image_id"],
        unique=True,
    )
    op.add_column(
        "exports",
        sa.Column(
            "dataset_version_id",
            UUID,
            nullable=True,
            comment="Set for a download of a frozen version",
        ),
    )
    op.add_column(
        "exports",
        sa.Column(
            "storage_connection_id", UUID, nullable=True, comment="The bucket it was sent to"
        ),
    )
    op.add_column(
        "exports",
        sa.Column(
            "storage_key", sa.String(1024), nullable=True, comment="Where in the bucket it lies"
        ),
    )
    op.create_foreign_key(
        "fk_exports_dataset_version_id",
        "exports",
        "dataset_versions",
        ["dataset_version_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.create_foreign_key(
        "fk_exports_storage_connection_id",
        "exports",
        "storage_connections",
        ["storage_connection_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_exports_dataset_version_id", "exports", ["dataset_version_id"])


def downgrade() -> None:
    # Without the column a download of a version would pass for an ordinary export
    op.execute("DELETE FROM exports WHERE dataset_version_id IS NOT NULL")
    op.drop_index("ix_exports_dataset_version_id", "exports")
    op.drop_constraint("fk_exports_storage_connection_id", "exports", type_="foreignkey")
    op.drop_constraint("fk_exports_dataset_version_id", "exports", type_="foreignkey")
    for column in ("storage_key", "storage_connection_id", "dataset_version_id"):
        op.drop_column("exports", column)
    op.drop_table("dataset_version_images")
    op.drop_table("dataset_versions")
