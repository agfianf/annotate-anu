"""Which boxes and polygons meet the filters about objects.

The filters of the gallery and the numbers of the charts both start from `shapes`. A bar of a chart therefore counts the very objects that the filter behind it looks for.
"""

from typing import Literal

from sqlalchemy import (
    ColumnElement,
    Float,
    Integer,
    Select,
    Text,
    and_,
    case,
    cast,
    func,
    literal,
    or_,
    select,
    union,
)
from sqlalchemy.dialects.postgresql import BIT

from app.models.annotation import detections, segmentations
from app.models.data_management import shared_images
from app.models.image import images
from app.repositories.project_scope import in_job_or_tasks
from app.schemas.image_filters import (
    REGION_COLUMNS,
    REGION_ROWS,
    ImageFilterParams,
    Region,
    parse_label_condition,
    parse_region,
)

Kind = Literal["box", "polygon"]

TABLES = {"box": detections, "polygon": segmentations}

_box, _polygon = detections.c, segmentations.c

BOX_WIDTH = func.greatest(_box.x_max - _box.x_min, 0.0)
BOX_HEIGHT = func.greatest(_box.y_max - _box.y_min, 0.0)

_width, _height = shared_images.c.width, shared_images.c.height
_has_size = and_(_width > 0, _height > 0)
#: Pixels of the image, null when its size is unknown
_pixels = case((_has_size, cast(_width, Float) * _height))


def _divided(part: ColumnElement[float], whole: ColumnElement[float]) -> ColumnElement[float]:
    """Null for a whole of 0. The type of `nullif` is said, because SQLAlchemy would otherwise divide with decimals, which takes three times as long."""
    return part / func.nullif(whole, 0.0, type_=Float)


#: What can be measured of one object, by the name of its filter: `<kind>_<name>_min` and `<kind>_<name>_max`
NUMBERS: dict[Kind, dict[str, ColumnElement]] = {
    "box": {
        "size": func.sqrt(BOX_WIDTH * BOX_HEIGHT * _pixels),
        "ratio": case((_has_size, _divided(BOX_WIDTH * _width, BOX_HEIGHT * _height))),
        "width": BOX_WIDTH,
        "height": BOX_HEIGHT,
    },
    "polygon": {
        "size": func.sqrt(_polygon.area_share * _pixels),
        "points": _polygon.point_count,
        "fill": _divided(
            _polygon.area_share,
            (_polygon.bbox_x_max - _polygon.bbox_x_min)
            * (_polygon.bbox_y_max - _polygon.bbox_y_min),
        ),
    },
}


def _first_cell(edge: ColumnElement[float], cells: int) -> ColumnElement[int]:
    return cast(func.least(func.greatest(func.floor(edge * cells), 0), cells - 1), Integer)


def _last_cell(
    edge: ColumnElement[float], cells: int, first: ColumnElement[int]
) -> ColumnElement[int]:
    # A box that ends on the line between two cells is not in the second one
    return cast(func.least(func.greatest(func.ceil(edge * cells) - 1, first), cells - 1), Integer)


#: The cells a box covers, all four included
BOX_LEFT = _first_cell(_box.x_min, REGION_COLUMNS)
BOX_TOP = _first_cell(_box.y_min, REGION_ROWS)
BOX_RIGHT = _last_cell(_box.x_max, REGION_COLUMNS, BOX_LEFT)
BOX_BOTTOM = _last_cell(_box.y_max, REGION_ROWS, BOX_TOP)


def _covers(kind: Kind, region: Region) -> ColumnElement[bool]:
    """Whether the object covers any cell of the area."""
    if kind == "box":
        return and_(
            BOX_LEFT <= region.right,
            BOX_RIGHT >= region.left,
            BOX_TOP <= region.bottom,
            BOX_BOTTOM >= region.top,
        )
    row = "".join("01"[region.left <= column <= region.right] for column in range(REGION_COLUMNS))
    wanted = "".join(
        row if region.top <= line <= region.bottom else "0" * REGION_COLUMNS
        for line in range(REGION_ROWS)
    )
    mask = cast(cast(literal(wanted), Text), BIT(len(wanted)))
    return func.bit_count(_polygon.cells.op("&")(mask)) > 0


def conditions(kind: Kind, filters: ImageFilterParams) -> list[ColumnElement[bool]]:
    """What the filters ask of one object of this kind, apart from its label."""
    found = []
    for name, number in NUMBERS[kind].items():
        low = getattr(filters, f"{kind}_{name}_min")
        high = getattr(filters, f"{kind}_{name}_max")
        if low is not None:
            found.append(number >= low)
        if high is not None:
            found.append(number <= high)
    if region := getattr(filters, f"{kind}_region"):
        found.append(_covers(kind, parse_region(region)))
    return found


def has_label(kind: Kind, filters: ImageFilterParams) -> ColumnElement[bool]:
    """Whether the object has one of ``filters.labels``, with a confidence in its range."""
    table = TABLES[kind]
    matches = []
    for text in filters.labels or []:
        label_id, confidence = parse_label_condition(text)
        match = table.c.label_id == label_id
        if confidence:
            # A shape without a confidence was drawn by a person
            match = and_(match, func.coalesce(table.c.confidence, 1).between(*confidence))
        matches.append(match)
    return or_(*matches)


def shapes(kind: Kind, project_id: int, filters: ImageFilterParams, *columns) -> Select:
    """The boxes or polygons that meet every filter about an object of their kind, in the job or the tasks the filters name: the id of their image, and `columns`."""
    table = TABLES[kind]
    query = (
        select(images.c.shared_image_id.label("image"), *columns)
        .select_from(
            table.join(images, table.c.image_id == images.c.id).join(
                shared_images, shared_images.c.id == images.c.shared_image_id
            )
        )
        .where(*conditions(kind, filters))
    )
    if filters.labels:
        query = query.where(has_label(kind, filters))
    return in_job_or_tasks(query, project_id, filters)


def kinds_needed(filters: ImageFilterParams) -> list[Kind]:
    """The kinds of which an image needs an object that meets the filters."""
    return [kind for kind in TABLES if conditions(kind, filters)]


def any_object(filters: ImageFilterParams) -> ImageFilterParams:
    """Where the filters look for objects, without what they ask of them."""
    return ImageFilterParams(task_ids=filters.task_ids, job_id=filters.job_id)


def images_with_shapes(project_id: int, filters: ImageFilterParams) -> list[Select]:
    """Statements for ids of images. An image meets the filters about objects when it is in each of them."""
    needed = [shapes(kind, project_id, filters) for kind in kinds_needed(filters)]
    if filters.labels and not needed:
        either = union(*(shapes(kind, project_id, filters) for kind in TABLES)).subquery()
        needed = [select(either.c.image)]
    for label in filters.labels_together or []:
        alone = any_object(filters).model_copy(update={"labels": [str(label)]})
        needed += images_with_shapes(project_id, alone)
    return needed
