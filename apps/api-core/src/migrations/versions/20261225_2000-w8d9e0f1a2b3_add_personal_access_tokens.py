"""add personal access tokens

A program can act as a user without their password. Only a hash of each token is stored.

Revision ID: w8d9e0f1a2b3
Revises: v7c8d9e0f1a2
Create Date: 2026-12-25 20:00:00.000000
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "w8d9e0f1a2b3"
down_revision = "v7c8d9e0f1a2"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.create_table(
        "personal_access_tokens",
        sa.Column("id", UUID, server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("user_id", UUID, nullable=False, comment="Whose rights the token has"),
        sa.Column("name", sa.String(100), nullable=False, comment="What the owner uses it for"),
        sa.Column(
            "token_hash",
            sa.String(64),
            nullable=False,
            comment="SHA256 hash of the token, which itself is stored nowhere",
        ),
        sa.Column(
            "is_read_only",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
            comment="Refused by every route that can change something",
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "last_used_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="Accurate to about a minute",
        ),
        sa.Column(
            "revoked_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="When the owner withdrew it",
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token_hash"),
    )
    op.create_index("ix_personal_access_tokens_user_id", "personal_access_tokens", ["user_id"])


def downgrade() -> None:
    op.drop_table("personal_access_tokens")
