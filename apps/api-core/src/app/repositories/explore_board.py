"""What the two boards of charts in Explore read.

Every chart follows all filters but its own, so each of them sees other images. To ask the database once and not once for every chart, the filters that belong to a chart are not applied here. Each of them becomes a bit of `Rows`, which says whether the image or the object meets it, and `services/board_counts.py` puts them together. The rules of the filters stay in one place that way: a bit is worked out by the very statement that the gallery filters with.
"""

from collections import defaultdict
from collections.abc import Collection, Sequence
from dataclasses import dataclass
from typing import NamedTuple
from uuid import UUID

import numpy as np
from sqlalchemy import (
    Column,
    ColumnElement,
    Float,
    Integer,
    MetaData,
    Table,
    Uuid,
    and_,
    case,
    cast,
    func,
    insert,
    literal,
    literal_column,
    or_,
    select,
    text,
)
from sqlalchemy.ext.asyncio import AsyncConnection
from sqlalchemy.schema import CreateTable

from app.helpers.packed import Columns, read_columns
from app.models.annotation import detections, segmentations
from app.models.data_management import project_images, shared_image_tags, shared_images
from app.models.image import images
from app.models.image_quality import image_quality_metrics
from app.repositories.analytics import QUALITY_ISSUES
from app.repositories.image_quality import NOT_MEASURED
from app.repositories.project_image import (
    QUALITY_NUMBERS,
    STORED_CHANNELS,
    ProjectImageRepository,
    file_channels,
    file_format,
    has_any_annotation,
    has_dimensions,
    rounded_ratio,
)
from app.repositories.project_scope import is_in_job_or_tasks
from app.repositories.shape_filters import (
    BOX_BOTTOM,
    BOX_LEFT,
    BOX_RIGHT,
    BOX_TOP,
    HAS_PLACE,
    MEASURES,
    NUMBERS,
    OBJECT_NUMBERS,
    TABLES,
    Kind,
    conditions,
    has_label,
    kinds_needed,
    listed_objects,
    shapes,
)
from app.schemas.image_filters import ImageFilterParams

#: The job or the tasks of the filters. Objects outside of them are counted by `object_count` alone
SCOPE = "scope"

_quality = image_quality_metrics.c
_is_done = _quality.status == "completed"

#: Numbers of an image that need no check
FILE_NUMBERS: dict[str, ColumnElement] = {
    "file_size": shared_images.c.file_size_bytes,
    "width": shared_images.c.width,
    "height": shared_images.c.height,
    "aspect_ratio": case(
        (
            has_dimensions(),
            rounded_ratio(cast(shared_images.c.width, Float) / cast(shared_images.c.height, Float)),
        )
    ),
}

#: The cells a box covers, from the first to the last in both directions
BOX_CELLS = {"left": BOX_LEFT, "top": BOX_TOP, "right": BOX_RIGHT, "bottom": BOX_BOTTOM}

#: The images of a board, until the transaction ends. It has metadata of its own, so that migrations do not see it
_picked = Table(
    "board_images",
    MetaData(),
    Column("id", Uuid),
    # Quicker to join and to count by than the id
    Column("place", Integer),
    Column("met", Integer),
    prefixes=["TEMPORARY"],
    postgresql_on_commit="DROP",
)


class Extent(NamedTuple):
    """How large the images of a project are, 0 for one without images."""

    #: Size that 99 of 100 files stay below
    file_size: int
    #: Of the image with the most
    pixels: int
    width: int
    height: int


class FileKind(NamedTuple):
    """Images with the same format, channels and bits of `Rows.groups`."""

    met: int
    format: str
    channels: str
    is_waiting: bool
    images: int
    bytes: int


def bits_wanted(groups: Sequence[str], apart: Collection[str]) -> int:
    """The bits of `met` that say that all filters but those in `apart` are met."""
    return sum(1 << bit for bit, name in enumerate(groups) if name not in apart)


