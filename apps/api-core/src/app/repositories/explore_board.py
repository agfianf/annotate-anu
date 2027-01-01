"""The numbers behind the two boards of charts in Explore.

Two rules make a chart a way to choose images, and both differ from `repositories/analytics.py`:

- **A bar is a filter.** What it counts is what the gallery finds when its range is set as a filter on top of the others. Bars on the images board count images. Bars on the annotations board count boxes or polygons, and say beside it on how many images those are.
- **A chart leaves its own filter out** and follows all others. A range that is chosen therefore stays one among others, and can be widened or moved. The service decides which filters each call gets.

One board asks a dozen questions about the same images and objects, so both are looked up once and kept in temporary tables until the transaction ends, as `ImageScopeRepository.keep_scope` does.
"""

from collections import defaultdict
from collections.abc import Collection, Sequence
from uuid import UUID

import numpy as np
from sqlalchemy import (
    ARRAY,
    CTE,
    Column,
    ColumnElement,
    Float,
    Integer,
    MetaData,
    Select,
    Table,
    Text,
    Uuid,
    and_,
    case,
    cast,
    func,
    insert,
    literal,
    null,
    or_,
    select,
    text,
    union_all,
)
from sqlalchemy.dialects.postgresql import BIT, BYTEA
from sqlalchemy.ext.asyncio import AsyncConnection
from sqlalchemy.schema import CreateTable

from app.models.annotation import detections, segmentations
from app.models.data_management import project_images, shared_images
from app.models.image import images
from app.models.image_quality import image_quality_metrics
from app.repositories.image_quality import NOT_MEASURED
from app.repositories.image_scope import ImageScopeRepository
from app.repositories.project_image import (
    QUALITY_NUMBERS,
    ProjectImageRepository,
    has_dimensions,
    rounded_ratio,
)
from app.repositories.project_scope import in_project
from app.repositories.shape_filters import (
    BOX_BOTTOM,
    BOX_LEFT,
    BOX_RIGHT,
    BOX_TOP,
    NUMBERS,
    TABLES,
    Kind,
    any_object,
    kinds_needed,
    shapes,
)
from app.schemas.image_filters import REGION_COLUMNS, REGION_ROWS, ImageFilterParams

#: Name of a number and where its bars begin, apart from the first: that one has everything below
Edges = dict[str, Sequence[float]]

#: The cells a box covers, from the first to the last in both directions
SIDES = ("left", "top", "right", "bottom")
BOX_CELLS = (BOX_LEFT, BOX_TOP, BOX_RIGHT, BOX_BOTTOM)
CELLS = REGION_COLUMNS * REGION_ROWS

_quality = image_quality_metrics.c

#: Numbers of an image that need no check
FILE_NUMBERS: dict[str, ColumnElement] = {
    "file_size": shared_images.c.file_size_bytes,
    "aspect_ratio": case(
        (
            has_dimensions(),
            rounded_ratio(cast(shared_images.c.width, Float) / cast(shared_images.c.height, Float)),
        )
    ),
}


def _measured(picked: Table, *columns) -> Select:
    """The picked images whose check is done."""
    return (
        select(*columns)
        .select_from(picked.join(image_quality_metrics, _quality.shared_image_id == picked.c.id))
        .where(_quality.status == "completed")
    )


def _bar(number: ColumnElement, edges: Sequence[float]) -> ColumnElement[int]:
    """Which bar the number is in, from 0. An edge belongs to the bar that begins with it."""
    places = cast(literal([float(edge) for edge in edges], ARRAY(Float)), ARRAY(Float))
    return func.width_bucket(cast(number, Float), places, type_=Integer)


def _median(number: ColumnElement) -> ColumnElement[float]:
    return func.percentile_cont(0.5).within_group(cast(number, Float))


def _by_image(objects: Table, bar: ColumnElement[int]) -> Select:
    """The objects of each image in each bar. Counted again by bar, its rows are the images."""
    return select(bar.label("bar"), objects.c.image, func.count().label("objects")).group_by(
        "bar", objects.c.image
    )


