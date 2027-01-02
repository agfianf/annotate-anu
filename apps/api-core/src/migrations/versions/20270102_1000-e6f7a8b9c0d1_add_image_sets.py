"""add temporary sets, shared by the people of a project

Revision ID: e6f7a8b9c0d1
Revises: d5e6f7a8b9c0
Create Date: 2027-01-02 10:00:00.000000

Only new tables, so nothing that is there is read, changed or locked for longer than the foreign keys take.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "e6f7a8b9c0d1"
down_revision = "d5e6f7a8b9c0"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)


def moment(name: str, comment: str | None = None) -> sa.Column:
    return sa.Column(
        name,
        sa.DateTime(timezone=True),
        nullable=False,
        server_default=sa.text("now()"),
        comment=comment,
    )


def belongs_to(name: str, target: str, type_=UUID, **options) -> sa.Column:
    return sa.Column(name, type_, sa.ForeignKey(target, ondelete="CASCADE"), **options)


def by_user(name: str) -> sa.Column:
    return sa.Column(name, UUID, sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)


def upgrade() -> None:
    op.create_table(
        "image_sets",
        sa.Column("id", UUID, primary_key=True, server_default=sa.text("gen_random_uuid()")),
        belongs_to("project_id", "projects.id", sa.Integer, nullable=False),
        sa.Column(
            "name",
            sa.Text,
            nullable=False,
            comment="The filters in words, or how many were selected",
        ),
        sa.Column(
            "explore",
            postgresql.JSONB,
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
            comment="Address of Explore it was made from, to go back to its filters",
        ),
        by_user("created_by"),
        sa.Column(
            "made_with", sa.Integer, nullable=False, comment="How many images it was made with"
        ),
        sa.Column(
            "image_count",
            sa.Integer,
            nullable=False,
            comment="How many were put in. Fewer are left when images were deleted from the project",
        ),
        moment("created_at"),
        moment("changed_at", "When other images or matches were in it for the last time"),
        moment("used_at", "When somebody made it, opened an image of it or added to it"),
        sa.Column(
            "archived_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="When somebody put it away. One that nobody used for 14 days counts as archived without this",
        ),
    )
    op.create_index("ix_image_sets_project_id", "image_sets", ["project_id"])
    op.create_table(
        "image_set_additions",
        sa.Column("id", sa.BigInteger, sa.Identity(), primary_key=True),
        belongs_to("set_id", "image_sets.id", nullable=False),
        by_user("user_id"),
        sa.Column(
            "why",
            sa.Text,
            nullable=False,
            comment="What its matches have in common, in words",
        ),
        sa.Column("without_job", sa.Integer, nullable=False, server_default=sa.text("0")),
        sa.Column("over_limit", sa.Integer, nullable=False, server_default=sa.text("0")),
        moment("created_at"),
    )
    op.create_index("ix_image_set_additions_set_id", "image_set_additions", ["set_id"])
    op.create_table(
        "image_set_images",
        belongs_to("addition_id", "image_set_additions.id", sa.BigInteger, primary_key=True),
        belongs_to("image_id", "images.id", primary_key=True, comment="An image in a job"),
        sa.Column("position", sa.Integer, nullable=False),
        sa.Column(
            "matches",
            postgresql.ARRAY(UUID),
            nullable=False,
            server_default=sa.text("'{}'"),
            comment="Boxes and polygons that were asked for. Some may be deleted since",
        ),
    )
    op.create_index("ix_image_set_images_image_id", "image_set_images", ["image_id"])
    op.create_table(
        "image_set_opened",
        belongs_to("set_id", "image_sets.id", primary_key=True),
        belongs_to("user_id", "users.id", primary_key=True),
        belongs_to("image_id", "images.id", primary_key=True),
    )
    op.create_index("ix_image_set_opened_image_id", "image_set_opened", ["image_id"])
    op.create_index("ix_image_set_opened_user_id", "image_set_opened", ["user_id"])
    op.create_table(
        "image_set_limits",
        belongs_to("project_id", "projects.id", sa.Integer, primary_key=True),
        sa.Column("max_sets", sa.Integer, nullable=False, comment="Without a row here it is 200"),
    )


def downgrade() -> None:
    for table in ("limits", "opened", "images", "additions"):
        op.drop_table(f"image_set_{table}")
    op.drop_table("image_sets")
