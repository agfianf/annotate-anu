"""measures for the boards of Explore

Revision ID: c4d5e6f7a8b9
Revises: b3c4d5e6f7a8
Create Date: 2027-01-01 18:00:00.000000

What an outline measures is worked out by Postgres itself, in generated columns. Outlines are written in many places (the canvas, imports, accepted suggestions), and this way none of them can forget it.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "c4d5e6f7a8b9"
down_revision = "b3c4d5e6f7a8"
branch_labels = None
depends_on = None

POINT_COUNT = """
CREATE FUNCTION polygon_point_count(polygon jsonb) RETURNS integer
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
    SELECT CASE WHEN jsonb_typeof(polygon) = 'array' AND jsonb_array_length(polygon) > 0 THEN jsonb_array_length(polygon) END
$$
"""

# Points that are no pair of numbers are passed over, so that an old row with one cannot stop the migration
POINTS = """
    SELECT array_agg(least(greatest((point ->> 0)::float8, 0), 1) ORDER BY place), array_agg(least(greatest((point ->> 1)::float8, 0), 1) ORDER BY place), count(*)
    INTO xs, ys, points
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(polygon) = 'array' THEN polygon ELSE '[]' END) WITH ORDINALITY AS list(point, place)
    WHERE jsonb_typeof(point) = 'array' AND jsonb_typeof(point -> 0) = 'number' AND jsonb_typeof(point -> 1) = 'number';
    IF points < 3 THEN RETURN NULL; END IF;
"""

AREA = f"""
CREATE FUNCTION polygon_area(polygon jsonb) RETURNS double precision
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS $$
DECLARE
    xs float8[]; ys float8[]; points integer;
    before integer; twice float8 := 0;
BEGIN
{POINTS}
    before := points;
    FOR i IN 1..points LOOP
        twice := twice + xs[before] * ys[i] - xs[i] * ys[before];
        before := i;
    END LOOP;
    RETURN abs(twice) / 2;
END $$
"""

CELLS = f"""
CREATE FUNCTION polygon_cells(polygon jsonb) RETURNS bit(768)
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS $$
-- The cells of a grid of 32 columns and 24 rows that the outline touches or has inside. Cell (column, row) is bit row * 32 + column, from the left.
DECLARE
    xs float8[]; ys float8[]; points integer;
    rows bigint[] := array_fill(0::bigint, ARRAY[24]);
    crossings float8[];
    before integer; x1 float8; y1 float8; x2 float8; y2 float8; slope float8;
    low float8; high float8; first integer; last integer; middle float8;
    cells bit varying := ''::bit varying;
BEGIN
{POINTS}
    -- Every side, cut at the lines between the rows
    before := points;
    FOR i IN 1..points LOOP
        IF ys[before] <= ys[i] THEN
            x1 := xs[before] * 32; y1 := ys[before] * 24; x2 := xs[i] * 32; y2 := ys[i] * 24;
        ELSE
            x1 := xs[i] * 32; y1 := ys[i] * 24; x2 := xs[before] * 32; y2 := ys[before] * 24;
        END IF;
        slope := CASE WHEN y2 > y1 THEN (x2 - x1) / (y2 - y1) ELSE 0 END;
        FOR line IN least(floor(y1)::integer, 23)..least(greatest(floor(y1)::integer, ceil(y2)::integer - 1), 23) LOOP
            IF y2 > y1 THEN
                low := x1 + (greatest(y1, line) - y1) * slope;
                -- Exactly where the side ends, which the slope may miss by the last decimal
                high := CASE WHEN y2 <= line + 1 THEN x2 ELSE x1 + (line + 1 - y1) * slope END;
            ELSE
                low := x1; high := x2;
            END IF;
            first := least(greatest(floor(least(low, high))::integer, 0), 31);
            last := least(greatest(ceil(greatest(low, high))::integer - 1, first), 31);
            rows[line + 1] := rows[line + 1] | (((1::bigint << (last - first + 1)) - 1) << (31 - last));
        END LOOP;
        before := i;
    END LOOP;
    -- No side goes through the cells that are left, so each is inside or outside as a whole, and its middle tells which
    FOR line IN 0..23 LOOP
        -- An outline that reaches into a row has a side there
        IF rows[line + 1] <> 0 THEN
            middle := (line + 0.5) / 24;
            crossings := '{{}}';
            before := points;
            FOR i IN 1..points LOOP
                IF (ys[before] > middle) <> (ys[i] > middle) THEN
                    crossings := crossings || (xs[before] + (middle - ys[before]) * (xs[i] - xs[before]) / (ys[i] - ys[before])) * 32;
                END IF;
                before := i;
            END LOOP;
            IF cardinality(crossings) > 0 THEN
                SELECT array_agg(x ORDER BY x) INTO crossings FROM unnest(crossings) AS x;
                FOR pair IN 1..cardinality(crossings) / 2 LOOP
                    first := least(floor(crossings[pair * 2 - 1])::integer, 31);
                    last := least(greatest(ceil(crossings[pair * 2])::integer - 1, first), 31);
                    rows[line + 1] := rows[line + 1] | (((1::bigint << (last - first + 1)) - 1) << (31 - last));
                END LOOP;
            END IF;
        END IF;
        cells := cells || rows[line + 1]::bit(32);
    END LOOP;
    RETURN cells::bit(768);
END $$
"""


MEASURES = (
    ("point_count", "integer", "polygon_point_count", "Points of the outline"),
    (
        "area_share",
        "double precision",
        "polygon_area",
        "Part of the image inside the outline (0-1). Unlike `area`, which callers fill in as they like",
    ),
    (
        "cells",
        "bit(768)",
        "polygon_cells",
        "Cells of a grid of 32 columns and 24 rows that the outline covers, row by row",
    ),
)


def upgrade() -> None:
    for function in (POINT_COUNT, AREA, CELLS):
        op.execute(function)
    # In one statement, so that Postgres writes the table anew once and not for every column
    columns = ", ".join(
        f"ADD COLUMN {name} {kind} GENERATED ALWAYS AS ({function}(polygon)) STORED"
        for name, kind, function, _ in MEASURES
    )
    op.execute(f"ALTER TABLE segmentations {columns}")
    for name, _, _, comment in MEASURES:
        op.execute(f"COMMENT ON COLUMN segmentations.{name} IS '{comment}'")
    op.add_column(
        "image_quality_metrics",
        sa.Column(
            "laplacian_variance",
            sa.Float,
            nullable=True,
            comment="Sharpness without an upper end: the variance of the Laplacian. `sharpness` is this divided by 500, at most 1",
        ),
    )
    op.add_column(
        "image_quality_metrics",
        sa.Column(
            "pixel_histogram",
            postgresql.ARRAY(sa.SmallInteger),
            nullable=True,
            comment="Of 10,000 pixels, how many are in each of 32 steps of red, then of green, then of blue. Null: not measured yet. Empty: could not be measured",
        ),
    )
    op.execute(
        "UPDATE image_quality_metrics SET laplacian_variance = sharpness * 500 WHERE sharpness < 1"
    )


def downgrade() -> None:
    op.drop_column("image_quality_metrics", "pixel_histogram")
    op.drop_column("image_quality_metrics", "laplacian_variance")
    op.execute(
        "ALTER TABLE segmentations "
        + ", ".join(f"DROP COLUMN {name}" for name, *_ in reversed(MEASURES))
    )
    for _, _, function, _ in reversed(MEASURES):
        op.execute(f"DROP FUNCTION {function}(jsonb)")
