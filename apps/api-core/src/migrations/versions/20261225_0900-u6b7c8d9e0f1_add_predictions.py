"""add predictions

What a model suggests gets a table of its own and becomes a label only when a person accepts it. A label made from a suggestion names it in `prediction_id`. Shapes that models added before stay what they are; they are recognised by a `source` of `model:...` without a `prediction_id`.

Revision ID: u6b7c8d9e0f1
Revises: t5a6b7c8d9e0
Create Date: 2026-12-25 09:00:00.000000
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "u6b7c8d9e0f1"
down_revision = "t5a6b7c8d9e0"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)
NEW_ID = sa.text("gen_random_uuid()")


def upgrade() -> None:
    op.create_table(
        "prediction_runs",
        sa.Column("id", UUID, server_default=NEW_ID, nullable=False),
        sa.Column("project_id", sa.Integer(), nullable=False),
        sa.Column(
            "model_id",
            sa.String(64),
            nullable=False,
            comment="Id of the registered model or 'sam3'. No foreign key: the run outlives the model",
        ),
        sa.Column("model_name", sa.String(255), nullable=False, comment="Its name at the time"),
        sa.Column(
            "settings",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
            comment="What it was asked, such as the prompt, the threshold and the label mapping",
        ),
        sa.Column("created_by", UUID, nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_prediction_runs_project_id", "prediction_runs", ["project_id"])

    op.create_table(
        "predictions",
        sa.Column("id", UUID, server_default=NEW_ID, nullable=False),
        sa.Column("run_id", UUID, nullable=False),
        sa.Column(
            "image_id",
            UUID,
            nullable=False,
            comment="The image of a job: each job decides for itself",
        ),
        sa.Column("label_id", UUID, nullable=False),
        sa.Column("x_min", sa.Float(), nullable=False, comment="Left edge (0-1)"),
        sa.Column("y_min", sa.Float(), nullable=False, comment="Top edge (0-1)"),
        sa.Column("x_max", sa.Float(), nullable=False, comment="Right edge (0-1)"),
        sa.Column("y_max", sa.Float(), nullable=False, comment="Bottom edge (0-1)"),
        sa.Column(
            "polygon",
            postgresql.JSONB(),
            nullable=True,
            comment="Array of [x, y] normalized coordinates; empty for a box",
        ),
        sa.Column(
            "confidence", sa.Float(), nullable=True, comment="Empty when the model does not say"
        ),
        sa.Column(
            "state",
            sa.String(20),
            server_default=sa.text("'open'"),
            nullable=False,
            comment="open, accepted, corrected or rejected",
        ),
        sa.Column("decided_by", UUID, nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "state IN ('open', 'accepted', 'corrected', 'rejected')", name="ck_predictions_state"
        ),
        sa.ForeignKeyConstraint(["run_id"], ["prediction_runs.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["image_id"], ["images.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["label_id"], ["labels.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["decided_by"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_predictions_image_id", "predictions", ["image_id", "state"])
    op.create_index("ix_predictions_run_id", "predictions", ["run_id"])
    op.create_index("ix_predictions_label_id", "predictions", ["label_id"])

    for table in ("detections", "segmentations"):
        op.add_column(
            table,
            sa.Column(
                "prediction_id",
                UUID,
                sa.ForeignKey(
                    "predictions.id", name=f"fk_{table}_prediction_id", ondelete="SET NULL"
                ),
                nullable=True,
                comment="The suggestion a person accepted as this label",
            ),
        )
        op.create_index(
            f"ix_{table}_prediction_id",
            table,
            ["prediction_id"],
            unique=True,
            postgresql_where=sa.text("prediction_id IS NOT NULL"),
        )


def downgrade() -> None:
    for table in ("detections", "segmentations"):
        op.drop_index(f"ix_{table}_prediction_id", table_name=table)
        op.drop_column(table, "prediction_id")
    op.drop_table("predictions")
    op.drop_table("prediction_runs")
