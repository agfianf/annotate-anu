"""add imports from CVAT that are started in the app

Revision ID: z1a2b3c4d5e6
Revises: y0f1a2b3c4d5
Create Date: 2026-12-29 21:00:00.000000
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "z1a2b3c4d5e6"
down_revision = "y0f1a2b3c4d5"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.create_table(
        "cvat_imports",
        sa.Column("id", UUID, server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("address", sa.String(500), nullable=False, comment="The CVAT server"),
        sa.Column("username", sa.String(150), nullable=False, comment="Who signs in there"),
        sa.Column(
            "secret",
            sa.Text(),
            nullable=True,
            comment="Encrypted password for CVAT. Removed when the work ends",
        ),
        sa.Column(
            "is_check",
            sa.Boolean(),
            nullable=False,
            comment="Only looks at what would come over, and stores nothing",
        ),
        sa.Column(
            "allow_missing_files", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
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
        sa.Column("started_by", UUID, nullable=True, comment="Owns the projects that come over"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "status IN ('waiting', 'running', 'done', 'stopped', 'failed')",
            name="ck_cvat_imports_status",
        ),
        sa.ForeignKeyConstraint(["started_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_cvat_imports_created_at", "cvat_imports", ["created_at"])
    op.create_table(
        "cvat_import_projects",
        sa.Column("import_id", UUID, nullable=False),
        sa.Column(
            "cvat_id", sa.Integer(), nullable=False, comment="0 for the tasks without a project"
        ),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column(
            "state",
            sa.String(20),
            server_default=sa.text("'waiting'"),
            nullable=False,
            comment="waiting, working, checked, imported, here, failed or stopped",
        ),
        sa.Column("step", sa.String(20), nullable=True, comment="reading, pictures or storing"),
        sa.Column("done", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("total", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column(
            "message", sa.String(500), nullable=True, comment="Why it failed, worded for the user"
        ),
        sa.Column(
            "report", postgresql.JSONB(), nullable=True, comment="What came over and what did not"
        ),
        sa.Column("project_id", sa.Integer(), nullable=True, comment="The project here"),
        sa.CheckConstraint(
            "state IN ('waiting', 'working', 'checked', 'imported', 'here', 'failed', 'stopped')",
            name="ck_cvat_import_projects_state",
        ),
        sa.ForeignKeyConstraint(["import_id"], ["cvat_imports.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("import_id", "cvat_id"),
    )


def downgrade() -> None:
    op.drop_table("cvat_import_projects")
    op.drop_table("cvat_imports")
