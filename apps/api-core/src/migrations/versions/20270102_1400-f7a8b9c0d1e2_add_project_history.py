"""remember who did what in a project

Revision ID: f7a8b9c0d1e2
Revises: e6f7a8b9c0d1
Create Date: 2027-01-02 14:00:00.000000

`project_activity` could only name things with a UUID, and tasks and jobs have numbers. Its new columns are empty in the rows that are there, which are all about exports.

`annotation_work` adds up the work on annotations, because a row for each object would hide everything else. A quarter of an hour is the longest period that fits into the days of every time zone.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "f7a8b9c0d1e2"
down_revision = "e6f7a8b9c0d1"
branch_labels = None
depends_on = None

NUMBERS = {
    "entity_number": "ID of a task or a job",
    "task_id": "Task it is about, also when that is deleted",
    "job_id": "Job it is about, also when that is deleted",
}


def count(name: str) -> sa.Column:
    return sa.Column(name, sa.Integer, nullable=False, server_default=sa.text("0"))


def upgrade() -> None:
    op.alter_column("project_activity", "entity_id", nullable=True)
    for name, comment in NUMBERS.items():
        op.add_column(
            "project_activity", sa.Column(name, sa.Integer, nullable=True, comment=comment)
        )
    op.create_table(
        "annotation_work",
        sa.Column("id", sa.BigInteger, sa.Identity(), primary_key=True),
        sa.Column(
            "project_id",
            sa.Integer,
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "job_id", sa.Integer, sa.ForeignKey("jobs.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "period",
            sa.DateTime(timezone=True),
            nullable=False,
            comment="Start of the quarter of an hour",
        ),
        count("created"),
        count("changed"),
        count("deleted"),
        sa.Column(
            "last_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")
        ),
        sa.UniqueConstraint("job_id", "user_id", "period", name="uq_annotation_work_period"),
    )
    op.create_index(
        "ix_annotation_work_project_period", "annotation_work", ["project_id", "period"]
    )
    op.create_index("ix_annotation_work_user_id", "annotation_work", ["user_id"])


def downgrade() -> None:
    op.drop_table("annotation_work")
    op.execute("DELETE FROM project_activity WHERE entity_id IS NULL")
    for name in reversed(NUMBERS):
        op.drop_column("project_activity", name)
    op.alter_column("project_activity", "entity_id", nullable=False)
