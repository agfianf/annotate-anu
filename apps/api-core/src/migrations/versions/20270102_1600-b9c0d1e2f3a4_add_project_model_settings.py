"""add how each model is used in a project

Revision ID: b9c0d1e2f3a4
Revises: a8b9c0d1e2f3
Create Date: 2027-01-02 16:00:00.000000

Empty for every project, which means that each tool starts as before.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "b9c0d1e2f3a4"
down_revision = "a8b9c0d1e2f3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "projects",
        sa.Column(
            "model_settings",
            postgresql.JSONB,
            nullable=False,
            server_default=sa.text("'{}'"),
            comment="By model id: how sure it must be, what it draws, and the label of each class",
        ),
    )


def downgrade() -> None:
    op.drop_column("projects", "model_settings")
