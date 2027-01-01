"""The two boards of charts in Explore: statistics of images, and of boxes and polygons.

Each chart follows every filter but its own. Charts without a filter of their own in use all see the same images, so they are counted in one go, and each filter that is in use costs one more.
"""

from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from math import ceil, inf, log2, nextafter
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncConnection

from app.repositories.analytics import QUALITY_ISSUES
from app.repositories.explore_board import ExploreBoardRepository
from app.repositories.project import LabelRepository
from app.repositories.tag import TagRepository
from app.schemas.explore_board import (
    AnnotationBoard,
    Bars,
    CheckState,
    Heat,
    ImageBoard,
    ImageValues,
    LabelStatistics,
    NamedCount,
    ObjectValues,
    Points,
    Together,
)
from app.schemas.image_filters import REGION_COLUMNS, REGION_ROWS, ImageFilterParams

#: Different image sizes that are drawn, the most frequent ones
MAX_SIZES = 600
#: Images that are drawn as a dot in their own color
MAX_COLORS = 1000
#: Labels of which the board says how often they are together
MAX_TOGETHER = 10
#: Objects of one kind that are marked for the image under the pointer
MAX_OBJECTS = 100


@dataclass(frozen=True)
class Scale:
    """Where the bars of a chart begin and end."""

    edges: tuple[float, ...]
    #: Distance from an edge to the number before it. 0 for numbers with any decimals
    step: float = 0

    @property
    def inner(self) -> tuple[float, ...]:
        return self.edges[1:-1]

    @property
    def highs(self) -> list[float]:
        if self.step:
            return [round(edge - self.step, 3) for edge in self.edges[1:]]
        return [nextafter(edge, -inf) for edge in self.edges[1:]]

    def bars(
        self,
        counts: dict[int, int],
        median: float | None,
        images: dict[int, int] | None = None,
    ) -> Bars:
        places = range(len(self.edges) - 1)
        return Bars(
            edges=list(self.edges),
            highs=self.highs,
            counts=[counts.get(n, 0) for n in places],
            images=None if images is None else [images.get(n, 0) for n in places],
            median=median,
        )


def even(end: float, count: int) -> Scale:
    return Scale(tuple(round(end * n / count, 6) for n in range(count + 1)))


def whole(edges: Iterable[float]) -> Scale:
    """Bars of whole numbers."""
    return Scale(tuple(sorted({round(edge) for edge in edges})), step=1)


def file_size_scale(largest: int) -> Scale:
    """About 25 bars of a round number of KB or MB, as the page writes them, up to the size that 99 of 100 images of the project stay below."""
    rounds = [unit * n for unit in (1024, 1024**2) for n in (1, 2, 5, 10, 20, 50, 100, 200, 500)]
    end = max(largest, 25 * 1024)
    step = next((size for size in rounds if size * 25 >= end), rounds[-1])
    return whole(step * n for n in range(ceil(end / step) + 1))


def object_size_scale(pixels: int) -> Scale:
    """Four bars for every doubling of the size, from 4 pixels up to a square as large as the largest image of the project."""
    steps = ceil(4 * log2(max(pixels, 1) ** 0.5 / 4)) if pixels > 16 else 0
    return Scale(tuple(round(4 * 2 ** (n / 4), 4) for n in range(max(steps, 24) + 1)))


#: Edges fall on the limits at which the quality check reports a problem: 75 for blur, 0.15 and 0.85 for light, 7/64 for duplicates
IMAGE_SCALES: dict[str, Scale] = {
    **{channel: even(1, 40) for channel in ("red", "green", "blue")},
    "brightness": even(1, 40),
    "contrast": even(1, 40),
    "quality": even(1, 40),
    "colorfulness": even(0.5, 25),
    "laplacian": Scale(tuple(round(75 * 10 ** (n / 10), 3) for n in range(-6, 25))),
    # A distance of two hashes is a number of 64ths. The first bar has only exact copies
    "uniqueness": Scale(tuple(n / 64 for n in range(-1, 42, 2))),
    "aspect_ratio": Scale(
        tuple(round(0.4 * (2.5 / 0.4) ** (n / 21), 3) for n in range(22)), step=0.001
    ),
}
BOX_RATIO = Scale(tuple(round(2 ** (n / 5), 4) for n in range(-15, 16)))
POLYGON_POINTS = whole(3 * (256 / 3) ** (n / 24) for n in range(25))
POLYGON_FILL = even(1, 25)
OBJECT_COUNT = whole(range(32))
EXTENT = even(1, 20)

#: The filters of a chart that are more than `<name>_min` and `<name>_max`
OWN_FILTERS: dict[str, tuple[str, ...]] = {
    "sizes": ("width_min", "width_max", "height_min", "height_max"),
    "colors": ("warmth_min", "warmth_max", "brightness_min", "brightness_max"),
    "brightness": ("brightness_min", "brightness_max"),
    "issues": ("issues",),
    "tags": ("tag_ids",),
    "labels": ("labels",),
    "together": ("labels_together",),
    "box_region": ("box_region",),
    "polygon_region": ("polygon_region",),
    "box_extent": ("box_width_min", "box_width_max", "box_height_min", "box_height_max"),
}


def without_own(chart: str, filters: ImageFilterParams) -> ImageFilterParams:
    own = OWN_FILTERS.get(chart, (f"{chart}_min", f"{chart}_max"))
    return filters.model_copy(update=dict.fromkeys(own))


