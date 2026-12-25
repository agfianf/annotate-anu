"""add when a user's password last changed

Access tokens from before that time are refused. It stays empty for everybody until they change their password, so nobody is signed out by the upgrade.

Revision ID: y0f1a2b3c4d5
Revises: x9e0f1a2b3c4
Create Date: 2026-12-26 00:00:00.000000
"""

import sqlalchemy as sa
from alembic import op

revision = "y0f1a2b3c4d5"
down_revision = "x9e0f1a2b3c4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "password_changed_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="Access tokens from before this are refused. Empty when the password never changed",
        ),
    )


def downgrade() -> None:
    op.drop_column("users", "password_changed_at")
