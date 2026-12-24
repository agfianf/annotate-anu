"""Repository layer for how the labels of a project are used: how often, and which pictures show them best.

A project can have a million shapes, and counting the different pictures of each label the plain way means hashing or sorting nearly every one of them. Here every picture has a number, and what a label has in a block of consecutive numbers takes one row with a bit for every picture. That leaves few rows, which Postgres can prepare in parallel.
"""

from bisect import bisect_right
from collections.abc import Collection
from itertools import accumulate
from typing import NamedTuple
from uuid import UUID

from sqlalchemy import (
    ARRAY,
    BigInteger,
    ColumnElement,
    Integer,
    Row,
    Subquery,
    Uuid,
    and_,
    any_,
    case,
    cast,
    func,
    literal,
    literal_column,
    or_,
    select,
    true,
    union_all,
)
from sqlalchemy.dialects.postgresql import BIT
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.annotation import detections, segmentations
from app.models.data_management import shared_images
from app.models.image import images
from app.repositories.project_scope import project_jobs

#: The pictures are divided into 65 to 128 blocks, or into blocks of one when there are fewer
MOST_BLOCKS = 128
#: Numbers with more gaps than this are closed up first: every bit takes room, whether it stands for a picture or not
MOST_NUMBERS_PER_IMAGE = 4
#: So few numbers take no room worth saving
FEW_NUMBERS = 1 << 17
#: A shape that covers more than this shows the whole picture rather than an object, so it comes last among the examples
MOST_OF_THE_PICTURE = 0.8
_SIZE_STEPS = 1_000_000
_SIDES = ("x_min", "y_min", "x_max", "y_max")


class JobImages(NamedTuple):
    """The images of one job: the lowest and the highest sequence number, and how many there are."""

    job_id: int
    first: int
    last: int
    count: int


class Numbering:
    """Numbers for the images of some jobs, without gaps between the jobs: where each job starts plus the place in it.

    The place is the sequence number, which can be found quickly. Sequence numbers can be anything though, such as the time a picture was taken. When they are negative or far apart, `is_closed_up` is set and the place is the rank in the job.
    """

    def __init__(self, found: list[JobImages]):
        """`found` has every job with images."""
        self.job_ids = [job.job_id for job in found]
        numbers, count = sum(job.last + 1 for job in found), sum(job.count for job in found)
        self.is_closed_up = any(job.first < 0 for job in found) or numbers > max(
            FEW_NUMBERS, count * MOST_NUMBERS_PER_IMAGE
        )
        *self.starts, self.total = accumulate(
            (job.count if self.is_closed_up else job.last + 1 for job in found), initial=0
        )
        self.block = 1
        while self.total > self.block * MOST_BLOCKS:
            self.block *= 2

    def place_of(self, number: int) -> tuple[int, int]:
        """The job and the sequence number behind a number, unless they are closed up."""
        at = bisect_right(self.starts, number) - 1
        return self.job_ids[at], number - self.starts[at]


class LabelUse(NamedTuple):
    label_id: UUID
    image_count: int
    annotation_count: int
    #: Numbers of pictures that show the label large, the largest first and each from another block
    pictures: list[int]


def _box(shapes) -> list[ColumnElement]:
    prefix = "bbox_" if shapes is segmentations else ""
    return [shapes.c[f"{prefix}{side}"] for side in _SIDES]


def _size(shapes) -> ColumnElement:
    """What examples are ranked by: the share of the picture that the box covers."""
    x_min, y_min, x_max, y_max = _box(shapes)
    area = (x_max - x_min) * (y_max - y_min)
    # A missing box and coordinates outside the picture end up in the else as well
    return case((area.between(0, MOST_OF_THE_PICTURE), area), else_=0.0)


def _numbered(numbering: Numbering) -> Subquery:
    """The images of these jobs, each with its own number."""
    job = (
        func.unnest(
            literal(numbering.job_ids, ARRAY(Integer)),
            literal(numbering.starts, ARRAY(BigInteger)),
        )
        .table_valued("id", "start")
        .render_derived()
    )
    place = images.c.sequence_number
    if numbering.is_closed_up:
        place = (
            func.row_number().over(
                partition_by=images.c.job_id, order_by=(images.c.sequence_number, images.c.id)
            )
            - 1
        )
    return (
        select(
            images.c.id,
            # An image outside the shared pool is a picture of its own
            func.coalesce(images.c.shared_image_id, images.c.id).label("picture"),
            # Nothing tells whose file such an image is, so it is counted but not shown
            images.c.shared_image_id.is_not(None).label("can_be_shown"),
            (job.c.start + place).label("number"),
        )
        .select_from(images.join(job, job.c.id == images.c.job_id))
        .subquery()
    )


