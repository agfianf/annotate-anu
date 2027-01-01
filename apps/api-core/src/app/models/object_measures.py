"""SQLAlchemy Core models for what the pixels of single boxes and polygons measure."""

from sqlalchemy import Column, DateTime, Float, ForeignKey, SmallInteger, Table, text
from sqlalchemy.dialects.postgresql import ARRAY, UUID

from app.helpers.database import metadata


def _measures_of(table: str) -> Table:
    """One row for each object that was measured. A row without numbers stands for an object whose image could not be read.

    Triggers of the migration d5e6f7a8b9c0 delete the row when the object gets another place or outline, so a row always belongs to the object as it is.
    """
    return Table(
        f"{table.removesuffix('s')}_measures",
        metadata,
        Column(
            "object_id",
            UUID(as_uuid=True),
            ForeignKey(f"{table}.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        Column("red", Float, nullable=True, comment="Average red inside the object (0-1)"),
        Column("green", Float, nullable=True, comment="Average green inside the object (0-1)"),
        Column("blue", Float, nullable=True, comment="Average blue inside the object (0-1)"),
        Column("brightness", Float, nullable=True, comment="Average of all three (0-1)"),
        Column("contrast", Float, nullable=True, comment="Standard deviation of the pixels (0-1)"),
        Column(
            "laplacian",
            Float,
            nullable=True,
            comment="Sharpness without an upper end: the variance of the Laplacian",
        ),
        Column(
            "pixel_histogram",
            ARRAY(SmallInteger),
            nullable=True,
            comment="Of 10,000 pixels, how many are in each of 32 steps of red, then of green, then of blue",
        ),
        Column(
            "measured_at", DateTime(timezone=True), nullable=False, server_default=text("now()")
        ),
    )


detection_measures = _measures_of("detections")
segmentation_measures = _measures_of("segmentations")