class ExploreBoardRepository:
    """For one board: it remembers what it has looked up, so make a new one for the next."""

    def __init__(self, connection: AsyncConnection, project_id: int) -> None:
        self._connection, self._project_id = connection, project_id
        self._kept: dict[str, Table] = {}

    async def _keep(self, key: str, columns: dict, rows: Select) -> Table:
        if key not in self._kept:
            table = Table(
                f"board_{len(self._kept)}",
                MetaData(),
                *(Column(name, kind) for name, kind in columns.items()),
                prefixes=["TEMPORARY"],
                postgresql_on_commit="DROP",
            )
            await self._connection.execute(text(f"DROP TABLE IF EXISTS pg_temp.{table.name}"))
            await self._connection.execute(CreateTable(table))
            await self._connection.execute(insert(table).from_select(list(columns), rows))
            self._kept[key] = table
        return self._kept[key]

    async def _images(self, filters: ImageFilterParams) -> Table:
        """The images that match, each with a number, which is quicker to group by than its id."""
        picked = ProjectImageRepository.filtered_image_ids_subquery(
            self._project_id, filters
        ).subquery()
        is_new = filters.model_dump_json() not in self._kept
        table = await self._keep(
            filters.model_dump_json(),
            {"id": Uuid, "place": Integer},
            select(picked.c.id, func.row_number().over(order_by=picked.c.id)),
        )
        if is_new:
            # The ids are joined with large tables, for which Postgres has to know how many there are. Objects are only counted, and for those this takes longer than it saves
            await self._connection.execute(text(f"ANALYZE {table.name}"))
        return table

    async def _objects(
        self, kind: Kind, filters: ImageFilterParams, about: ImageFilterParams | None = None
    ) -> Table:
        """The boxes or polygons that are as `about` asks, on the images of `filters`. Left out, both are the same filters."""
        about = about or filters
        picked = await self._images(filters)
        numbers = {"size": Float, "ratio": Float, "width": Float, "height": Float}
        columns = {
            "label": TABLES[kind].c.label_id,
            **NUMBERS[kind],
            **({} if kind == "polygon" else dict(zip(SIDES, BOX_CELLS))),
            **({"cells": segmentations.c.cells} if kind == "polygon" else {}),
        }
        types = {"label": Uuid, "points": Integer, "fill": Float, "cells": BIT(CELLS)}
        types |= numbers | dict.fromkeys(SIDES, Integer)
        return await self._keep(
            f"{kind} {filters.model_dump_json()} {about.model_dump_json()}",
            {"image": Integer, **{name: types[name] for name in columns}},
            shapes(kind, self._project_id, about)
            .with_only_columns(picked.c.place, *columns.values())
            .join(picked, picked.c.id == images.c.shared_image_id),
        )

    async def extent(self) -> tuple[int, int]:
        """File size that 99 of 100 images of the project stay below, and the pixels of its largest image. The scales depend on these and not on the filters, so that bars do not move when a filter changes."""
        row = (
            await self._connection.execute(
                select(
                    func.percentile_disc(0.99).within_group(shared_images.c.file_size_bytes),
                    func.max(cast(shared_images.c.width, Float) * shared_images.c.height),
                )
                .select_from(
                    project_images.join(
                        shared_images, shared_images.c.id == project_images.c.shared_image_id
                    )
                )
                .where(project_images.c.project_id == self._project_id)
            )
        ).one()
        return int(row[0] or 0), int(row[1] or 0)

    # ------------------------------------------------------------------
    # Images
    # ------------------------------------------------------------------
    async def image_bars(
        self, filters: ImageFilterParams, edges: Edges
    ) -> tuple[dict[str, dict[int, int]], dict[str, float | None]]:
        """Images in each bar of each number, and the median of each number."""
        names = list(edges)
        picked = await self._images(filters)
        numbers = {**QUALITY_NUMBERS, **FILE_NUMBERS}
        row = (
            select(
                *(
                    # A number of an unfinished check is no result yet
                    (
                        case((_quality.status == "completed", numbers[name]))
                        if name in QUALITY_NUMBERS
                        else numbers[name]
                    ).label(name)
                    for name in names
                )
            )
            .select_from(
                picked.join(shared_images, shared_images.c.id == picked.c.id).outerjoin(
                    image_quality_metrics, _quality.shared_image_id == picked.c.id
                )
            )
            .cte("numbers")
        )
        counted = []
        for name in names:
            bar = _bar(row.c[name], edges[name])
            counted += [
                select(literal(name, Text), bar, func.count(), null().cast(Float))
                .where(row.c[name].isnot(None))
                .group_by(bar),
                select(
                    literal(name, Text), null().cast(Integer), func.count(), _median(row.c[name])
                ),
            ]
        bars: dict[str, dict[int, int]] = {name: {} for name in names}
        medians: dict[str, float | None] = {}
        for name, bar, count, median in await self._connection.execute(union_all(*counted)):
            if bar is None:
                medians[name] = median
            else:
                bars[name][bar] = count
        return bars, medians

    async def issue_counts(self, filters: ImageFilterParams) -> dict[str, int]:
        issue = func.jsonb_array_elements_text(_quality.issues).label("issue")
        found = _measured(await self._images(filters), issue).subquery()
        stmt = select(found.c.issue, func.count()).group_by(found.c.issue)
        return {name: count for name, count in await self._connection.execute(stmt)}

    async def tag_counts(self, filters: ImageFilterParams) -> dict[UUID, int]:
        picked = await self._images(filters)
        return await ImageScopeRepository.tag_counts(
            self._connection, self._project_id, select(picked.c.id)
        )

    async def sizes(self, filters: ImageFilterParams, limit: int) -> tuple[list[list[int]], int]:
        """Width, height and number of images, at most `limit` and the most frequent first. And how many images have a known size."""
        picked = await self._images(filters)
        width, height = shared_images.c.width, shared_images.c.height
        stmt = (
            select(width, height, func.count(), func.sum(func.count()).over())
            .select_from(picked.join(shared_images, shared_images.c.id == picked.c.id))
            .where(has_dimensions())
            .group_by(width, height)
            .order_by(func.count().desc(), width, height)
            .limit(limit)
        )
        rows = (await self._connection.execute(stmt)).all()
        return [list(row[:3]) for row in rows], int(rows[0][3]) if rows else 0

    async def colors(self, filters: ImageFilterParams, limit: int) -> tuple[list[list[float]], int]:
        """Average red, green and blue of at most `limit` images, spread evenly over all of them, and how many images have them."""
        row = (
            _measured(
                await self._images(filters),
                _quality.red_avg.label("red"),
                _quality.green_avg.label("green"),
                _quality.blue_avg.label("blue"),
                func.row_number().over(order_by=_quality.shared_image_id).label("place"),
                func.count().over().label("total"),
            )
            .where(_quality.red_avg.isnot(None))
            .subquery()
        )
        step = cast(func.greatest(func.ceil(row.c.total / float(limit)), 1), Integer)
        stmt = select(row.c.red, row.c.green, row.c.blue, row.c.total).where(
            cast(row.c.place - 1, Integer) % step == 0
        )
        found = (await self._connection.execute(stmt)).all()
        return [[round(part, 4) for part in color[:3]] for color in found], (
            found[0].total if found else 0
        )

    async def strongest_colors(self, filters: ImageFilterParams) -> list[int]:
        """Images in which red, green and blue is the strongest. Of several that are equal, the first."""
        channels = (_quality.red_avg, _quality.green_avg, _quality.blue_avg)
        strongest = case(
            *(
                (channel == func.greatest(*channels), place)
                for place, channel in enumerate(channels)
            )
        )
        found = _measured(
            await self._images(filters),
            *(func.count().filter(strongest == place) for place in range(3)),
        )
        return list((await self._connection.execute(found)).one())

    async def pixels(self, filters: ImageFilterParams) -> tuple[list[float], int]:
        """Part of all pixels in each of 32 steps of red, green and blue, every image counting the same. And how many images these are."""
        histogram = _quality.pixel_histogram
        found = (
            _measured(await self._images(filters), histogram.label("steps"))
            .where(func.cardinality(histogram) > 0)
            .cte("histograms")
        )
        step = (
            func.unnest(found.c.steps)
            .table_valued("share", with_ordinality="place", name="step")
            .render_derived()
        )
        stmt = (
            select(step.c.place, func.avg(cast(step.c.share, Float)), func.count())
            .select_from(found.join(step, literal(True)))
            .group_by(step.c.place)
            .order_by(step.c.place)
        )
        rows = (await self._connection.execute(stmt)).all()
        return [share / 10_000 for _, share, _ in rows], rows[0][2] if rows else 0

    async def check_counts(self, filters: ImageFilterParams) -> dict[str, int]:
        """How far the check of these images is: `measured`, `failed`, and `waiting`, which is everything a new run would look at. An image measured before there were histograms is both measured and waiting."""
        picked = await self._images(filters)
        row = (
            await self._connection.execute(
                select(
                    func.count().label("images"),
                    func.count().filter(_quality.status == "completed").label("measured"),
                    func.count().filter(_quality.status == "failed").label("failed"),
                    func.count().filter(or_(_quality.id.is_(None), NOT_MEASURED)).label("waiting"),
                ).select_from(
                    picked.outerjoin(image_quality_metrics, _quality.shared_image_id == picked.c.id)
                )
            )
        ).one()
        return dict(row._mapping)

    # ------------------------------------------------------------------
    # Boxes and polygons
    # ------------------------------------------------------------------
    async def object_bars(
        self, filters: ImageFilterParams, edges: Edges
    ) -> tuple[dict[str, dict[int, tuple[int, int]]], dict[str, float | None]]:
        """Objects and their images in each bar, by the name of the filter (`box_size`, `polygon_fill`), and the median of each number."""
        counted = []
        for name in edges:
            kind, number = name.split("_", 1)
            value = (await self._objects(kind, filters)).c[number]
            by_image = _by_image(value.table, _bar(value, edges[name])).subquery()
            counted += [
                select(
                    literal(name, Text),
                    by_image.c.bar,
                    func.sum(by_image.c.objects).cast(Integer),
                    func.count(),
                    null().cast(Float),
                )
                .where(by_image.c.bar.isnot(None))
                .group_by(by_image.c.bar),
                select(
                    literal(name, Text),
                    null().cast(Integer),
                    func.count(),
                    func.count(),
                    _median(value),
                ),
            ]
        bars: dict[str, dict[int, tuple[int, int]]] = {name: {} for name in edges}
        medians: dict[str, float | None] = {}
        for name, bar, objects, on_images, median in await self._connection.execute(
            union_all(*counted)
        ):
            if bar is None:
                medians[name] = median
            else:
                bars[name][bar] = (objects, on_images)
        return bars, medians

    async def box_extent(
        self, filters: ImageFilterParams, edges: Sequence[float]
    ) -> list[tuple[int, int, int, int]]:
        """Boxes by width and height: the two cells, the boxes and their images."""
        boxes = await self._objects("box", filters)
        # Both cells in one number
        size = (len(edges) + 1) * _bar(boxes.c.width, edges) + _bar(boxes.c.height, edges)
        by_image = _by_image(boxes, size).subquery()
        stmt = (
            select(by_image.c.bar, func.sum(by_image.c.objects).cast(Integer), func.count())
            .group_by(by_image.c.bar)
            .order_by(by_image.c.bar)
        )
        return [
            (*divmod(cell, len(edges) + 1), objects, on_images)
            for cell, objects, on_images in await self._connection.execute(stmt)
        ]

    async def box_cells(self, filters: ImageFilterParams) -> tuple[list[int], int]:
        """Boxes over every cell of the grid, row by row, and how many boxes these are."""
        boxes = await self._objects("box", filters)
        stmt = select(*(boxes.c[side] for side in SIDES), func.count()).group_by(
            *(boxes.c[side] for side in SIDES)
        )
        # A box is counted at its four corners. Added up from the upper left, they give the boxes over each cell
        steps = np.zeros((REGION_ROWS + 1, REGION_COLUMNS + 1), dtype=np.int64)
        total = 0
        for left, top, right, bottom, count in await self._connection.execute(stmt):
            steps[top, left] += count
            steps[bottom + 1, right + 1] += count
            steps[top, right + 1] -= count
            steps[bottom + 1, left] -= count
            total += count
        cells = steps.cumsum(axis=0).cumsum(axis=1)[:REGION_ROWS, :REGION_COLUMNS]
        return cells.ravel().tolist(), total

    async def polygon_cells(self, filters: ImageFilterParams) -> tuple[list[int], int]:
        """Polygons over every cell of the grid, row by row, and how many polygons these are."""
        cells = (await self._objects("polygon", filters)).c.cells
        # Postgres would take a count per cell. Sent as bytes, each has four for its length and then its bits
        packed = await self._connection.scalar(
            select(func.string_agg(func.bit_send(cells), cast(literal(b""), BYTEA))).where(
                cells.isnot(None)
            )
        )
        total = np.zeros(CELLS, dtype=np.int64)
        rows = np.frombuffer(packed or b"", dtype=np.uint8).reshape(-1, 4 + CELLS // 8)[:, 4:]
        for start in range(0, len(rows), 20_000):
            total += np.unpackbits(rows[start : start + 20_000], axis=1).sum(axis=0, dtype=np.int64)
        return total.tolist(), len(rows)

    async def totals(self, filters: ImageFilterParams) -> tuple[int, int, int]:
        """Images, and the boxes and polygons on them that meet the filters about objects."""
        tables = [await self._images(filters)]
        tables += [await self._objects(kind, filters) for kind in TABLES]
        every = (select(func.count()).select_from(table).scalar_subquery() for table in tables)
        return tuple((await self._connection.execute(select(*every))).one())

    async def object_counts(self, filters: ImageFilterParams) -> dict[int, int]:
        """How many images have each number of objects. It counts what the filter `object_count_*` counts: all boxes and polygons of the project, whatever the filters ask of one of them."""
        picked = await self._images(filters)
        each = union_all(
            *(
                select(images.c.shared_image_id.label("image"))
                .select_from(table.join(images, table.c.image_id == images.c.id))
                .where(in_project(self._project_id))
                for table in TABLES.values()
            )
        ).subquery()
        by_image = (
            select(func.count(each.c.image).label("objects"))
            .select_from(picked.outerjoin(each, each.c.image == picked.c.id))
            .group_by(picked.c.place)
            .subquery()
        )
        stmt = select(by_image.c.objects, func.count()).group_by(by_image.c.objects)
        return {objects: count for objects, count in await self._connection.execute(stmt)}

    async def labels(self, filters: ImageFilterParams) -> dict[UUID, dict]:
        """Of each label the boxes, the polygons, the images they are on, and the sizes below which 10, 25, 50, 75 and 90 of 100 stay. `filters` without any about labels."""
        each, by_image = await self._label_images(filters, filters)
        counts = (
            select(
                by_image.c.label,
                func.sum(by_image.c.boxes).cast(Integer).label("boxes"),
                func.sum(by_image.c.polygons).cast(Integer).label("polygons"),
                func.count().label("images"),
            )
            .group_by(by_image.c.label)
            .subquery()
        )
        steps = cast(literal([0.1, 0.25, 0.5, 0.75, 0.9], ARRAY(Float)), ARRAY(Float))
        sizes = (
            select(
                each.c.label, func.percentile_cont(steps).within_group(each.c.size).label("sizes")
            )
            .select_from(
                each.join(
                    by_image,
                    and_(each.c.label == by_image.c.label, each.c.image == by_image.c.image),
                )
            )
            .where(each.c.size.isnot(None))
            .group_by(each.c.label)
            .subquery()
        )
        stmt = select(counts, sizes.c.sizes).outerjoin(sizes, sizes.c.label == counts.c.label)
        return {
            row.label: {
                "boxes": row.boxes,
                "polygons": row.polygons,
                "images": row.images,
                "sizes": row.sizes and [round(size, 1) for size in row.sizes],
            }
            for row in await self._connection.execute(stmt)
        }

    async def label_pairs(
        self, filters: ImageFilterParams, label_ids: Collection[UUID]
    ) -> list[tuple[UUID, UUID, int]]:
        """Images that have both labels, for each two of these."""
        _, by_image = await self._label_images(filters, any_object(filters), label_ids)
        one, other = by_image.alias("one"), by_image.alias("other")
        stmt = (
            select(one.c.label, other.c.label, func.count())
            .select_from(
                one.join(other, and_(one.c.image == other.c.image, one.c.label < other.c.label))
            )
            .group_by(one.c.label, other.c.label)
        )
        return [tuple(row) for row in await self._connection.execute(stmt)]

    async def _label_images(
        self,
        filters: ImageFilterParams,
        about: ImageFilterParams,
        label_ids: Collection[UUID] | None = None,
    ) -> tuple[CTE, CTE]:
        """On the images of `filters`, every object that is as `about` asks, with its label. And for each label the images that are left when it is chosen, which are fewer than those it is on when `about` asks for a box and a polygon."""
        parts = []
        for kind in TABLES:
            table = await self._objects(kind, filters, about)
            part = select(
                table.c.image,
                table.c.label,
                table.c.size,
                literal(int(kind == "box"), Integer).label("is_box"),
            )
            parts.append(part if label_ids is None else part.where(table.c.label.in_(label_ids)))
        each = union_all(*parts).cte("each")
        boxes = func.sum(each.c.is_box)
        needed = {"box": boxes > 0, "polygon": func.count() > boxes}
        by_image = (
            select(
                each.c.label,
                each.c.image,
                boxes.label("boxes"),
                (func.count() - boxes).label("polygons"),
            )
            .group_by(each.c.label, each.c.image)
            .having(and_(True, *(needed[kind] for kind in kinds_needed(about))))
            .cte("by_image")
        )
        return each, by_image

    # ------------------------------------------------------------------
    # Single images
    # ------------------------------------------------------------------
    async def numbers_of_images(self, image_ids: Sequence[UUID]) -> list[dict]:
        """What the charts measure about each of these images of the project, to mark its place in them."""
        names = {**QUALITY_NUMBERS, "file_size": FILE_NUMBERS["file_size"]}
        names["aspect_ratio"] = FILE_NUMBERS["aspect_ratio"]
        stmt = (
            select(
                shared_images.c.id,
                shared_images.c.width,
                shared_images.c.height,
                *(number.label(name) for name, number in names.items()),
            )
            .select_from(
                project_images.join(
                    shared_images, shared_images.c.id == project_images.c.shared_image_id
                ).outerjoin(
                    image_quality_metrics,
                    and_(
                        _quality.shared_image_id == shared_images.c.id,
                        _quality.status == "completed",
                    ),
                )
            )
            .where(
                project_images.c.project_id == self._project_id,
                shared_images.c.id.in_(list(image_ids)),
            )
        )
        return [dict(row._mapping) for row in await self._connection.execute(stmt)]

    async def objects_of_images(
        self, image_ids: Sequence[UUID], limit: int
    ) -> dict[UUID, list[dict]]:
        """At most `limit` boxes and as many polygons of each of these images, with their numbers and the box around them."""
        found: dict[UUID, list[dict]] = defaultdict(list)
        around = {
            "box": [detections.c[name] for name in ("x_min", "y_min", "x_max", "y_max")],
            "polygon": [
                segmentations.c[f"bbox_{name}"] for name in ("x_min", "y_min", "x_max", "y_max")
            ],
        }
        for kind, table in TABLES.items():
            place = func.row_number().over(
                partition_by=images.c.shared_image_id, order_by=table.c.id
            )
            each = (
                shapes(
                    kind,
                    self._project_id,
                    ImageFilterParams(),
                    table.c.label_id.label("label"),
                    *(edge.label(name) for name, edge in zip("abcd", around[kind])),
                    *(number.label(name) for name, number in NUMBERS[kind].items()),
                    place.label("place"),
                )
                .where(images.c.shared_image_id.in_(list(image_ids)))
                .subquery()
            )
            for row in await self._connection.execute(select(each).where(each.c.place <= limit)):
                known = dict(row._mapping)
                del known["place"]
                found[known.pop("image")].append(
                    {"kind": kind, "around": [known.pop(name) for name in "abcd"], **known}
                )
        return found
