"""Where the bars of the charts in Explore begin and end."""

from collections.abc import Iterable
from dataclasses import dataclass
from math import ceil, inf, log2, nextafter

from app.schemas.explore_board import Bars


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
        counts: list[int],
        median: float | None,
        images: list[int] | None = None,
    ) -> Bars:
        return Bars(
            edges=list(self.edges), highs=self.highs, counts=counts, images=images, median=median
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


def side_scale(largest: int) -> Scale:
    """About 24 bars of a round number of pixels, up to the widest or the tallest image of the project."""
    rounds = [unit * n // 10 for unit in (1, 10, 100, 1000, 10_000) for n in (10, 20, 25, 50)]
    step = next((size for size in rounds if size * 24 >= largest), rounds[-1])
    return whole(step * n for n in range(largest // step + 2))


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
