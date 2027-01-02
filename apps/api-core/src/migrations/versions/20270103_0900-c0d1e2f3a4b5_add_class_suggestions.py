"""add what models suggest as the class of an image

Revision ID: c0d1e2f3a4b5
Revises: b9c0d1e2f3a4
Create Date: 2027-01-03 09:00:00.000000

Empty at first. Tags that are on images already stay as they are, without a suggestion they came from.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "c0d1e2f3a4b5"
down_revision = "b9c0d1e2f3a4"
branch_labels = None
depends_on = None


def _reference(name: str, to: str, *, nullable: bool = False) -> sa.Column:
    return sa.Column(
        name,
        postgresql.UUID(as_uuid=True),
        sa.ForeignKey(to, ondelete="SET NULL" if nullable else "CASCADE"),
        nullable=nullable,
    )


def upgrade() -> None:
    op.create_table(
        "class_suggestions",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        _reference("run_id", "prediction_runs.id"),
        sa.Column(
            "model_id",
            sa.String(64),
            nullable=False,
            comment="As in the run, for the index that allows one open suggestion per model",
        ),
        sa.Column(
            "project_id",
            sa.Integer,
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        _reference("shared_image_id", "shared_images.id"),
        _reference("category_id", "tag_categories.id"),
        _reference("tag_id", "tags.id"),
        sa.Column(
            "confidence", sa.Float, nullable=True, comment="Empty when the model does not say"
        ),
        sa.Column(
            "state",
            sa.String(20),
            nullable=False,
            server_default=sa.text("'open'"),
            comment="open, accepted, corrected or rejected",
        ),
        _reference("decided_by", "users.id", nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(
            "state IN ('open', 'accepted', 'corrected', 'rejected')",
            name="ck_class_suggestions_state",
        ),
    )
    op.create_index(
        "ix_class_suggestions_open",
        "class_suggestions",
        ["project_id", "shared_image_id", "category_id", "model_id"],
        unique=True,
        postgresql_where=sa.text("state = 'open'"),
    )
    op.create_index(
        "ix_class_suggestions_image", "class_suggestions", ["shared_image_id", "project_id"]
    )
    for column in ("run_id", "tag_id", "category_id"):
        op.create_index(f"ix_class_suggestions_{column}", "class_suggestions", [column])
    op.add_column(
        "shared_image_tags",
        sa.Column(
            "suggestion_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("class_suggestions.id", ondelete="SET NULL"),
            nullable=True,
            comment="The suggestion of a model that somebody accepted",
        ),
    )
    op.create_index(
        "ix_shared_image_tags_suggestion",
        "shared_image_tags",
        ["suggestion_id"],
        postgresql_where=sa.text("suggestion_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("ix_shared_image_tags_suggestion", table_name="shared_image_tags")
    op.drop_column("shared_image_tags", "suggestion_id")
    op.drop_table("class_suggestions")
