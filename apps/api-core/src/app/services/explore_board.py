"""The three boards of charts in Explore: statistics of images, of boxes and polygons, and of the pixels inside these.

Two rules make a chart a way to choose images, and both differ from `repositories/analytics.py`:

- **A bar is a filter.** What it counts is what the gallery finds when its range is set as a filter on top of the others. Bars on the images board count images. Bars on the annotations board count boxes or polygons, and say beside it on how many images those are, and so do those on the board of their pixels.
- **A chart leaves its own filter out** and follows all others. A range that is chosen therefore stays one among others, and can be widened or moved.

The images and objects are read once (`repositories/explore_board.py`) and counted in memory (`board_counts.py`), so a filter that is set in a chart costs next to nothing.
"""

from asyncio import to_thread
from collections import Counter
from collections.abc import Sequence
from uuid import UUID

import numpy as np
from sqlalchemy.ext.asyncio import AsyncConnection

from app.repositories.analytics import QUALITY_ISSUES
from app.repositories.explore_board import (
    ExploreBoardRepository,
    FileKind,
    Rows,
    bits_wanted,
    groups_in_use,
)
from app.repositories.project import LabelRepository
from app.repositories.project_image import CHANNEL_NAMES
from app.repositories.shape_filters import OBJECT_NUMBERS, TABLES, Kind
from app.repositories.tag import TagRepository
from app.schemas.explore_board import (
    AnnotatedImages,
    AnnotationBoard,
    Bars,
    CheckState,
    Heat,
    ImageBoard,
    ImageValues,
    LabelStatistics,
    MeasuredObjects,
    NamedCount,
    ObjectBoard,
    ObjectValues,
    Points,
    Together,
)
from app.schemas.image_filters import REGION_COLUMNS, REGION_ROWS, ImageFilterParams
from app.services import board_counts as counts
from app.services.board_counts import Annotated
from app.services.board_scales import (
    BOX_RATIO,
    EXTENT,
    IMAGE_SCALES,
    OBJECT_COUNT,
    POLYGON_FILL,
    POLYGON_POINTS,
    Scale,
    file_size_scale,
    object_size_scale,
    side_scale,
)

#: Different image sizes that are drawn, the most frequent ones
MAX_SIZES = 600
#: Images that are drawn as a dot in their own color
MAX_COLORS = 1000
#: Labels of which the board says how often they are together
MAX_TOGETHER = 10
#: Objects of one kind that are marked for the image under the pointer
MAX_OBJECTS = 100

#: The filters of a chart, where they are not one of its own name
OWN_FILTERS: dict[str, tuple[str, ...]] = {
    "sizes": ("width", "height"),
    "colors": ("warmth", "brightness"),
    "tags": ("tag_ids",),
    "together": ("labels_together",),
    "box_extent": ("box_width", "box_height"),
    "object_colors": ("object_warmth", "object_brightness"),
}
#: All filters that belong to a chart of the board
IMAGE_FILTERS = (
    *IMAGE_SCALES,
    *("file_size", "width", "height", "warmth", "issues", "tag_ids"),
    *("formats", "channels", "is_annotated"),
)
OBJECT_FILTERS: dict[Kind, tuple[str, ...]] = {
    "box": ("box_size", "box_ratio", "box_width", "box_height", "box_region"),
    "polygon": ("polygon_size", "polygon_points", "polygon_fill", "polygon_region"),
}
#: Filters that an object of either kind can meet
SHARED_FILTERS = (*(f"object_{name}" for name in OBJECT_NUMBERS["box"]), "labels")


def own_filters(chart: str) -> tuple[str, ...]:
    return OWN_FILTERS.get(chart, (chart,))


async def image_board(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams, with_pixels: bool
) -> ImageBoard:
    repository = ExploreBoardRepository(connection, project_id)
    extent = await repository.extent()
    scales = IMAGE_SCALES | {
        "file_size": file_size_scale(extent.file_size),
        "width": side_scale(extent.width),
        "height": side_scale(extent.height),
    }
    await repository.pick_images(filters, groups_in_use(filters, IMAGE_FILTERS))
    images = await repository.images(with_numbers=True)
    kinds = await repository.file_kinds()
    annotated = await repository.annotated(filters)
    tagged = await repository.tags()
    names = await TagRepository.list_for_project(connection, project_id) if tagged[1] else []
    pixels = None
    if with_pixels:
        pixels = _pixels(*await repository.pixels())
    return await to_thread(_image_board, images, scales, kinds, annotated, tagged, names, pixels)


