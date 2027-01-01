"""add the verdict of a review to the images of a project

Revision ID: b3c4d5e6f7a8
Revises: a2b3c4d5e6f7
Create Date: 2027-01-01 12:00:00.000000
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "b3c4d5e6f7a8"
down_revision = "a2b3c4d5e6f7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "project_images",
        sa.Column(
            "review_state",
            sa.String(20),
            nullable=True,
            comment="Verdict of a review in Explore: good or needs_fix, null while nobody looked",
        ),
    )
    op.add_column(
        "project_images",
        sa.Column(
            "reviewed_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL", name="fk_project_images_reviewed_by"),
            nullable=True,
            comment="User who gave the verdict",
        ),
    )
    op.add_column(
        "project_images",
        sa.Column(
            "reviewed_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="When the verdict was given",
        ),
    )
    op.create_check_constraint(
        "ck_project_images_review_state",
        "project_images",
        "review_state IN ('good', 'needs_fix')",
    )
    op.create_index("ix_project_images_review", "project_images", ["project_id", "review_state"])


def downgrade() -> None:
    op.drop_index("ix_project_images_review", table_name="project_images")
    op.drop_constraint("ck_project_images_review_state", "project_images", type_="check")
    op.drop_column("project_images", "reviewed_at")
    op.drop_column("project_images", "reviewed_by")
    op.drop_column("project_images", "review_state")
