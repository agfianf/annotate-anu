"""add what the pixels of single boxes and polygons measure

Revision ID: d5e6f7a8b9c0
Revises: c4d5e6f7a8b9
Create Date: 2027-01-01 22:00:00.000000

An object that is moved or drawn anew has other pixels. Shapes are written in many places (the canvas, imports, accepted suggestions), so Postgres itself forgets the old numbers, and none of these places has to think of it.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "d5e6f7a8b9c0"
down_revision = "c4d5e6f7a8b9"
branch_labels = None
depends_on = None

#: The columns that say where an object is, for each table
PLACES = {
    "detections": ("image_id", "x_min", "y_min", "x_max", "y_max", "rotation"),
    "segmentations": (
        "image_id",
        "polygon",
        "bbox_x_min",
        "bbox_y_min",
        "bbox_x_max",
        "bbox_y_max",
    ),
}


def upgrade() -> None:
    for table, place in PLACES.items():
        measures = f"{table.removesuffix('s')}_measures"
        op.create_table(
            measures,
            sa.Column(
                "object_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey(f"{table}.id", ondelete="CASCADE"),
                primary_key=True,
            ),
            sa.Column("red", sa.Float, comment="Average red inside the object (0-1)"),
            sa.Column("green", sa.Float, comment="Average green inside the object (0-1)"),
            sa.Column("blue", sa.Float, comment="Average blue inside the object (0-1)"),
            sa.Column("brightness", sa.Float, comment="Average of all three (0-1)"),
            sa.Column("contrast", sa.Float, comment="Standard deviation of the pixels (0-1)"),
            sa.Column(
                "laplacian",
                sa.Float,
                comment="Sharpness without an upper end: the variance of the Laplacian",
            ),
            sa.Column(
                "pixel_histogram",
                postgresql.ARRAY(sa.SmallInteger),
                comment="Of 10,000 pixels, how many are in each of 32 steps of red, then of green, then of blue",
            ),
            sa.Column(
                "measured_at",
                sa.DateTime(timezone=True),
                nullable=False,
                server_default=sa.text("now()"),
            ),
        )
        op.execute(f"""
            CREATE FUNCTION forget_{measures}() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                DELETE FROM {measures} WHERE object_id = NEW.id;
                RETURN NULL;
            END $$
        """)
        before, after = (", ".join(f"{row}.{column}" for column in place) for row in ("OLD", "NEW"))
        op.execute(f"""
            CREATE TRIGGER forget_measures AFTER UPDATE OF {", ".join(place)} ON {table}
            FOR EACH ROW WHEN (({before}) IS DISTINCT FROM ({after}))
            EXECUTE FUNCTION forget_{measures}()
        """)


def downgrade() -> None:
    for table in reversed(PLACES):
        measures = f"{table.removesuffix('s')}_measures"
        op.execute(f"DROP TRIGGER forget_measures ON {table}")
        op.execute(f"DROP FUNCTION forget_{measures}()")
        op.drop_table(measures)