def _image_board(
    images: Rows,
    scales: dict[str, Scale],
    kinds: list[FileKind],
    annotated: np.ndarray,
    tagged: tuple[np.ndarray, list[UUID], np.ndarray],
    names: list[dict],
    pixels: Points | None,
) -> ImageBoard:
    def column(chart: str | None, *columns: str) -> list[np.ndarray]:
        """Of the images this chart sees. The charts without a filter of their own see those that match."""
        seen = images.meeting(own_filters(chart) if chart else ())
        return [images.columns[name][seen] for name in columns]

    bars = {}
    for name, scale in scales.items():
        numbers = counts.known(column(name, name)[0])
        places = counts.bar_of(numbers, scale.edges)
        bars[name] = scale.bars(counts.count(places, len(scale.highs)), counts.median(numbers))

    (width, height) = column("aspect_ratio", "width", "height")
    (state,) = column(None, "check")
    (issues,) = column("issues", "issues")
    image, tag_ids, tag = tagged
    on_tag = dict(
        zip(tag_ids, counts.count(tag[images.meeting(own_filters("tags"))[image]], len(tag_ids)))
    )
    tags = [
        NamedCount(
            id=str(tag["id"]), name=tag["name"], color=tag.get("color"), images=on_tag[tag["id"]]
        )
        for tag in names
        if on_tag.get(tag["id"])
    ]
    matching = _seen(images, kinds, None)
    return ImageBoard(
        total=len(state),
        check=CheckState(
            images=len(state),
            **{
                name: int(np.count_nonzero(state & 1 << bit))
                for bit, name in enumerate(("measured", "failed", "waiting"))
            },
        ),
        bars=bars,
        landscape=int(np.count_nonzero((width > height) & (height > 0))),
        sizes=_sizes(*column("sizes", "width", "height")),
        colors=_colors(*column("colors", "red", "green", "blue")),
        strongest=_strongest(*column(None, "red", "green", "blue")),
        pixels=pixels,
        issues=[
            NamedCount(id=issue, name=issue, images=int(np.count_nonzero(issues & 1 << bit)))
            for bit, issue in enumerate(QUALITY_ISSUES)
        ],
        tags=sorted(tags, key=lambda tag: (-tag.images, tag.name)),
        formats=_formats(_seen(images, kinds, "formats")),
        channels=_channels(_seen(images, kinds, "channels")),
        channels_waiting=sum(kind.images for kind in matching if kind.is_waiting),
        total_bytes=sum(kind.bytes for kind in matching),
        is_annotated=_annotated(images.meeting(own_filters("is_annotated")), annotated),
    )


def _seen(images: Rows, kinds: list[FileKind], chart: str | None) -> list[FileKind]:
    """Of the kinds of files, what this chart sees."""
    wanted = bits_wanted(images.groups, own_filters(chart) if chart else ())
    return [kind for kind in kinds if kind.met & wanted == wanted]


def _formats(kinds: list[FileKind]) -> list[NamedCount]:
    found = Counter()
    for kind in kinds:
        found[kind.format] += kind.images
    return [
        NamedCount(id=name, name=name.capitalize() if name == "unknown" else name, images=images)
        for name, images in sorted(found.items(), key=lambda each: (-each[1], each[0]))
    ]


def _channels(kinds: list[FileKind]) -> list[NamedCount]:
    found = Counter()
    for kind in kinds:
        found[kind.channels] += kind.images
    return [
        NamedCount(id=number, name=name, images=found[number])
        for number, name in CHANNEL_NAMES.items()
        if found[number]
    ]


def _annotated(seen: np.ndarray, places: np.ndarray) -> AnnotatedImages:
    """Of the images that are seen, how many are at one of the places."""
    is_annotated = np.zeros(len(seen), dtype=bool)
    is_annotated[places] = True
    yes = int(np.count_nonzero(seen & is_annotated))
    return AnnotatedImages(yes=yes, no=int(np.count_nonzero(seen)) - yes)


def _pixels(shares: list[float], measured: int) -> Points:
    steps = [shares[start : start + 32] for start in range(0, len(shares), 32)]
    return Points(points=steps, shown=measured, total=measured)


def _sizes(width: np.ndarray, height: np.ndarray) -> Points:
    """Width, height and number of images, the most frequent first."""
    # An image of which one side is unknown has no place here
    pairs = np.stack([width, height], axis=1)[(width > 0) & (height > 0)].astype(int)
    sizes, images = np.unique(pairs, axis=0, return_counts=True)
    # Of two that are as frequent, the smaller one is first, as `unique` has them
    order = np.argsort(-images, kind="stable")[:MAX_SIZES]
    points = [[*size, count] for size, count in zip(sizes[order].tolist(), images[order].tolist())]
    return Points(points=points, shown=int(images[order].sum()), total=len(pairs))