def _pictures(numbering: Numbering) -> Subquery:
    """The images of these jobs, each with the number of its picture. One that is there several times has its lowest number everywhere, and so counts once."""
    image, copy = _numbered(numbering), _numbered(numbering)
    first = (
        select(copy.c.picture, func.min(copy.c.number).label("number"))
        .group_by(copy.c.picture)
        .subquery()
    )
    return (
        select(image.c.id, first.c.number, image.c.can_be_shown)
        .join(first, first.c.picture == image.c.picture)
        .subquery()
    )


def _drawn(numbering: Numbering, label_ids: Collection[UUID] | None = None) -> Subquery:
    """Every box and outline in these jobs, or only those with one of the labels, with the number of its picture. The size is null where the picture cannot be shown."""
    parts = []
    for shapes in (detections, segmentations):
        part = select(shapes.c.label_id, shapes.c.image_id, _size(shapes).label("size"))
        if label_ids is not None:
            part = part.where(shapes.c.label_id == any_(literal(list(label_ids), ARRAY(Uuid))))
        parts.append(part)
    shape = union_all(*parts).subquery()
    picture = _pictures(numbering)
    return (
        select(
            shape.c.label_id,
            picture.c.number,
            case((picture.c.can_be_shown, shape.c.size)).label("size"),
        )
        .join(picture, picture.c.id == shape.c.image_id)
        .subquery()
    )


