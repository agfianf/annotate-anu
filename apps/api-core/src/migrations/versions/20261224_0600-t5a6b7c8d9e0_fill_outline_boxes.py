"""fill in the boxes of stored outlines

Outlines have columns for their box, and box exports, the Explore overlay, the position heatmap and QC crops read them, but nothing ever wrote them. The API now does so on every save. This fills them in for the outlines stored before.

Revision ID: t5a6b7c8d9e0
Revises: s4f5a6b7c8d9
Create Date: 2026-12-24 06:00:00.000000
"""

from alembic import op

revision = "t5a6b7c8d9e0"
down_revision = "s4f5a6b7c8d9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # A polygon can be SQL NULL, JSON null or, for a mask, missing: only lists of [x, y] numbers count.
    op.execute(
        """
        UPDATE segmentations AS target
        SET bbox_x_min = box.x_min, bbox_y_min = box.y_min, bbox_x_max = box.x_max, bbox_y_max = box.y_max
        FROM (
            SELECT outline.id, min(point.x) AS x_min, min(point.y) AS y_min, max(point.x) AS x_max, max(point.y) AS y_max
            FROM segmentations AS outline
            CROSS JOIN LATERAL jsonb_array_elements(
                CASE WHEN jsonb_typeof(outline.polygon) = 'array' THEN outline.polygon ELSE '[]'::jsonb END
            ) AS pair(value)
            CROSS JOIN LATERAL (
                SELECT
                    CASE WHEN jsonb_typeof(pair.value -> 0) = 'number' THEN (pair.value ->> 0)::float8 END AS x,
                    CASE WHEN jsonb_typeof(pair.value -> 1) = 'number' THEN (pair.value ->> 1)::float8 END AS y
            ) AS point
            WHERE outline.bbox_x_min IS NULL AND point.x IS NOT NULL AND point.y IS NOT NULL
            GROUP BY outline.id
        ) AS box
        WHERE target.id = box.id
        """
    )


def downgrade() -> None:
    # The schema is unchanged and the older code reads filled-in boxes as well, so there is nothing to take back.
    pass