def _colors(*channels: np.ndarray) -> Points:
    """Red, green and blue of some images, spread evenly over all of them."""
    colors = np.stack(channels, axis=1)[~np.isnan(channels[0])]
    drawn = colors[:: max(1, -(-len(colors) // MAX_COLORS))]
    return Points(points=drawn.round(4).tolist(), shown=len(drawn), total=len(colors))


def _strongest(*channels: np.ndarray) -> list[int]:
    """Images in which red, green and blue is the strongest. Of several that are equal, the first."""
    colors = np.stack(channels, axis=1)[~np.isnan(channels[0])]
    return counts.count(colors.argmax(axis=1), 3)


async def annotation_board(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams
) -> AnnotationBoard:
    repository = ExploreBoardRepository(connection, project_id)
    largest_image = (await repository.extent()).pixels
    labels = await LabelRepository.list_for_project(connection, project_id)
    of_objects = {
        kind: groups_in_use(filters, (*own, *SHARED_FILTERS))
        for kind, own in OBJECT_FILTERS.items()
    }
    await repository.pick_images(
        filters,
        groups_in_use(filters, ("object_count", "labels_together", "is_annotated")),
        [group for groups in of_objects.values() for group in groups],
    )
    images = await repository.images(with_numbers=False)
    annotated = await repository.annotated(filters)
    label_ids = [label["id"] for label in labels]
    objects = {
        kind: await repository.objects(kind, filters, of_objects[kind], label_ids)
        for kind in TABLES
    }
    return await to_thread(
        _annotation_board,
        Annotated(images, objects),
        annotated,
        labels,
        object_size_scale(largest_image),
    )


def _annotation_board(
    found: Annotated, annotated: np.ndarray, labels: list[dict], sizes: Scale
) -> AnnotationBoard:
    scales = {
        "box_size": sizes,
        "polygon_size": sizes,
        "box_ratio": BOX_RATIO,
        "polygon_points": POLYGON_POINTS,
        "polygon_fill": POLYGON_FILL,
    }
    bars = {name: _object_bars(found, name, scale) for name, scale in scales.items()}
    per_image = np.sort(found.objects_per_image(own_filters("object_count")))
    bars["object_count"] = OBJECT_COUNT.bars(
        counts.count(counts.bar_of(per_image, OBJECT_COUNT.edges), len(OBJECT_COUNT.highs)),
        # A whole number, and of two in the middle the lower one
        float(per_image[(len(per_image) - 1) // 2]) if len(per_image) else None,
    )
    corners = found.objects("box", own_filters("box_region"), "left", "top", "right", "bottom")
    (cells,) = found.objects("polygon", own_filters("polygon_region"), "cells")
    # An outline without an area has none
    cells = cells[cells.any(axis=1)]
    return AnnotationBoard(
        total=int(np.count_nonzero(found.images())),
        boxes=len(found.objects("box", (), "image")[0]),
        polygons=len(found.objects("polygon", (), "image")[0]),
        bars=bars,
        box_heat=_heat(counts.box_cells(*corners), len(corners[0])),
        polygon_heat=_heat(counts.polygon_cells(cells), len(cells)),
        extent_edges=list(EXTENT.edges),
        extent_highs=EXTENT.highs,
        extent=_extent(found),
        labels=_labels(found, labels),
        together=_together(found, labels),
        is_annotated=_annotated(found.images(own_filters("is_annotated")), annotated),
    )


def _object_bars(found: Annotated, name: str, scale: Scale) -> Bars:
    kind, number = name.split("_", 1)
    numbers, image = found.objects(kind, own_filters(name), number, "image")
    is_known = ~np.isnan(numbers)
    places, size = counts.bar_of(numbers[is_known], scale.edges), len(scale.highs)
    return scale.bars(
        counts.count(places, size),
        counts.median(numbers[is_known]),
        counts.count_images(places, image[is_known], size, found.image_count),
    )


def _extent(found: Annotated) -> list[tuple[int, int, int, int]]:
    """Boxes by width and height: the two cells, the boxes and their images."""
    width, height, image = found.objects(
        "box", own_filters("box_extent"), "width", "height", "image"
    )
    side = len(EXTENT.highs)
    cell = counts.bar_of(width, EXTENT.edges) * side + counts.bar_of(height, EXTENT.edges)
    boxes = counts.count(cell, side**2)
    images = counts.count_images(cell, image, side**2, found.image_count)
    return [(*divmod(n, side), boxes[n], images[n]) for n in range(side**2) if boxes[n]]


def _labels(found: Annotated, labels: list[dict]) -> list[LabelStatistics]:
    """Objects, images and sizes of each label, the most frequent first."""
    objects = found.labelled(own_filters("labels"))
    label, is_box = objects["label"], objects["is_box"]
    boxes, polygons = (counts.count(label[kind], len(labels)) for kind in (is_box, ~is_box))
    images = counts.count_images(label, objects["image"], len(labels), found.image_count)
    sizes = counts.percentiles(objects["size"], label, len(labels), (10, 25, 50, 75, 90))
    statistics = [
        LabelStatistics(
            id=known["id"],
            name=known["name"],
            color=known.get("color"),
            boxes=boxes[n],
            polygons=polygons[n],
            images=images[n],
            sizes=sizes[n],
        )
        for n, known in enumerate(labels)
        if images[n]
    ]
    return sorted(statistics, key=lambda label: (-label.boxes - label.polygons, label.name))


def _together(found: Annotated, labels: list[dict]) -> Together:
    """Of the most frequent labels, the images that have two of them."""
    own = own_filters("together")
    # Neither a chosen pair nor a chosen label may change which labels these are
    label = found.labelled((*own, *own_filters("labels")))["label"]
    frequent = counts.count(label, len(labels))
    order = sorted(range(len(labels)), key=lambda n: (-frequent[n], labels[n]["name"]))
    top = [n for n in order[:MAX_TOGETHER] if frequent[n]]
    on = found.on_images(top, own).astype(np.float32)
    both = (on @ on.T).astype(int)
    pairs = [
        (one, other, int(both[one, other]))
        for one in range(len(top))
        for other in range(one + 1, len(top))
        if both[one, other]
    ]
    return Together(labels=[labels[n]["id"] for n in top], pairs=pairs)


def _heat(cells: list[int], objects: int) -> Heat:
    return Heat(columns=REGION_COLUMNS, rows=REGION_ROWS, cells=cells, objects=objects)


async def object_board(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams, with_pixels: bool
) -> ObjectBoard:
    repository = ExploreBoardRepository(connection, project_id)
    largest_image = (await repository.extent()).pixels
    of_objects = {
        kind: groups_in_use(filters, (*own, *SHARED_FILTERS))
        for kind, own in OBJECT_FILTERS.items()
    }
    await repository.pick_images(
        filters, (), [group for groups in of_objects.values() for group in groups]
    )
    images = await repository.images(with_numbers=False)
    # As in `listed_objects`
    together = [] if filters.labels else filters.labels_together or []
    objects = {
        kind: await repository.objects(kind, filters, of_objects[kind], together, with_pixels=True)
        for kind in TABLES
    }
    pixels = _pixels(*await repository.object_pixels(filters)) if with_pixels else None
    return await to_thread(
        _object_board,
        Annotated(images, objects, range(len(together))),
        object_size_scale(largest_image),
        pixels,
    )


def _object_board(found: Annotated, sizes: Scale, pixels: Points | None) -> ObjectBoard:
    bars = {}
    # Red minus blue has no scale: it is only in the chart of dots
    for name, scale in (IMAGE_SCALES | {"size": sizes}).items():
        if name not in OBJECT_NUMBERS["box"]:
            continue
        chart, size = f"object_{name}", len(scale.highs)
        numbers, places, image = found.listed_by_bar(own_filters(chart), name, scale.edges)
        bars[chart] = scale.bars(
            counts.count(places, size),
            counts.median(numbers),
            counts.count_images(places, image, size, found.image_count),
        )
    channels = ("red", "green", "blue")
    is_looked_at, image, *in_view = found.listed((), "is_looked_at", "image", *channels)
    looked_at = int(np.count_nonzero(is_looked_at))
    measured = len(counts.known(in_view[0]))
    boxes, polygons = found.listed_kinds()
    return ObjectBoard(
        total=len(np.unique(image)),
        boxes=boxes,
        polygons=polygons,
        check=MeasuredObjects(
            objects=len(is_looked_at),
            measured=measured,
            failed=looked_at - measured,
            waiting=len(is_looked_at) - looked_at,
        ),
        bars=bars,
        colors=_colors(*found.listed(own_filters("object_colors"), *channels)),
        strongest=_strongest(*in_view),
        pixels=pixels,
    )


async def image_values(
    connection: AsyncConnection, project_id: int, image_ids: Sequence[UUID]
) -> dict[UUID, ImageValues]:
    """Where these images stand in the charts. Ids that are not in the project are left out."""
    repository = ExploreBoardRepository(connection, project_id)
    numbers = {row.pop("id"): row for row in await repository.numbers_of_images(image_ids)}
    objects = await repository.objects_of_images(list(numbers), MAX_OBJECTS)
    return {
        image: ImageValues(
            numbers=row, objects=[_rounded(known) for known in objects.get(image, [])]
        )
        for image, row in numbers.items()
    }


def _rounded(known: dict) -> ObjectValues:
    """Fine enough for a mark in a chart, and a third as long to send."""

    def short(value: object) -> object:
        return round(value, 3) if isinstance(value, float) else value

    around = [short(side) for side in known.pop("around")]
    return ObjectValues(around=around, **{name: short(value) for name, value in known.items()})