class LabelOverviewRepository:
    """How labels are used in those jobs of a project that the caller may open."""

    @staticmethod
    async def number_images(
        connection: AsyncConnection, project_id: int, membership: dict | None
    ) -> Numbering:
        """Numbers for all images of the project, with a `membership` only for those in jobs this member may open.

        Every method below looks at the jobs of the numbering and at nothing else.
        """
        number = images.c.sequence_number
        stmt = (
            select(images.c.job_id, func.min(number), func.max(number), func.count())
            .where(images.c.job_id.in_(project_jobs(project_id, membership)))
            .group_by(images.c.job_id)
            .order_by(images.c.job_id)
        )
        return Numbering([JobImages(*row) for row in await connection.execute(stmt)])

    @staticmethod
    async def prepare(connection: AsyncConnection) -> None:
        """Settings for the statements below, until the end of the transaction: compiling them takes longer than it saves, and a plan that is meant for any list of jobs is slow for a long one."""
        await connection.execute(
            select(
                func.set_config("jit", "off", True),
                func.set_config("plan_cache_mode", "force_custom_plan", True),
            )
        )

    @staticmethod
    async def count_use(
        connection: AsyncConnection, numbering: Numbering, limit: int
    ) -> list[LabelUse]:
        """The labels in use with their counts, and at most `limit` pictures for each."""
        shape, size = _drawn(numbering), numbering.block
        place = cast(shape.c.number % size, Integer)
        block = (shape.c.number // size).label("block")
        nothing = cast(literal_column("0", Integer), BIT(size))
        blocks = (
            select(
                shape.c.label_id,
                block,
                func.count().label("shapes"),
                func.bit_or(func.set_bit(nothing, place, 1)).label("pictures"),
                # Sorts by size, and the place of the picture can be read from its end
                func.max(cast(shape.c.size * _SIZE_STEPS, BigInteger) * size + place).label(
                    "largest"
                ),
            )
            .group_by(shape.c.label_id, block)
            .subquery()
        )
        used = (
            select(
                blocks.c.label_id,
                func.sum(func.bit_count(blocks.c.pictures)).label("image_count"),
                func.sum(blocks.c.shapes).label("annotation_count"),
                func.array_agg(blocks.c.block, type_=ARRAY(BigInteger)).label("blocks"),
                func.array_agg(blocks.c.largest, type_=ARRAY(BigInteger)).label("largest"),
            )
            .group_by(blocks.c.label_id)
            .subquery()
        )
        candidate = (
            func.unnest(used.c.blocks, used.c.largest)
            .table_valued("block", "largest")
            .render_derived()
        )
        pictures = (
            select(candidate.c.block * size + candidate.c.largest % size)
            .where(candidate.c.largest.is_not(None))
            .order_by(candidate.c.largest.desc(), candidate.c.block)
            .limit(limit)
            .correlate(used)
            .scalar_subquery()
        )
        stmt = select(
            used.c.label_id,
            used.c.image_count,
            used.c.annotation_count,
            func.array(pictures, type_=ARRAY(BigInteger)).label("pictures"),
        )
        return [
            LabelUse(row.label_id, int(row.image_count), int(row.annotation_count), row.pictures)
            for row in await connection.execute(stmt)
        ]

    @staticmethod
    async def best_pictures(
        connection: AsyncConnection, numbering: Numbering, label_ids: Collection[UUID], limit: int
    ) -> dict[UUID, list[int]]:
        """The numbers of the `limit` pictures that show each of these labels largest, wherever they are. This reads every shape of these labels."""
        shape = _drawn(numbering, label_ids)
        largest = func.max(shape.c.size)
        ranked = (
            select(
                shape.c.label_id,
                shape.c.number,
                func.row_number()
                .over(partition_by=shape.c.label_id, order_by=(largest.desc(), shape.c.number))
                .label("position"),
            )
            .where(shape.c.size.is_not(None))
            .group_by(shape.c.label_id, shape.c.number)
            .subquery()
        )
        stmt = (
            select(ranked.c.label_id, ranked.c.number)
            .where(ranked.c.position <= limit)
            .order_by(ranked.c.label_id, ranked.c.position)
        )
        best = {label_id: [] for label_id in label_ids}
        for row in await connection.execute(stmt):
            best[row.label_id].append(row.number)
        return best

    @staticmethod
    async def largest_shapes(
        connection: AsyncConnection, numbering: Numbering, wanted: list[tuple[UUID, int]]
    ) -> list[Row]:
        """For each label and number of a picture the largest shape of that label on it, with the picture and the outline if there is one, in the order they were asked for."""
        label_ids = literal([label_id for label_id, _ in wanted], ARRAY(Uuid))
        picked = images.alias("picked")
        if numbering.is_closed_up:
            numbers = literal([number for _, number in wanted], ARRAY(BigInteger))
            pick = (
                func.unnest(label_ids, numbers)
                .table_valued("label_id", "number", with_ordinality="position")
                .render_derived()
            )
            image = _numbered(numbering)
            source = pick.join(image, image.c.number == pick.c.number).join(
                picked, picked.c.id == image.c.id
            )
        else:
            places = [numbering.place_of(number) for _, number in wanted]
            pick = (
                func.unnest(
                    label_ids,
                    literal([job_id for job_id, _ in places], ARRAY(Integer)),
                    literal([place for _, place in places], ARRAY(Integer)),
                )
                .table_valued("label_id", "job_id", "place", with_ordinality="position")
                .render_derived()
            )
            source = pick.join(
                picked,
                and_(picked.c.job_id == pick.c.job_id, picked.c.sequence_number == pick.c.place),
            )

        def largest(shapes):
            """One lookup for each of the picks: Postgres would rather read the whole table. The picture can be in several jobs, and the shape in any of them."""
            corners = _box(shapes)
            return (
                select(
                    shapes.c.id,
                    _size(shapes).label("size"),
                    *(corner.label(side) for side, corner in zip(_SIDES, corners)),
                )
                .join(images, images.c.id == shapes.c.image_id)
                .where(
                    images.c.shared_image_id == picked.c.shared_image_id,
                    images.c.job_id == any_(literal(numbering.job_ids, ARRAY(Integer))),
                    # Not `=`, for which Postgres would also go through all shapes of the label each time
                    shapes.c.label_id.is_not_distinct_from(pick.c.label_id),
                    *(corner.is_not(None) for corner in corners),
                )
                .order_by(_size(shapes).desc(), shapes.c.id)
                .limit(1)
                .lateral()
            )

        box, outline = largest(detections), largest(segmentations)
        is_outline = outline.c.size >= func.coalesce(box.c.size, 0)
        stmt = (
            select(
                pick.c.label_id,
                shared_images.c.id,
                shared_images.c.filename,
                shared_images.c.file_path,
                shared_images.c.width,
                shared_images.c.height,
                *(
                    case((is_outline, outline.c[side]), else_=box.c[side]).label(side)
                    for side in _SIDES
                ),
                segmentations.c.polygon,
            )
            .select_from(
                source.join(shared_images, shared_images.c.id == picked.c.shared_image_id)
                .outerjoin(box, true())
                .outerjoin(outline, true())
                .outerjoin(segmentations, and_(segmentations.c.id == outline.c.id, is_outline))
            )
            .where(or_(box.c.id.is_not(None), outline.c.id.is_not(None)))
            .order_by(pick.c.position)
        )
        return list(await connection.execute(stmt))