@dataclass(frozen=True)
class Rows:
    """Images or objects, one array for each column, and which of the filters in `groups` each of them meets."""

    columns: dict[str, np.ndarray]
    #: In the order of the bits of the column `met`
    groups: list[str]

    def meeting(self, apart: Collection[str]) -> np.ndarray:
        """Whether each row meets all filters but those in `apart`."""
        wanted = bits_wanted(self.groups, apart)
        return self.columns["met"] & wanted == wanted


def fields_of(group: str) -> set[str]:
    """The fields of a filter that is set and taken off as one: `box_size` has `box_size_min` and `box_size_max`, `labels` only itself."""
    return {group, f"{group}_min", f"{group}_max"} & ImageFilterParams.model_fields.keys()


def groups_in_use(filters: ImageFilterParams, groups: Sequence[str]) -> list[str]:
    """Those of the filters that are set."""
    return [
        group
        for group in groups
        if any(getattr(filters, field) not in (None, []) for field in fields_of(group))
    ]


def _without(filters: ImageFilterParams, groups: Sequence[str]) -> ImageFilterParams:
    return filters.model_copy(
        update=dict.fromkeys(field for group in groups for field in fields_of(group))
    )


def _only(filters: ImageFilterParams, group: str) -> ImageFilterParams:
    """One filter, with what says how and where it looks."""
    how = {"include_match_mode", "task_ids", "job_id"}
    return ImageFilterParams(**filters.model_dump(include=fields_of(group) | how))


def _bits(met: Sequence[ColumnElement[bool]]) -> ColumnElement[int]:
    return sum((case((is_met, 1 << bit), else_=0) for bit, is_met in enumerate(met)), literal(0))


def _steps_of(histogram: ColumnElement) -> list[ColumnElement]:
    """How many rows there are, and the sum of each of the 96 steps of their histograms."""
    return [func.count(), *(func.sum(histogram[step]) for step in range(1, 97))]


def _shares(rows: Sequence[Sequence]) -> tuple[list[float], int]:
    """Rows of `_steps_of` as parts of all pixels, and how many histograms were counted."""
    count, *steps = (sum(number or 0 for number in column) for column in zip(*rows))
    return [step / count / 10_000 for step in steps] if count else [], count


