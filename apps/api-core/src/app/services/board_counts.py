"""The counting behind the boards of charts in Explore, on what `ExploreBoardRepository` read. No database here.

A number that was not measured is NaN, and no chart counts it.
"""

from collections.abc import Collection, Sequence

import numpy as np

from app.repositories.explore_board import SCOPE, Rows
from app.repositories.shape_filters import Kind
from app.schemas.image_filters import REGION_COLUMNS, REGION_ROWS

NONE: frozenset[str] = frozenset()


def bar_of(numbers: np.ndarray, edges: Sequence[float]) -> np.ndarray:
    """The bar each number is in. The first bar has everything below it too, and the last one everything above."""
    return np.searchsorted(np.array(edges[1:-1], dtype=float), numbers, side="right")


def count(places: np.ndarray, size: int) -> list[int]:
    return np.bincount(places, minlength=size).tolist()


def count_images(places: np.ndarray, images: np.ndarray, size: int, image_count: int) -> list[int]:
    """On how many images the objects at each place are."""
    if len(places) == 0:
        return [0] * size
    return count(_distinct(places.astype(np.int64) * image_count + images) // image_count, size)


def _distinct(numbers: np.ndarray) -> np.ndarray:
    ordered = np.sort(numbers)
    return ordered[np.concatenate(([True], ordered[1:] != ordered[:-1]))]


def known(numbers: np.ndarray) -> np.ndarray:
    return numbers[~np.isnan(numbers)]


def median(numbers: np.ndarray) -> float | None:
    """Of known numbers."""
    return float(np.median(numbers)) if len(numbers) else None


def percentiles(
    numbers: np.ndarray, groups: np.ndarray, size: int, at: Sequence[int]
) -> list[list[float] | None]:
    """Of the known numbers in each group, those below which so many of 100 stay."""
    is_known = ~np.isnan(numbers)
    numbers, groups = numbers[is_known], groups[is_known]
    ends = np.searchsorted(np.sort(groups), np.arange(1, size))
    parts = np.split(numbers[np.argsort(groups, kind="stable")], ends)
    return [np.percentile(part, at).round(1).tolist() if len(part) else None for part in parts]


def box_cells(
    left: np.ndarray, top: np.ndarray, right: np.ndarray, bottom: np.ndarray
) -> list[int]:
    """Boxes over each cell of the grid, row by row."""
    columns = REGION_COLUMNS + 1
    size = columns * (REGION_ROWS + 1)

    def corners(row: np.ndarray, column: np.ndarray) -> np.ndarray:
        return np.bincount(row * columns + column, minlength=size)

    # A box is counted at its four corners. Added up from the upper left, they give the boxes over each cell
    steps = corners(top, left) + corners(bottom + 1, right + 1)
    steps -= corners(top, right + 1) + corners(bottom + 1, left)
    cells = steps.reshape(-1, columns).cumsum(axis=0).cumsum(axis=1)
    return cells[:REGION_ROWS, :REGION_COLUMNS].ravel().tolist()


def polygon_cells(packed: np.ndarray) -> list[int]:
    """Polygons over each cell of the grid, row by row. Each polygon has a bit for every cell."""
    total = np.zeros(REGION_COLUMNS * REGION_ROWS, dtype=np.int64)
    for start in range(0, len(packed), 20_000):
        total += np.unpackbits(packed[start : start + 20_000], axis=1).sum(axis=0, dtype=np.int64)
    return total.tolist()


class Annotated:
    """The boxes and polygons of a board and their images. Every method takes the filters to leave out, `apart`, which are those of the chart it is for."""

    def __init__(
        self, images: Rows, objects: dict[Kind, Rows], of_interest: Sequence[int] = ()
    ) -> None:
        """`of_interest` are the labels whose objects are listed, none for all of them. They change nothing about which images match."""
        self._images, self._objects, self._of_interest = images, objects, of_interest
        self.image_count = len(images.columns["place"])
        self._known: dict[tuple, np.ndarray] = {}

    def _once(self, key: tuple, work) -> np.ndarray:
        """Most charts have no filter of their own that is set, and so see the same."""
        if key not in self._known:
            self._known[key] = work()
        return self._known[key]

    def _in_use(self, apart: Collection[str]) -> frozenset[str]:
        groups = {
            group for rows in (self._images, *self._objects.values()) for group in rows.groups
        }
        return frozenset(apart) & groups

    def _in_use_by_objects(self) -> set[str]:
        return {group for rows in self._objects.values() for group in rows.groups}

    def kinds_needed(self, apart: Collection[str] = NONE) -> list[Kind]:
        """The kinds of which an image needs an object that meets the filters, as `shape_filters.kinds_needed` has them."""
        return [
            kind
            for kind, rows in self._objects.items()
            if any(group.startswith(f"{kind}_") and group not in apart for group in rows.groups)
        ]

    def images(self, apart: Collection[str] = NONE) -> np.ndarray:
        """Whether each image matches."""
        return self._once(("images", self._in_use(apart)), lambda: self._matching(apart))

    def _matching(self, apart: Collection[str]) -> np.ndarray:
        matching = self._images.meeting(apart)
        has = []
        for kind, rows in self._objects.items():
            has.append(np.zeros(self.image_count, dtype=bool))
            has[-1][rows.columns["image"][rows.meeting(apart)]] = True
        needed = self.kinds_needed(apart)
        if needed:
            for kind, has_kind in zip(self._objects, has):
                if kind in needed:
                    matching = matching & has_kind
        elif self._in_use_by_objects() - {SCOPE, *apart}:
            # What a box and a polygon can both meet, such as a label
            matching = matching & np.logical_or.reduce(has)
        return matching

    def _chosen(self, kind: Kind, apart: Collection[str]) -> np.ndarray:
        rows = self._objects[kind]
        return self._once(
            (kind, self._in_use(apart)),
            lambda: np.flatnonzero(rows.meeting(apart) & self.images(apart)[rows.columns["image"]]),
        )

    def objects(self, kind: Kind, apart: Collection[str], *columns: str) -> list[np.ndarray]:
        """These columns of the objects that meet the filters, on the images that match."""
        rows, chosen = self._objects[kind], self._chosen(kind, apart)
        return [rows.columns[column][chosen] for column in columns]

    def objects_per_image(self, apart: Collection[str]) -> np.ndarray:
        """Of each image that matches, all its objects in the project, whatever the filters ask of one."""
        every = sum(
            np.bincount(rows.columns["image"], minlength=self.image_count)
            for rows in self._objects.values()
        )
        return every[self.images(apart)]

    def labelled(self, apart: Collection[str]) -> dict[str, np.ndarray]:
        """`label`, `image`, `size` and `is_box` of the objects whose label leaves their image when it is chosen."""
        parts = [
            (*self.objects(kind, apart, "label", "image", "size"), kind) for kind in self._objects
        ]
        label, image, size = (np.concatenate(columns) for columns in list(zip(*parts))[:3])
        is_box = np.repeat([kind == "box" for *_, kind in parts], [len(part[0]) for part in parts])
        is_left = (label >= 0) & self._has_each_kind(label, image, is_box, apart)
        found = {"label": label, "image": image, "size": size, "is_box": is_box}
        return {name: column[is_left] for name, column in found.items()}

    def _has_each_kind(
        self, places: np.ndarray, image: np.ndarray, is_box: np.ndarray, apart: Collection[str]
    ) -> np.ndarray:
        """Whether the image of each object has all kinds that the filters need at the same place, such as the same label or bar. With filters for a box and for a polygon, an image needs one of each there."""
        pair = places.astype(np.int64) * self.image_count + image
        is_left = np.ones(len(pair), dtype=bool)
        for kind in self.kinds_needed(apart):
            is_left &= np.isin(pair, pair[is_box == (kind == "box")])
        return is_left

    def _listed(
        self, apart: Collection[str], columns: Sequence[str]
    ) -> tuple[list[np.ndarray], np.ndarray, np.ndarray]:
        """These columns of the objects that meet the filters, which of them are boxes, and which of them have a label of interest."""
        kinds = self.kinds_needed(apart) or list(self._objects)
        parts = [self.objects(kind, apart, *columns, "label") for kind in kinds]
        *found, label = (np.concatenate(column) for column in zip(*parts))
        is_box = np.repeat([kind == "box" for kind in kinds], [len(part[0]) for part in parts])
        return (
            found,
            is_box,
            np.isin(label, self._of_interest) if self._of_interest else label >= -1,
        )

    def listed(self, apart: Collection[str], *columns: str) -> list[np.ndarray]:
        """These columns of the objects that Explore lists one by one. A filter about boxes alone lists no polygons, and one about polygons no boxes."""
        found, _, is_listed = self._listed(apart, columns)
        return [column[is_listed] for column in found]

    def listed_kinds(self) -> tuple[int, int]:
        """How many boxes and how many polygons are listed under all filters."""
        _, is_box, is_listed = self._listed((), ())
        return int(np.count_nonzero(is_box & is_listed)), int(np.count_nonzero(~is_box & is_listed))

    def listed_by_bar(
        self, apart: Collection[str], number: str, edges: Sequence[float]
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Of the listed objects with this number: the number, its bar, and the image."""
        (numbers, image), is_box, is_listed = self._listed(apart, (number, "image"))
        places = bar_of(numbers, edges)
        is_left = ~np.isnan(numbers)
        # One without a number is in no bar, and so at a place of its own
        places[~is_left] = len(edges)
        is_left &= is_listed & self._has_each_kind(places, image, is_box, apart)
        return numbers[is_left], places[is_left], image[is_left]

    def on_images(self, labels: Sequence[int], apart: Collection[str]) -> np.ndarray:
        """Which of these labels (rows) is on which image (columns) that matches. Any object in the job or the tasks counts, whatever the filters ask of one."""
        on = np.zeros((len(labels), self.image_count), dtype=bool)
        for rows in self._objects.values():
            in_scope = rows.meeting(set(rows.groups) - {SCOPE})
            for row, label in enumerate(labels):
                on[row, rows.columns["image"][in_scope & (rows.columns["label"] == label)]] = True
        return on & self.images(apart)
