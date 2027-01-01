"""A bar of the size chart counts images by their longer side, so choosing it has to find exactly these images, everywhere the filter is sent."""

import pytest
from sqlalchemy import insert
from sqlalchemy.ext.asyncio import create_async_engine

from app.models.data_management import project_images, shared_images
from app.services.analytics_service import dimension_bins
from tests.api_support import asgi_client, make_world

#: Eight images of a known size give four bars of 200 px. 300, 500 and 700 are the first value of a bar.
SIZES = [
    (100, 50),
    (299, 10),
    (300, 40),
    (40, 300),
    (500, 500),
    (350, 700),
    (900, 450),
    (100, 900),
]
#: No bar counts these, although one of their sides may be known
UNKNOWN_SIZES = [(None, 300), (500, None), (0, 300), (None, None)]


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


async def add_images(engine, world, sizes: list[tuple]) -> None:
    async with engine.begin() as conn:
        for n, (width, height) in enumerate(sizes):
            image = await conn.scalar(
                insert(shared_images)
                .values(
                    file_path=f"sides/{world.project_id}/{n}.jpg",
                    filename=f"{n}.jpg",
                    width=width,
                    height=height,
                )
                .returning(shared_images.c.id)
            )
            await conn.execute(
                insert(project_images).values(project_id=world.project_id, shared_image_id=image)
            )


async def bars(client, world, chart: str, filters: dict) -> list[dict]:
    """A chart as Explore asks for it."""
    response = await client.get(f"{world.url}/analytics/enhanced-dataset-stats", params=filters)
    return response.json()["data"][chart]


async def check_every_bar(client, world, chart: str, field: str, others: dict) -> list[tuple]:
    """Chooses each bar on top of the filters `others`, and has every reader of the filter find the images it counts. Returns the sizes of all images found."""
    found = []
    for bar in await bars(client, world, chart, others):
        filters = others | {f"{field}_min": bar["min"], f"{field}_max": bar["max"]}
        gallery = await client.get(f"{world.url}/explore", params=filters)
        sidebar = await client.get(f"{world.url}/explore/sidebar", params=filters)
        coverage = await client.get(f"{world.url}/analytics/annotation-coverage", params=filters)
        export = await client.post(
            f"{world.url}/exports/preview",
            json={
                "export_mode": "detection",
                "output_format": "coco_json",
                "filter_snapshot": filters,
            },
        )
        counts = {
            "gallery": gallery.json()["data"]["total"],
            "sidebar": sidebar.json()["data"]["filtered_images"],
            "analytics": coverage.json()["data"]["total_images"],
            "export": export.json()["data"]["image_count"],
            "chart": sum(part["count"] for part in await bars(client, world, chart, filters)),
        }
        assert set(counts.values()) == {bar["count"]}, (filters, counts)
        found += [(image["width"], image["height"]) for image in gallery.json()["data"]["images"]]
    return found


@pytest.mark.slow
async def test_a_bar_finds_the_images_it_counts(engine):
    world = await make_world(engine)
    await add_images(engine, world, SIZES + UNKNOWN_SIZES)

    async with asgi_client(engine, world) as client:
        everything = await bars(client, world, "dimension_histogram", {})
        assert [(bar["min"], bar["max"], bar["count"]) for bar in everything] == [
            (100, 299, 2),
            (300, 499, 2),
            (500, 699, 1),
            (700, 900, 3),
        ]

        # Also on top of a filter that is there already, where the bars are others
        for others, measured in (({}, 8), ({"height_min": 300}, 5), ({"width_max": 300}, 5)):
            found = await check_every_bar(
                client, world, "dimension_histogram", "longer_side", others
            )
            # No image is in two bars, and none is missing
            assert len(found) == len(set(found)) == measured
            assert set(found) <= set(SIZES)


async def test_one_end_alone_and_the_filters_per_side(engine):
    world = await make_world(engine)
    await add_images(engine, world, SIZES + UNKNOWN_SIZES)

    async with asgi_client(engine, world) as client:
        for filters, expected in (
            ({"longer_side_min": 700}, 3),
            ({"longer_side_max": 300}, 4),
            # What a bar set before still means each side on its own: stored exports replay it
            ({"width_min": 700, "width_max": 900, "height_min": 700, "height_max": 900}, 0),
            ({"width_min": 300}, 5),
        ):
            gallery = await client.get(f"{world.url}/explore", params=filters)
            assert gallery.json()["data"]["total"] == expected, filters


@pytest.mark.parametrize(
    "count,low,high", [(1, 640, 640), (2, 10, 11), (500, 10, 13), (9, 1, 8), (10_000, 33, 7919)]
)
def test_bins_leave_no_value_out_and_share_none(count, low, high):
    bins = dimension_bins(count, low, high)

    assert bins[0][0] == low and bins[-1][1] == high
    assert all(start <= end for start, end in bins)
    assert all(end + 1 == start for (_, end), (start, _) in zip(bins, bins[1:]))


def test_no_image_gives_no_bins():
    assert dimension_bins(0, 0, 0) == []