class ExploreBoardRepository:
    """For one board: call `pick_images` first, everything else is about the images it found."""

    def __init__(self, connection: AsyncConnection, project_id: int) -> None:
        self._connection, self._project_id = connection, project_id

    async def extent(self) -> Extent:
        """The scales depend on these and not on the filters, so that bars do not move when a filter changes."""
        row = (
            await self._connection.execute(
                select(
                    func.percentile_disc(0.99).within_group(shared_images.c.file_size_bytes),
                    func.max(cast(shared_images.c.width, Float) * shared_images.c.height),
                    func.max(shared_images.c.width),
                    func.max(shared_images.c.height),
                )
                .select_from(
                    project_images.join(
                        shared_images, shared_images.c.id == project_images.c.shared_image_id
                    )
                )
                .where(project_images.c.project_id == self._project_id)
            )
        ).one()
        return Extent(*(int(number or 0) for number in row))

    async def pick_images(
        self, filters: ImageFilterParams, own: Sequence[str], objects: Sequence[str] = ()
    ) -> None:
        """Look up the images that meet every filter, apart from those in `own`, which become bits, and those in `objects`, which `objects` looks at."""
        every = ProjectImageRepository.filtered_image_ids_subquery
        rows = every(self._project_id, _without(filters, [*own, *objects])).subquery()
        source, met = rows, []
        for group in own:
            found = every(self._project_id, _only(filters, group)).subquery()
            source = source.outerjoin(found, found.c.id == rows.c.id)
            met.append(found.c.id.isnot(None))
        place = func.row_number().over(order_by=rows.c.id) - 1
        await self._connection.execute(text(f"DROP TABLE IF EXISTS pg_temp.{_picked.name}"))
        await self._connection.execute(CreateTable(_picked))
        await self._connection.execute(
            insert(_picked).from_select(
                ["id", "place", "met"], select(rows.c.id, place, _bits(met)).select_from(source)
            )
        )
        # It is joined with large tables, for which Postgres has to know how many rows it has
        await self._connection.execute(text(f"ANALYZE {_picked.name}"))
        self._own = list(own)

    async def images(self, with_numbers: bool) -> Rows:
        """The images in the order of their ids, with what the charts measure about them."""
        columns: Columns = {"place": ("whole", _picked.c.place), "met": ("whole", _picked.c.met)}
        source = _picked
        if with_numbers:
            source = source.join(shared_images, shared_images.c.id == _picked.c.id).outerjoin(
                image_quality_metrics, _quality.shared_image_id == _picked.c.id
            )
            # A number of an unfinished check is no result yet
            quality = {name: case((_is_done, number)) for name, number in QUALITY_NUMBERS.items()}
            numbers = {**quality, **FILE_NUMBERS}
            columns |= {name: ("number", number) for name, number in numbers.items()}
            state = (
                _is_done,
                _quality.status == "failed",
                or_(_quality.id.is_(None), NOT_MEASURED),
            )
            columns["check"] = ("whole", _bits(state))
            has_issue = [
                and_(_is_done, _quality.issues.contains([issue])) for issue in QUALITY_ISSUES
            ]
            columns["issues"] = ("whole", _bits(has_issue))
        found = await read_columns(self._connection, select().select_from(source), columns)
        order = np.argsort(found["place"])
        return Rows({name: column[order] for name, column in found.items()}, self._own)

    async def file_kinds(self) -> list[FileKind]:
        """How many images there are of each format and number of channels, and how large their files are together."""
        columns = [_picked.c.met, file_format(), file_channels(), STORED_CHANNELS.is_(None)]
        # By place, as Postgres would not see that two long expressions with parameters are the same
        places = [literal_column(str(n)) for n in range(1, len(columns) + 1)]
        size = func.coalesce(func.sum(shared_images.c.file_size_bytes), 0)
        stmt = (
            select(*columns, func.count(), size)
            .select_from(_picked.join(shared_images, shared_images.c.id == _picked.c.id))
            .group_by(*places)
        )
        return [
            FileKind(*row[:-1], bytes=int(row[-1])) for row in await self._connection.execute(stmt)
        ]

    async def annotated(self, filters: ImageFilterParams) -> np.ndarray:
        """The places of the images with an annotation of any kind in the job or the tasks of the filters. One that has some in several jobs is there several times."""
        source = (
            select()
            .select_from(_picked.join(images, images.c.shared_image_id == _picked.c.id))
            .where(is_in_job_or_tasks(self._project_id, filters), has_any_annotation())
        )
        columns: Columns = {"place": ("whole", _picked.c.place)}
        return (await read_columns(self._connection, source, columns))["place"]

    async def tags(self) -> tuple[np.ndarray, list[UUID], np.ndarray]:
        """Every tag on an image: the places of the images, and the tags as places in a list of ids."""
        source = _picked.join(
            shared_image_tags,
            and_(
                shared_image_tags.c.shared_image_id == _picked.c.id,
                shared_image_tags.c.project_id == self._project_id,
            ),
        )
        found = await read_columns(
            self._connection,
            select().select_from(source),
            {"image": ("whole", _picked.c.place), "tag": ("id", shared_image_tags.c.tag_id)},
        )
        ids, tag = np.unique(found["tag"], return_inverse=True)
        return found["image"], [UUID(bytes=known.ljust(16, b"\0")) for known in ids.tolist()], tag

    async def pixels(self) -> tuple[list[float], int]:
        """Part of all pixels in each of 32 steps of red, green and blue, every image that meets all filters counting the same. And how many images these are."""
        histogram = _quality.pixel_histogram
        every = (1 << len(self._own)) - 1
        stmt = (
            select(*_steps_of(histogram))
            .select_from(
                _picked.join(image_quality_metrics, _quality.shared_image_id == _picked.c.id)
            )
            .where(_picked.c.met == every, _is_done, func.cardinality(histogram) > 0)
        )
        return _shares([(await self._connection.execute(stmt)).one()])

    async def object_pixels(self, filters: ImageFilterParams) -> tuple[list[float], int]:
        """The same of the pixels inside the objects that Explore lists under these filters, every object counting the same."""
        found = ProjectImageRepository.filtered_image_ids_subquery(self._project_id, filters)
        listed, rows = listed_objects(filters), []
        for kind in kinds_needed(filters) or TABLES:
            histogram = MEASURES[kind].c.pixel_histogram
            stmt = shapes(kind, self._project_id, listed).where(
                images.c.shared_image_id.in_(found), histogram.isnot(None)
            )
            stmt = stmt.with_only_columns(*_steps_of(histogram))
            rows.append((await self._connection.execute(stmt)).one())
        return _shares(rows)

    async def objects(
        self,
        kind: Kind,
        filters: ImageFilterParams,
        groups: Sequence[str],
        label_ids: list[UUID],
        with_pixels: bool = False,
    ) -> Rows:
        """All boxes or polygons on the images, with a bit for each filter in `groups` and for the job or the tasks. `label` is a place in `label_ids`, or -1.

        `with_pixels` reads what the pixels inside them measure and not what their shape does. A mask that says nowhere where it is has no pixels, and is left out.
        """
        met = []
        if has_scope := filters.job_id is not None or bool(filters.task_ids):
            met.append(is_in_job_or_tasks(self._project_id, filters))
        for group in groups:
            alone = _only(filters, group)
            met.append(
                has_label(kind, alone) if group == "labels" else and_(*conditions(kind, alone))
            )
        columns: Columns = {
            "image": ("whole", _picked.c.place),
            "label": ("id", TABLES[kind].c.label_id),
            "met": ("whole", _bits(met)),
        }
        numbers = OBJECT_NUMBERS[kind] if with_pixels else NUMBERS[kind]
        columns |= {name: ("number", number) for name, number in numbers.items()}
        if with_pixels:
            columns["is_looked_at"] = (
                "whole",
                _bits([MEASURES[kind].c.object_id.isnot(None)]),
            )
        elif kind == "box":
            columns |= {side: ("whole", cell) for side, cell in BOX_CELLS.items()}
        else:
            columns["cells"] = ("bits", segmentations.c.cells)
        source = shapes(kind, self._project_id, ImageFilterParams()).join(
            _picked, _picked.c.id == images.c.shared_image_id
        )
        if with_pixels:
            source = source.where(HAS_PLACE[kind])
        found = await read_columns(self._connection, source, columns)
        found["label"] = _places(found["label"], label_ids)
        return Rows(found, [*([SCOPE] if has_scope else []), *groups])

    # ------------------------------------------------------------------
    # Single images
    # ------------------------------------------------------------------
    async def numbers_of_images(self, image_ids: Sequence[UUID]) -> list[dict]:
        """What the charts measure about each of these images of the project, to mark its place in them."""
        stmt = (
            select(
                shared_images.c.id,
                *(
                    number.label(name)
                    for name, number in {**QUALITY_NUMBERS, **FILE_NUMBERS}.items()
                ),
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
                    table.c.id.label("id"),
                    table.c.label_id.label("label"),
                    *(edge.label(name) for name, edge in zip("abcd", around[kind])),
                    *(
                        number.label(name)
                        for name, number in (OBJECT_NUMBERS[kind] | NUMBERS[kind]).items()
                    ),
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


def _places(found: np.ndarray, ids: list[UUID]) -> np.ndarray:
    """Where each id is in `ids`, or -1."""
    if not ids:
        return np.full(len(found), -1)
    known = np.array([known.bytes for known in ids], dtype="S16")
    order = np.argsort(known)
    place = order[np.searchsorted(known[order], found).clip(max=len(ids) - 1)]
    return np.where(known[place] == found, place, -1)
