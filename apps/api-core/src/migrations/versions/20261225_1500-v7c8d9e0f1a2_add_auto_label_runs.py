"""add auto label runs

A model can look at many images on the server while nobody has the page open. The run itself and what it finds are stored as before, in `prediction_runs` and `predictions`; these two tables keep its place in the line and the images it still has to look at.

Revision ID: v7c8d9e0f1a2
Revises: u6b7c8d9e0f1
Create Date: 2026-12-25 15:00:00.000000
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "v7c8d9e0f1a2"
down_revision = "u6b7c8d9e0f1"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.create_table(
        "auto_label_runs",
        sa.Column("id", UUID, nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column(
            "status",
            sa.String(20),
            server_default=sa.text("'waiting'"),
            nullable=False,
            comment="waiting, running, done, stopped or failed",
        ),
        sa.Column(
            "error", sa.String(500), nullable=True, comment="Why it failed, worded for the user"
        ),
        sa.Column(
            "acts_for",
            UUID,
            nullable=True,
            comment="Who started it or last let it go on. Their rights are checked while it works",
        ),
        sa.Column("stopped_by", UUID, nullable=True),
        sa.Column(
            "queued_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
            comment="Its place in the line: one run works at a time",
        ),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "status IN ('waiting', 'running', 'done', 'stopped', 'failed')",
            name="ck_auto_label_runs_status",
        ),
        sa.ForeignKeyConstraint(["id"], ["prediction_runs.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["acts_for"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["stopped_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_auto_label_runs_in_line",
        "auto_label_runs",
        ["queued_at"],
        postgresql_where=sa.text("status IN ('waiting', 'running')"),
    )

    op.create_table(
        "auto_label_images",
        sa.Column("run_id", UUID, nullable=False),
        sa.Column(
            "image_id", UUID, nullable=False, comment="The image of a job, as in predictions"
        ),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column(
            "state",
            sa.String(20),
            server_default=sa.text("'waiting'"),
            nullable=False,
            comment="waiting, done or failed",
        ),
        sa.Column("found", sa.Integer(), nullable=True, comment="New suggestions"),
        sa.Column(
            "known",
            sa.Integer(),
            nullable=True,
            comment="Found again: on the image already, or rejected there before",
        ),
        sa.Column("took_ms", sa.Integer(), nullable=True),
        sa.Column(
            "error", sa.String(300), nullable=True, comment="Why it failed, worded for the user"
        ),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "state IN ('waiting', 'done', 'failed')", name="ck_auto_label_images_state"
        ),
        sa.ForeignKeyConstraint(["run_id"], ["auto_label_runs.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["image_id"], ["images.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("run_id", "image_id"),
    )
    op.create_index(
        "ix_auto_label_images_state", "auto_label_images", ["run_id", "state", "position"]
    )
    op.create_index("ix_auto_label_images_image_id", "auto_label_images", ["image_id"])


def downgrade() -> None:
    op.drop_table("auto_label_images")
    op.drop_table("auto_label_runs")