def _same_images(
    charts: Iterable[str], filters: ImageFilterParams
) -> list[tuple[ImageFilterParams, list[str]]]:
    """The charts by the filters they follow, so that those with the same are counted together."""
    groups: dict[str, tuple[ImageFilterParams, list[str]]] = {}
    for chart in charts:
        own = without_own(chart, filters)
        groups.setdefault(own.model_dump_json(), (own, []))[1].append(chart)
    return list(groups.values())


async def image_board(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams, with_pixels: bool
) -> ImageBoard:
    numbers = ExploreBoardRepository(connection, project_id)
    largest_file, _ = await numbers.extent()
    scales = IMAGE_SCALES | {"file_size": file_size_scale(largest_file)}
    bars: dict[str, Bars] = {}
    for own, names in _same_images(scales, filters):
        counts, medians = await numbers.image_bars(
            own, {name: scales[name].inner for name in names}
        )
        bars |= {name: scales[name].bars(counts[name], medians[name]) for name in names}

    sizes, sized = await numbers.sizes(without_own("sizes", filters), MAX_SIZES)
    colors, color_count = await numbers.colors(without_own("colors", filters), MAX_COLORS)
    pixels = None
    if with_pixels:
        shares, images = await numbers.pixels(filters)
        pixels = Points(
            points=[shares[start : start + 32] for start in range(0, len(shares), 32)],
            shown=images,
            total=images,
        )
    issues = await numbers.issue_counts(without_own("issues", filters))
    tag_counts = await numbers.tag_counts(without_own("tags", filters))
    tags = [
        NamedCount(
            id=str(tag["id"]),
            name=tag["name"],
            color=tag.get("color"),
            images=tag_counts[tag["id"]],
        )
        for tag in (
            await TagRepository.list_for_project(connection, project_id) if tag_counts else []
        )
        if tag["id"] in tag_counts
    ]
    check = CheckState(**await numbers.check_counts(filters))
    return ImageBoard(
        total=check.images,
        check=check,
        bars=bars,
        sizes=Points(points=sizes, shown=sum(images for *_, images in sizes), total=sized),
        colors=Points(points=colors, shown=len(colors), total=color_count),
        strongest=await numbers.strongest_colors(filters),
        pixels=pixels,
        issues=[
            NamedCount(id=issue, name=issue, images=issues.get(issue, 0))
            for issue in QUALITY_ISSUES
        ],
        tags=sorted(tags, key=lambda tag: (-tag.images, tag.name)),
    )


async def annotation_board(
    connection: AsyncConnection, project_id: int, filters: ImageFilterParams
) -> AnnotationBoard:
    numbers = ExploreBoardRepository(connection, project_id)
    _, largest_image = await numbers.extent()
    sizes = object_size_scale(largest_image)
    scales = {
        "box_size": sizes,
        "polygon_size": sizes,
        "box_ratio": BOX_RATIO,
        "polygon_points": POLYGON_POINTS,
        "polygon_fill": POLYGON_FILL,
    }
    bars: dict[str, Bars] = {}
    for own, names in _same_images(scales, filters):
        found, medians = await numbers.object_bars(
            own, {name: scales[name].inner for name in names}
        )
        for name in names:
            objects = {bar: count for bar, (count, _) in found[name].items()}
            on_images = {bar: count for bar, (_, count) in found[name].items()}
            bars[name] = scales[name].bars(objects, medians[name], on_images)

    per_count = await numbers.object_counts(without_own("object_count", filters))
    last = len(OBJECT_COUNT.edges) - 2
    counts: dict[int, int] = defaultdict(int)
    for count, images in per_count.items():
        counts[min(count, last)] += images
    bars["object_count"] = OBJECT_COUNT.bars(counts, _middle(per_count))

    names = {
        label["id"]: label
        for label in await LabelRepository.list_for_project(connection, project_id)
    }
    statistics = await numbers.labels(without_own("labels", filters))
    labels = sorted(
        (
            LabelStatistics(
                id=label, name=names[label]["name"], color=names[label].get("color"), **known
            )
            for label, known in statistics.items()
            if label in names
        ),
        key=lambda label: (-label.boxes - label.polygons, label.name),
    )
    top = [label.id for label in labels[:MAX_TOGETHER]]
    places = {label: place for place, label in enumerate(top)}
    pairs = await numbers.label_pairs(without_own("together", filters), top) if len(top) > 1 else []
    total, boxes, polygons = await numbers.totals(filters)
    return AnnotationBoard(
        total=total,
        boxes=boxes,
        polygons=polygons,
        bars=bars,
        box_heat=_heat(*await numbers.box_cells(without_own("box_region", filters))),
        polygon_heat=_heat(*await numbers.polygon_cells(without_own("polygon_region", filters))),
        extent_edges=list(EXTENT.edges),
        extent_highs=EXTENT.highs,
        extent=await numbers.box_extent(without_own("box_extent", filters), EXTENT.inner),
        labels=labels,
        together=Together(
            labels=top,
            pairs=sorted(
                (*sorted((places[one], places[other])), images) for one, other, images in pairs
            ),
        ),
    )


def _heat(cells: list[int], objects: int) -> Heat:
    return Heat(columns=REGION_COLUMNS, rows=REGION_ROWS, cells=cells, objects=objects)


def _middle(per_count: dict[int, int]) -> float | None:
    """The median of numbers that are given as how often each occurs."""
    total, passed = sum(per_count.values()), 0
    for count in sorted(per_count):
        passed += per_count[count]
        if passed * 2 >= total:
            return count
    return None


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
