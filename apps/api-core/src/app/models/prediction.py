"""SQLAlchemy Core models for what models suggest and nobody has decided on yet.

A suggestion is not a label. It lies in a table of its own, so that every count, filter, review and export, which read `detections` and `segmentations`, sees it only once a person has accepted it and it has become a label there.
"""

from sqlalchemy import (
    CheckConstraint,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Table,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID

from app.helpers.database import metadata

prediction_runs = Table(
    "prediction_runs",
    metadata,
    Column(
        "id",
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    ),
    Column(
        "project_id",
        Integer,
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
    ),
    Column(
        "model_id",
        String(64),
        nullable=False,
        comment="Id of the registered model or 'sam3'. No foreign key: the run outlives the model",
    ),
    Column("model_name", String(255), nullable=False, comment="Its name at the time"),
    Column(
        "settings",
        JSONB,
        nullable=False,
        server_default=text("'{}'::jsonb"),
        comment="What it was asked, such as the prompt, the threshold and the label mapping",
    ),
    Column(
        "created_by",
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    ),
    Column(
        "created_at",
        DateTime(timezone=True),
        nullable=False,
        server_default=text("now()"),
    ),
    Index("ix_prediction_runs_project_id", "project_id"),
)

predictions = Table(
    "predictions",
    metadata,
    Column(
        "id",
        UUID(as_uuid=True),
        primary_key=True,
        server_default=text("gen_random_uuid()"),
    ),
    Column(
        "run_id",
        UUID(as_uuid=True),
        ForeignKey("prediction_runs.id", ondelete="CASCADE"),
        nullable=False,
    ),
    Column(
        "image_id",
        UUID(as_uuid=True),
        ForeignKey("images.id", ondelete="CASCADE"),
        nullable=False,
        comment="The image of a job: each job decides for itself",
    ),
    Column(
        "label_id",
        UUID(as_uuid=True),
        ForeignKey("labels.id", ondelete="CASCADE"),
        nullable=False,
    ),
    Column("x_min", Float, nullable=False, comment="Left edge (0-1)"),
    Column("y_min", Float, nullable=False, comment="Top edge (0-1)"),
    Column("x_max", Float, nullable=False, comment="Right edge (0-1)"),
    Column("y_max", Float, nullable=False, comment="Bottom edge (0-1)"),
    Column(
        "polygon",
        JSONB(none_as_null=True),
        nullable=True,
        comment="Array of [x, y] normalized coordinates; empty for a box",
    ),
    Column("confidence", Float, nullable=True, comment="Empty when the model does not say"),
    Column(
        "state",
        String(20),
        nullable=False,
        server_default=text("'open'"),
        comment="open, accepted, corrected or rejected",
    ),
    Column(
        "decided_by",
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    ),
    Column("decided_at", DateTime(timezone=True), nullable=True),
    CheckConstraint(
        "state IN ('open', 'accepted', 'corrected', 'rejected')", name="ck_predictions_state"
    ),
    Index("ix_predictions_image_id", "image_id", "state"),
    Index("ix_predictions_run_id", "run_id"),
    Index("ix_predictions_label_id", "label_id"),
)
