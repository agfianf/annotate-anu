"""add the boards of the project overview, private notes and what needs a look

Revision ID: a8b9c0d1e2f3
Revises: f7a8b9c0d1e2
Create Date: 2027-01-02 15:00:00.000000

Only new tables. `look_findings` is written anew by each run and can be emptied at any time.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "a8b9c0d1e2f3"
down_revision = "f7a8b9c0d1e2"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)


def belongs_to(name: str, target: str, type_=UUID, **options) -> sa.Column:
    return sa.Column(name, type_, sa.ForeignKey(target, ondelete="CASCADE"), **options)


def moment(name: str) -> sa.Column:
    return sa.Column(
        name, sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")
    )


def upgrade() -> None:
    op.create_table(
        "project_boards",
        sa.Column("id", sa.BigInteger, sa.Identity(), primary_key=True),
        belongs_to("project_id", "projects.id", sa.Integer, nullable=False),
        belongs_to("user_id", "users.id", nullable=True),
        sa.Column(
            "role",
            sa.String(20),
            nullable=True,
            comment="Instead of a user: where everybody with this role starts",
        ),
        sa.Column("panels", postgresql.JSONB, nullable=False),
        sa.Column(
            "updated_by", UUID, sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True
        ),
        moment("updated_at"),
        sa.CheckConstraint("num_nonnulls(user_id, role) = 1", name="of_a_user_or_a_role"),
        sa.UniqueConstraint("project_id", "user_id", name="uq_project_boards_user"),
        sa.UniqueConstraint("project_id", "role", name="uq_project_boards_role"),
    )
    op.create_index("ix_project_boards_user_id", "project_boards", ["user_id"])
    op.create_table(
        "project_notes",
        belongs_to("project_id", "projects.id", sa.Integer, primary_key=True),
        belongs_to("user_id", "users.id", primary_key=True),
        sa.Column("body", sa.Text, nullable=False),
        moment("updated_at"),
    )
    op.create_index("ix_project_notes_user_id", "project_notes", ["user_id"])
    op.create_table(
        "look_runs",
        belongs_to("project_id", "projects.id", sa.Integer, primary_key=True),
        moment("requested_at"),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("error", sa.Text, nullable=True),
    )
    op.create_table(
        "look_findings",
        sa.Column("id", sa.BigInteger, sa.Identity(), primary_key=True),
        belongs_to("project_id", "projects.id", sa.Integer, nullable=False),
        sa.Column(
            "kind",
            sa.String(20),
            nullable=False,
            comment="twice, large, speck, unsure, empty or bad_image",
        ),
        belongs_to("image_id", "images.id", nullable=False),
        sa.Column(
            "object_kind",
            sa.String(20),
            nullable=True,
            comment="detections or segmentations. Null when the finding is about the image",
        ),
        sa.Column("object_id", UUID, nullable=True),
        sa.Column(
            "other_kind", sa.String(20), nullable=True, comment="Of the second shape of `twice`"
        ),
        sa.Column("other_id", UUID, nullable=True),
        belongs_to("label_id", "labels.id", nullable=True),
        sa.Column(
            "value",
            sa.Float,
            nullable=True,
            comment="How much they overlap, how many times the usual size, or how sure the model was",
        ),
        sa.Column("detail", sa.String(40), nullable=True, comment="What is bad about an image"),
    )
    op.create_index("ix_look_findings_project_kind", "look_findings", ["project_id", "kind"])
    op.create_index("ix_look_findings_image_id", "look_findings", ["image_id"])
    op.create_index("ix_look_findings_label_id", "look_findings", ["label_id"])


def downgrade() -> None:
    for name in ("look_findings", "look_runs", "project_notes", "project_boards"):
        op.drop_table(name)
