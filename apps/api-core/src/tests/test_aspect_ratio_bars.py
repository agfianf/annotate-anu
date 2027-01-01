"""A bar of the aspect ratio chart has to find exactly the images it counts, as in the size chart."""

import pytest
from sqlalchemy import insert, select

from app.models.data_management import shared_images
from app.repositories.project_image import aspect_ratio_within, rounded_ratio
from app.services.analytics_service import ratio_bins
from tests.api_support import asgi_client, make_world
from tests.test_longer_side_filter import (  # noqa: F401
    UNKNOWN_SIZES,
    add_images,
    bars,
    check_every_bar,
    engine,
)

#: Eight images of a known size give four bars that are 0.5 wide. None has a stored ratio, like every image that was registered after the column was added.
SIZES = [
    (100, 300),
    # 0.5625, which Postgres and Python round to different sides
    (1080, 1920),
    # The last value of the first bar and the first one of the second
    (829, 1000),
    (83, 100),
    (133, 100),
    (400, 300),
    (183, 100),
    (700, 300),
]


@pytest.mark.slow
async def test_a_bar_finds_the_images_it_counts(engine):  # noqa: F811
    world = await make_world(engine)
    await add_images(engine, world, SIZES + UNKNOWN_SIZES)

    async with asgi_client(engine, world) as client:
        everything = await bars(client, world, "aspect_ratio_histogram", {})
        assert [(bar["bucket"], bar["min"], bar["max"], bar["count"]) for bar in everything] == [
            ("0.33-0.83", 0.33, 0.829, 3),
            ("0.83-1.33", 0.83, 1.329, 1),
            ("1.33-1.83", 1.33, 1.829, 2),
            ("1.83-2.33", 1.83, 2.333, 2),
        ]

        for others, measured in (({}, 8), ({"height_min": 300}, 5)):
            found = await check_every_bar(
                client, world, "aspect_ratio_histogram", "aspect_ratio", others
            )
            # No image is in two bars, and none is missing
            assert len(found) == len(set(found)) == measured
            assert set(found) <= set(SIZES)


@pytest.mark.parametrize("size", [(1080, 1920), (100, 300), (200, 300), (500, 500)])
async def test_images_of_one_shape_are_one_bar(engine, size):  # noqa: F811
    world = await make_world(engine)
    await add_images(engine, world, [size] * 3)

    async with asgi_client(engine, world) as client:
        found = await check_every_bar(client, world, "aspect_ratio_histogram", "aspect_ratio", {})
        assert found == [size] * 3


async def test_the_limits_are_rounded_like_the_ratio(engine):  # noqa: F811
    """The filter never rounds a ratio, so it has to agree with the rounded one that the chart starts and ends with, above all in the middle between two thousandths."""
    sizes = [(width, height) for width in range(1, 41) for height in range(1, 41)]
    # 0.5625, 1.0005, 0.9995, 1.2495 and 0.0005
    sizes += [(1080, 1920), (2001, 2000), (1999, 2000), (2499, 2000), (1, 2000), (1, 2001)]
    width, height = shared_images.c.width, shared_images.c.height
    ratio = rounded_ratio(width * 1.0 / height)

    async with engine.connect() as conn:
        await conn.execute(
            insert(shared_images),
            [
                {"file_path": f"ratios/{w}x{h}.jpg", "filename": "a.jpg", "width": w, "height": h}
                for w, h in sizes
            ],
        )
        ours = shared_images.c.file_path.startswith("ratios/")
        # Also limits between two thousandths, which a saved link or another client can have
        for limit in (0, 0.001, 0.562, 0.563, 0.999, 1.0, 1.001, 1.25, 1.333, 1.3333, 2, 40, 1e300):
            for within, rounded in (
                (aspect_ratio_within(limit, None), ratio >= limit),
                (aspect_ratio_within(None, limit), ratio <= limit),
                (aspect_ratio_within(limit, limit), ratio == limit),
            ):
                found, expected = [
                    set(await conn.execute(select(width, height).where(ours, condition)))
                    for condition in (within, rounded)
                ]
                assert found == expected, limit
        everything = await conn.execute(
            select(width).where(ours, aspect_ratio_within(0, float("inf")))
        )
        assert len(everything.all()) == len(sizes)
        await conn.rollback()


@pytest.mark.parametrize(
    "count,low,high",
    [(1, 0.563, 0.563), (2, 0.996, 1.003), (9, 0.29, 0.57), (10_000, 0.0, 12.345)],
)
def test_bins_leave_no_ratio_out_and_share_none(count, low, high):
    bins = ratio_bins(count, low, high)

    assert bins[0][0] <= low and bins[-1][1] == high
    assert all(start <= end for start, end in bins)
    # One thousandth is the smallest step between two ratios
    assert all(
        round(start * 1000) - round(end * 1000) == 1 for (_, end), (start, _) in zip(bins, bins[1:])
    )


def test_no_image_gives_no_bins():
    assert ratio_bins(0, 0.0, 0.0) == []
