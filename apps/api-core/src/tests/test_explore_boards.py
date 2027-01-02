"""Every bar, cell, label and dot of the three boards has to count exactly what the gallery finds when it is chosen, whatever other filters are set.

The images are random, with a fixed seed: many objects are on an edge between two bars or cells on purpose, and some images are in two jobs, in another project, of unknown size or without a finished check.
"""

import asyncio
import random
from collections import Counter
from itertools import groupby, product

import numpy as np
import pytest
from PIL import Image as Picture
from sqlalchemy import insert, select, update
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.models.annotation import detections, segmentations
from app.models.data_management import (
    project_images,
    shared_image_tags,
    shared_images,
    tag_categories,
    tags,
)
from app.models.image import images
from app.models.image_quality import image_quality_metrics
from app.models.job import jobs
from app.models.object_measures import detection_measures, segmentation_measures
from app.models.project import labels
from app.models.task import tasks
from app.repositories.analytics import AnalyticsRepository
from app.repositories.image_quality import ImageQualityRepository
from app.repositories.object_crop import ObjectCropRepository
from app.schemas.image_filters import ImageFilterParams
from app.services.explore_board import annotation_board
from app.services.image_quality_service import ImageQualityService
from tests.api_support import asgi_client, make_world
from tests.router_support import recorded_statements

IMAGES = 90


def outline(rng, left, top, right, bottom):
    """A polygon that touches all four sides of its box, often with its corners on the lines of the grid."""
    middle = [(left + right) / 2, (top + bottom) / 2]
    points = [[middle[0], top], [right, middle[1]], [middle[0], bottom], [left, middle[1]]]
    return points + [[left, middle[1]]] * rng.choice([0, 0, 1, 5])


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


@pytest.fixture(scope="module")
def world(db_engine):
    """Made once. Each test has an event loop of its own, so this one has one too."""

    async def make():
        engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
        try:
            return await make_images(engine)
        finally:
            await engine.dispose()

    return asyncio.run(make())


async def make_images(engine):
    rng = random.Random(7)
    # Of its own, so that what it describes changes none of the objects
    files = random.Random(9)
    world = await make_world(engine)
    other = await make_world(engine)
    async with engine.begin() as conn:
        label_ids = [world.label_id]
        for name in ("bench", "dog", "tree"):
            label_ids.append(
                await conn.scalar(
                    insert(labels)
                    .values(project_id=world.project_id, name=name)
                    .returning(labels.c.id)
                )
            )
        tag_ids = {}
        for name in ("night", "rain"):
            category = await conn.scalar(
                insert(tag_categories)
                .values(project_id=world.project_id, name=name)
                .returning(tag_categories.c.id)
            )
            tag = await conn.scalar(
                insert(tags)
                .values(project_id=world.project_id, category_id=category, name=name)
                .returning(tags.c.id)
            )
            tag_ids[tag] = category

        async def add_jobs(project_id, count):
            task = await conn.scalar(
                insert(tasks).values(project_id=project_id, name="task").returning(tasks.c.id)
            )
            return task, [
                await conn.scalar(
                    insert(jobs).values(task_id=task, sequence_number=n).returning(jobs.c.id)
                )
                for n in range(count)
            ]

        world.task_id, job_ids = await add_jobs(world.project_id, 2)
        _, more = await add_jobs(world.project_id, 1)
        job_ids += more
        _, foreign = await add_jobs(other.project_id, 1)

        for n in range(IMAGES):
            size = rng.choice([(640, 480), (480, 640), (1000, 1000), (1920, 1080), (None, 100)])
            if n % 15 == 3:
                # It has no size in the charts of both sides, but the filter of the width finds it
                size = (1500, None)
            ending = files.choice(["jpg", "JPEG", "png", "webp", "tif", ""])
            shared = await conn.scalar(
                insert(shared_images)
                .values(
                    file_path=f"boards/{world.project_id}/{n}.jpg",
                    filename=f"{n}.{ending}".rstrip("."),
                    width=size[0],
                    height=size[1],
                    file_size_bytes=rng.choice([20_000, 50_000, 123_456, 900_000]),
                    mime_type=files.choice([None, f"image/{ending or 'x-ms-bmp'}"]),
                    metadata=files.choice(
                        [None, {}, {"camera": "x"}, *({"channels": n} for n in (0, 1, 3, 3, 4))]
                    ),
                )
                .returning(shared_images.c.id)
            )
            await conn.execute(
                insert(project_images).values(project_id=world.project_id, shared_image_id=shared)
            )
            for tag, category in tag_ids.items():
                if rng.random() < 0.4:
                    await conn.execute(
                        insert(shared_image_tags).values(
                            project_id=world.project_id,
                            shared_image_id=shared,
                            tag_id=tag,
                            category_id=category,
                        )
                    )
            if n % 10:
                steps = [rng.randint(0, 40) / 40 for _ in range(6)]
                await conn.execute(
                    insert(image_quality_metrics).values(
                        shared_image_id=shared,
                        status="failed" if n % 10 == 1 else "completed",
                        red_avg=steps[0],
                        green_avg=steps[1],
                        blue_avg=steps[2],
                        brightness=steps[3],
                        contrast=steps[4],
                        overall_quality=steps[5],
                        sharpness=min(1, n / 50),
                        laplacian_variance=rng.choice([None, 2, 75, 74.9, 500, 30_000]),
                        uniqueness=rng.randint(0, 64) / 64,
                        issues=rng.sample(
                            ["blur", "low_brightness", "duplicate"], rng.randint(0, 2)
                        ),
                        pixel_histogram=rng.choice([None, [], [312] * 96]),
                    )
                )
            places = [(job, False) for job in rng.sample(job_ids, rng.choice([0, 1, 1, 2]))]
            for job, is_foreign in [*places, (foreign[0], True)]:
                image = await conn.scalar(
                    insert(images)
                    .values(
                        job_id=job,
                        shared_image_id=shared,
                        filename=f"{n}.jpg",
                        s3_key=f"{n}.jpg",
                        width=size[0] or 1,
                        height=size[1] or 1,
                        sequence_number=n,
                    )
                    .returning(images.c.id)
                )
                for _ in range(rng.choice([0, 1, 3, 6])):
                    left, top = rng.randint(0, 30) / 32, rng.randint(0, 22) / 24
                    wide = rng.choice([0, 1 / 32, 1 / 20, 0.2, rng.random()])
                    high = rng.choice([1 / 24, 1 / 20, 0.2, rng.random()])
                    box = (left, top, min(1, left + wide), min(1, top + high))
                    label = (
                        await conn.scalar(
                            select(labels.c.id).where(labels.c.project_id == other.project_id)
                        )
                        if is_foreign
                        else rng.choice(label_ids)
                    )
                    known = {
                        "image_id": image,
                        "label_id": label,
                        "confidence": rng.choice([None, 0.3, 0.9]),
                    }
                    if rng.random() < 0.5:
                        corners = dict(zip(("x_min", "y_min", "x_max", "y_max"), box))
                        await conn.execute(insert(detections).values(**known, **corners))
                    else:
                        corners = {
                            f"bbox_{name}": edge
                            for name, edge in zip(("x_min", "y_min", "x_max", "y_max"), box)
                        }
                        await conn.execute(
                            insert(segmentations).values(
                                **known, **corners, polygon=outline(rng, *box)
                            )
                        )
        await measure_objects(conn)
    world.label_ids, world.tag_ids, world.job_ids = label_ids, list(tag_ids), job_ids
    return world


async def measure_objects(conn):
    """Most objects get numbers, often on the edge of a bar. Some were not looked at, and some could not be read."""
    rng = random.Random(8)
    for table, measures in (
        (detections, detection_measures),
        (segmentations, segmentation_measures),
    ):
        for object_id in list(
            await conn.scalars(
                select(table.c.id)
                .where(~select(measures).where(measures.c.object_id == table.c.id).exists())
                .order_by(
                    table.c.created_at,
                    table.c.x_min if "x_min" in table.c else table.c.area_share,
                    table.c.id,
                )
            )
        ):
            names = ("red", "green", "blue", "brightness", "contrast")
            numbers = {name: rng.randint(0, 40) / 40 for name in names}
            numbers["laplacian"] = rng.choice([2, 75, 74.9, 500, 30_000])
            numbers["pixel_histogram"] = [312] * 96
            chance = rng.random()
            if chance < 0.9:
                await conn.execute(
                    insert(measures).values(
                        object_id=object_id, **(numbers if chance < 0.8 else {})
                    )
                )


#: Filters that are set before a bar is chosen. The pairs of a box and a polygon are where the labels go wrong most easily
BASES = {
    "nothing": {},
    "one task": "task",
    "one job": "job",
    "a label": {"labels": [0]},
    "a label with confidence": "confident",
    "a box size": {"box_size_min": 20, "box_size_max": 200},
    "a box and a polygon": {"box_size_min": 20, "polygon_size_min": 30},
    "a label and how full it is": {"labels": [1], "polygon_fill_min": 0.3},
    "an area and a label": {"box_region": "4,4,20,15", "labels": [0]},
    "an area of polygons": {"polygon_region": "0,0,10,10", "polygon_points_max": 5},
    "labels together and a small box": {"labels_together": [0, 1], "box_size_max": 300},
    "numbers of the image": {
        "brightness_min": 0.15,
        "warmth_max": 0.4,
        "colorfulness_min": 0.1,
        "object_count_max": 9,
    },
    "a tag and a problem": {"tag_ids": [0], "issues": ["blur"]},
    "dark objects": {"object_brightness_max": 0.5, "object_size_min": 15},
    "a dark object with a label": {"object_brightness_max": 0.5, "labels": [0]},
    "a reddish box and polygon": {
        "box_size_min": 20,
        "polygon_size_min": 20,
        "object_warmth_min": 0,
    },
    "sharp objects and labels together": {"labels_together": [0, 1], "object_laplacian_min": 75},
    "what the files are": {"formats": ["jpg", "WEBP"], "channels": ["3", "unknown"]},
    "annotated and wide": {"is_annotated": True, "width_min": 500, "width_max": 1500},
    "width of a box": {"box_width_max": 0.3, "box_height_min": 0.05, "box_ratio_max": 2},
}


def filters_of(world, name) -> dict:
    base = BASES[name]
    if base == "task":
        return {"task_ids": [world.task_id]}
    if base == "job":
        return {"job_id": world.job_ids[0]}
    if base == "confident":
        return {"labels": [f"{world.label_ids[0]}:0.5:1"]}
    base = dict(base)
    for key, ids in (
        ("labels", "label_ids"),
        ("labels_together", "label_ids"),
        ("tag_ids", "tag_ids"),
    ):
        if key in base:
            base[key] = [str(getattr(world, ids)[n]) for n in base[key]]
    return base


async def board(client, world, kind, filters) -> dict:
    response = await client.get(f"{world.url}/analytics/boards/{kind}", params=filters)
    assert response.status_code == 200, response.text
    return response.json()["data"]


class Gallery:
    """How many images the filters of the gallery find, each answer once. It skips the web request, of which there would be thousands."""

    def __init__(self, connection, world):
        self._connection, self._project_id, self._known = connection, world.project_id, {}

    async def finds(self, filters: dict) -> int:
        params = ImageFilterParams(**filters)
        key = params.model_dump_json()
        if key not in self._known:
            self._known[key] = await AnalyticsRepository.count_images(
                self._connection, self._project_id, params
            )
        return self._known[key]


def chosen(name: str, bars: dict, first: int, last: int | None = None) -> dict:
    """The filter that a bar stands for, or several beside each other, as the web app sets it."""
    last = first if last is None else last
    found = {}
    if first > 0:
        found[f"{name}_min"] = bars["edges"][first]
    if last < len(bars["counts"]) - 1:
        found[f"{name}_max"] = bars["highs"][last]
    whole = name in ("file_size", "width", "height", "object_count", "polygon_points")
    return {key: int(value) if whole else value for key, value in found.items()}


async def check_bars(gallery, name, bars, others) -> None:
    """Every bar by itself. Empty ones beside each other are asked for together."""
    others = {
        key: value for key, value in others.items() if key not in (f"{name}_min", f"{name}_max")
    }
    place = 0
    for is_empty, group in groupby(bars["images"] or bars["counts"], key=lambda count: count == 0):
        counts = list(group)
        for start, count in [(0, 0)] if is_empty else enumerate(counts):
            first = place + start
            bar = chosen(name, bars, first, first + len(counts) - 1 if is_empty else first)
            # All bars of a chart together are no filter, and nothing was measured then
            if bar:
                assert await gallery.finds({**others, **bar}) == count, (name, bar)
        place += len(counts)


async def check_annotated(gallery, found, filters) -> None:
    """The count of a board beside what the gallery finds with the filter on either side."""
    others = {key: value for key, value in filters.items() if key != "is_annotated"}
    assert found["is_annotated"] == {
        "yes": await gallery.finds({**others, "is_annotated": True}),
        "no": await gallery.finds({**others, "is_annotated": False}),
    }


@pytest.mark.slow
@pytest.mark.parametrize(
    "base",
    [
        "nothing",
        "one job",
        "a box and a polygon",
        "numbers of the image",
        "a tag and a problem",
        "what the files are",
        "annotated and wide",
    ],
)
async def test_a_bar_of_an_image_finds_what_it_counts(engine, world, base):
    filters = filters_of(world, base)
    async with asgi_client(engine, world) as client, engine.connect() as connection:
        gallery = Gallery(connection, world)
        found = await board(client, world, "images", filters)
        assert found["total"] == found["check"]["images"] == await gallery.finds(filters)
        for name, bars in found["bars"].items():
            await check_bars(gallery, name, bars, filters)
        for issue in found["issues"]:
            assert await gallery.finds({**filters, "issues": [issue["id"]]}) == issue["images"]
        for tag in found["tags"]:
            assert await gallery.finds({**filters, "tag_ids": [tag["id"]]}) == tag["images"]
        for name in ("formats", "channels"):
            others = {key: value for key, value in filters.items() if key != name}
            assert sum(each["images"] for each in found[name]) == await gallery.finds(others)
            for each in found[name]:
                assert await gallery.finds({**others, name: [each["id"]]}) == each["images"]
        await check_annotated(gallery, found, filters)
        assert found["sizes"]["shown"] == found["sizes"]["total"]
        for width, height, count in found["sizes"]["points"]:
            size = {
                "width_min": width,
                "width_max": width,
                "height_min": height,
                "height_max": height,
            }
            assert await gallery.finds({**filters, **size}) == count
        warm = {
            key: value
            for key, value in filters.items()
            if not key.startswith(("warmth", "brightness"))
        }
        assert found["colors"]["total"] == await gallery.finds({**warm, "warmth_min": -1})
        wide = found["bars"]["aspect_ratio"]
        assert found["landscape"] == sum(
            count for edge, count in zip(wide["edges"], wide["counts"]) if edge > 1
        ), "None of the sizes is between 1 and the next edge"


@pytest.mark.slow
@pytest.mark.parametrize("base", BASES)
async def test_a_bar_of_an_object_finds_what_it_counts(engine, world, base):
    filters = filters_of(world, base)
    async with asgi_client(engine, world) as client, engine.connect() as connection:
        gallery = Gallery(connection, world)
        found = await board(client, world, "annotations", filters)
        assert found["total"] == await gallery.finds(filters)
        for name, bars in found["bars"].items():
            await check_bars(gallery, name, bars, filters)
        await check_annotated(gallery, found, filters)

        others = {
            key: value
            for key, value in filters.items()
            if not key.startswith(("box_width", "box_height"))
        }
        edges = {"edges": found["extent_edges"], "highs": found["extent_highs"], "counts": [0] * 20}
        for width, height, _, count in found["extent"]:
            cell = {**chosen("box_width", edges, width), **chosen("box_height", edges, height)}
            assert await gallery.finds({**others, **cell}) == count, (width, height)

        others = {key: value for key, value in filters.items() if key != "labels"}
        counted = {label["id"]: label["images"] for label in found["labels"]}
        for label in map(str, world.label_ids):
            assert await gallery.finds({**others, "labels": [label]}) == counted.get(label, 0)

        others = {key: value for key, value in filters.items() if key != "labels_together"}
        top = found["together"]["labels"]
        pairs = {(one, other): count for one, other, count in found["together"]["pairs"]}
        for one, other in product(range(len(top)), repeat=2):
            if one < other:
                both = {**others, "labels_together": [top[one], top[other]]}
                assert await gallery.finds(both) == pairs.get((one, other), 0)


@pytest.mark.slow
@pytest.mark.parametrize("base", BASES)
async def test_a_bar_of_the_pixels_finds_what_it_counts(engine, world, base):
    filters = filters_of(world, base)

    async def list_objects(connection, filters):
        params = ImageFilterParams(**filters)
        _, objects, on = await ObjectCropRepository.page(
            connection, world.project_id, params, page=1, page_size=1
        )
        return objects, on

    async with asgi_client(engine, world) as client, engine.connect() as connection:
        gallery = Gallery(connection, world)
        found = await board(client, world, "objects", {**filters, "pixels": True})
        assert (found["check"]["objects"], found["total"]) == await list_objects(
            connection, filters
        )
        assert found["pixels"]["total"] == found["check"]["measured"] == sum(found["strongest"])
        listed = await ObjectCropRepository.page(
            connection, world.project_id, ImageFilterParams(**filters), page=1, page_size=5000
        )
        kinds = Counter(row["kind"] for row in listed[0])
        assert (found["boxes"], found["polygons"]) == (kinds["box"], kinds["polygon"])
        for name, bars in found["bars"].items():
            own = (f"{name}_min", f"{name}_max")
            others = {key: value for key, value in filters.items() if key not in own}
            for bar, count in enumerate(bars["counts"]):
                # The charts share their code, so of most only the bars with something in them
                if count or name in ("object_contrast", "object_size"):
                    one = {**others, **chosen(name, bars, bar)}
                    listed = await list_objects(connection, one)
                    assert listed == (count, bars["images"][bar]), (name, bar)
                    if name == "object_contrast" and "labels_together" not in filters:
                        assert await gallery.finds(one) == bars["images"][bar]
        own = ("object_warmth", "object_brightness")
        tones = {key: value for key, value in filters.items() if not key.startswith(own)}
        of_all = await list_objects(connection, {**tones, "object_warmth_min": -1})
        # As a filter it also asks for a measured object of each kind, where a box and a polygon are needed
        if not {"box_size_min", "polygon_size_min"} <= filters.keys():
            assert found["colors"]["total"] == of_all[0]


@pytest.mark.parametrize(
    "base", ["nothing", "one task", "a box and a polygon", "an area and a label"]
)
async def test_heatmaps_count_what_an_area_finds(engine, world, base):
    """A cell counts objects and the gallery finds images, so each object is asked for with the cells it covers."""
    filters = filters_of(world, base)
    async with asgi_client(engine, world) as client, engine.connect() as connection:
        gallery = Gallery(connection, world)
        found = await board(client, world, "annotations", filters)
        for kind in ("box", "polygon"):
            heat = found[f"{kind}_heat"]
            others = {key: value for key, value in filters.items() if key != f"{kind}_region"}
            for cell in range(0, len(heat["cells"]), 37):
                row, column = divmod(cell, heat["columns"])
                area = {f"{kind}_region": f"{column},{row},{column},{row}"}
                images_found = await gallery.finds({**others, **area})
                counted = heat["cells"][cell]
                assert (counted == 0) == (images_found == 0) and images_found <= counted
                # Exactly so many objects meet the filters once the area is one of them
                within = await annotation_board(
                    connection, world.project_id, ImageFilterParams(**{**others, **area})
                )
                assert (within.boxes if kind == "box" else within.polygons) == counted


async def test_a_chosen_pair_of_labels_moves_none_of_them(engine, world):
    async with asgi_client(engine, world) as client:
        before = (await board(client, world, "annotations", {}))["together"]
        assert len(before["labels"]) == 4
        for pair in (before["labels"][:2], before["labels"][2:]):
            after = await board(client, world, "annotations", {"labels_together": pair})
            assert after["together"] == before
        # Nor does one without images empty the chart
        nothing = {"labels_together": before["labels"], "search": "1", "box_size_min": 0}
        alone = await board(client, world, "annotations", {"search": "1", "box_size_min": 0})
        found = await board(client, world, "annotations", nothing)
        assert found["together"] == alone["together"]


async def test_cells_of_boxes_and_outlines(engine, world):
    """The cells are those a fine picture of the objects touches."""
    async with engine.connect() as conn:
        found = (
            await conn.execute(
                select(segmentations.c.polygon, segmentations.c.cells, segmentations.c.area_share)
            )
        ).all()
    assert len(found) > 50
    for polygon, cells, area in found:
        xs, ys = np.array(polygon).T
        grid = np.array([int(bit) for bit in str(cells)]).reshape(24, 32)
        rows, columns = np.nonzero(grid)
        assert columns.min() == min(int(xs.min() * 32), 31) and rows.min() == min(
            int(ys.min() * 24), 23
        )
        assert columns.max() <= min(int(xs.max() * 32), 31) and rows.max() <= min(
            int(ys.max() * 24), 23
        )
        # A diamond fills half of its box
        assert area == pytest.approx((xs.max() - xs.min()) * (ys.max() - ys.min()) / 2, abs=1e-9)


async def test_unusual_outlines_are_stored(engine, world):
    """No outline may stop a save: what has no area has no cells."""
    async with engine.connect() as conn:
        image = await conn.scalar(select(images.c.id).limit(1))
        for polygon, points, has_cells in (
            (None, None, False),
            ([], None, False),
            ([[0.5, 0.5]], 1, False),
            ([[0], [1, 1], [0.2, 0.2]], 3, False),
            ({"a": 1}, None, False),
            ([[-3, -3], [9, -3], [9, 9], [-3, 9]], 4, True),
        ):
            row = (
                await conn.execute(
                    insert(segmentations)
                    .values(image_id=image, label_id=world.label_ids[0], polygon=polygon)
                    .returning(segmentations)
                )
            ).one()
            assert row.point_count == points and (row.cells is not None) == has_cells
        changed = (
            await conn.execute(
                update(segmentations)
                .where(segmentations.c.id == row.id)
                .values(polygon=[[0, 0], [0.5, 0], [0.5, 0.5]])
                .returning(segmentations.c.point_count, segmentations.c.area_share)
            )
        ).one()
        assert tuple(changed) == (3, 0.125)
        await conn.rollback()


async def test_too_large_a_number_is_refused(engine, world):
    async with asgi_client(engine, world) as client:
        for end in ("min", "max"):
            response = await client.get(
                f"{world.url}/explore", params={f"polygon_points_{end}": 3_000_000_000}
            )
            assert response.status_code == 422


@pytest.mark.parametrize(
    "area", ["1,2,3", "5,0,4,3", "0,0,32,3", "0,0,3,24", "a,b,c,d", "-1,0,3,3", "0,0,3,3,3"]
)
async def test_an_area_that_is_none_is_refused(engine, world, area):
    async with asgi_client(engine, world) as client:
        response = await client.get(f"{world.url}/explore", params={"box_region": area})
        assert response.status_code == 422


async def test_places_of_single_images(engine, world):
    async with engine.connect() as conn:
        ids = list(
            await conn.scalars(
                select(project_images.c.shared_image_id).where(
                    project_images.c.project_id == world.project_id
                )
            )
        )
    async with asgi_client(engine, world) as client:
        response = await client.post(
            f"{world.url}/analytics/boards/values",
            json={"image_ids": [*map(str, ids[:60]), str(world.label_id)]},
        )
        found = response.json()["data"]
        assert len(found) == 60
        whole = await board(
            client, world, "annotations", {"image_uids": [str(i) for i in ids[:60]]}
        )
        kinds = Counter(known["kind"] for image in found.values() for known in image["objects"])
        assert (kinds["box"], kinds["polygon"]) == (whole["boxes"], whole["polygons"])
        measured = [known for image in found.values() for known in image["objects"] if known["red"]]
        assert measured and all(known["laplacian"] for known in measured)


async def test_the_pixels_come_only_when_asked_for(engine, world):
    async with asgi_client(engine, world) as client:
        assert (await board(client, world, "images", {}))["pixels"] is None
        pixels = (await board(client, world, "images", {"pixels": True}))["pixels"]
        assert [len(channel) for channel in pixels["points"]] == [32, 32, 32]
        assert pixels["points"][0][0] == pytest.approx(0.0312) and 0 < pixels["total"] < IMAGES


async def test_a_project_without_images(engine):
    empty = await make_world(engine)
    async with asgi_client(engine, empty) as client:
        found = await board(client, empty, "images", {"pixels": True})
        assert found["total"] == 0 and sum(found["bars"]["brightness"]["counts"]) == 0
        found = await board(client, empty, "annotations", {})
        assert (found["total"], found["boxes"], found["labels"]) == (0, 0, [])
        pixels = await board(client, empty, "objects", {"pixels": True})
        assert (pixels["total"], pixels["check"]["objects"], pixels["strongest"]) == (0, 0, [0] * 3)
        assert sum(found["box_heat"]["cells"]) == sum(found["polygon_heat"]["cells"]) == 0


def test_every_filter_of_a_chart_exists():
    """A wrong name would be taken for a filter that is never set."""
    from app.repositories.explore_board import fields_of, groups_in_use
    from app.services import explore_board as boards

    groups = {*boards.IMAGE_FILTERS, "labels", "labels_together", "object_count"}
    groups |= {*boards.SHARED_FILTERS}
    groups |= {group for own in boards.OBJECT_FILTERS.values() for group in own}
    for own in boards.OWN_FILTERS.values():
        assert groups.issuperset(own)
    assert all(fields_of(group) for group in groups)
    filters = ImageFilterParams(box_width_min=0, box_size_max=5, labels=[], issues=None)
    assert groups_in_use(filters, sorted(groups)) == ["box_size", "box_width"]


async def test_images_of_an_earlier_version_are_measured_once_more(engine, tmp_path, monkeypatch):
    """They keep their numbers and stay in the filters, and one that cannot be read is not tried again and again."""
    monkeypatch.setattr(settings, "SHARE_ROOT", tmp_path)
    old = await make_world(engine)
    pixels = np.zeros((40, 40, 3), dtype=np.uint8)
    pixels[:, 20:, 0] = 255
    Picture.fromarray(pixels).save(tmp_path / "there.png")
    (tmp_path / "broken.png").write_bytes((tmp_path / "there.png").read_bytes()[:60])
    # A share below the image folder, and the whole folder, while they are not mounted
    (tmp_path / "cvat-share").mkdir()
    (tmp_path / "away").mkdir()
    async with engine.begin() as conn:
        ids = {}
        for name in ("there.png", "gone.png", "broken.png", "old/gone.png"):
            ids[name] = await conn.scalar(
                insert(shared_images)
                .values(file_path=name, filename=name, width=40, height=40)
                .returning(shared_images.c.id)
            )
            await conn.execute(
                insert(project_images).values(project_id=old.project_id, shared_image_id=ids[name])
            )
            await conn.execute(
                insert(image_quality_metrics).values(
                    shared_image_id=ids[name], status="completed", sharpness=1, brightness=0.42
                )
            )
    async with asgi_client(engine, old) as client:
        before = {"images": 4, "measured": 4, "failed": 0, "waiting": 4}
        assert (await board(client, old, "images", {}))["check"] == before
        for root, folder in (("away", ""), ("", "cvat-share/")):
            monkeypatch.setattr(settings, "SHARE_ROOT", tmp_path / root)
            with pytest.raises(FileNotFoundError):
                ImageQualityService.measure_again(f"{folder}there.png")
        assert (await board(client, old, "images", {}))["check"] == before
        async with engine.begin() as conn:
            outcome = await ImageQualityService.process_pending_for_project(conn, old.project_id)
            assert (outcome["processed"], outcome["failed"], outcome["remaining"]) == (1, 3, 0)
            row = await ImageQualityRepository.get_by_shared_image_id(conn, ids["there.png"])
            assert (row["status"], row["sharpness"], row["brightness"]) == ("completed", 1, 0.42)
            assert row["laplacian_variance"] > 0
            assert (row["pixel_histogram"][0], row["pixel_histogram"][31]) == (5000, 5000)
        found = await board(client, old, "images", {"pixels": True})
        assert found["check"]["waiting"] == 0 and sum(found["bars"]["brightness"]["counts"]) == 4
        assert found["pixels"]["total"] == 1


def test_the_sides_have_round_bars():
    from app.services.board_scales import side_scale

    for largest, step, bars in ((1920, 100, 20), (4000, 200, 21), (6000, 250, 25), (10, 1, 11)):
        scale = side_scale(largest)
        assert (scale.edges[:2], len(scale.highs)) == ((0, step), bars)
        assert scale.edges[-2] <= largest < scale.edges[-1]


async def test_the_bars_of_a_file_have_every_image_with_that_value(engine):
    """From the smallest to the largest: nothing falls off at either end, also far away from the others."""
    world = await make_world(engine)
    sides = [(1, 9000), (150, 100), *[(640, 480)] * 5, (2800, 2100), (4000, 3000), (9000, 1)]
    files = [
        *({"width": w, "height": h, "file_size_bytes": w * 1000} for w, h in sides),
        {"width": 700, "height": None, "file_size_bytes": None},
        {"width": None, "height": 700, "file_size_bytes": 1},
        {"width": None, "height": None, "file_size_bytes": 10**10},
    ]
    async with engine.begin() as conn:
        for n, file in enumerate(files):
            shared = await conn.scalar(
                insert(shared_images)
                .values(file_path=f"ends/{world.project_id}/{n}.jpg", filename=f"{n}.jpg", **file)
                .returning(shared_images.c.id)
            )
            await conn.execute(
                insert(project_images).values(project_id=world.project_id, shared_image_id=shared)
            )
    columns = {"width": "width", "height": "height", "file_size": "file_size_bytes"}
    async with asgi_client(engine, world) as client:
        for filters in ({}, {"search": ".jpg"}, {"width_min": 640}, {"height_max": 2100}):
            found = await board(client, world, "images", filters)
            # A chart leaves its own filter out
            for name in (*columns, "aspect_ratio"):
                seen = [
                    file
                    for file in files
                    if (
                        name == "width"
                        or (file["width"] or 0) >= filters.get("width_min", -1)
                        and ("width_min" not in filters or file["width"])
                    )
                    and (
                        name == "height"
                        or "height_max" not in filters
                        or (file["height"] and file["height"] <= filters["height_max"])
                    )
                ]
                if name == "aspect_ratio":
                    expected = [1 for file in seen if file["width"] and file["height"]]
                else:
                    expected = [1 for file in seen if file[columns[name]] is not None]
                bars = found["bars"][name]
                assert sum(bars["counts"]) == len(expected), (name, filters)
        bars = (await board(client, world, "images", {}))["bars"]
    for name in ("width", "height"):
        # The largest image is inside the last bar and not beyond it
        assert bars[name]["counts"][0] >= 1 and bars[name]["counts"][-1] == 1
        assert bars[name]["edges"][-2] <= 9000 <= bars[name]["highs"][-1]
    assert bars["file_size"]["counts"][-1] == 1


async def test_a_board_takes_as_many_statements_however_many_images_there_are(engine, world):
    empty = await make_world(engine)
    counts = []
    for one in (empty, world):
        async with asgi_client(engine, one) as client:
            for kind in ("images", "annotations", "objects"):
                with recorded_statements() as statements:
                    await board(client, one, kind, {})
                counts.append(len(statements))
    # The names of the tags are only asked for where there are any
    assert counts[:3] == [counts[3] - 1, *counts[4:]]


async def test_who_may_not_see_the_project_sees_no_board(engine, world):
    stranger = await make_world(engine)
    async with asgi_client(engine, stranger) as client:
        for kind in ("images", "annotations", "objects"):
            response = await client.get(f"{world.url}/analytics/boards/{kind}")
            assert response.status_code in (403, 404)


def test_every_scale_is_exact():
    """No number falls between two bars, and each bar ends right below the next."""
    from app.services import board_scales as boards

    for scale in (
        *boards.IMAGE_SCALES.values(),
        boards.BOX_RATIO,
        boards.POLYGON_POINTS,
        boards.POLYGON_FILL,
        boards.OBJECT_COUNT,
        boards.EXTENT,
        boards.file_size_scale(0),
        boards.file_size_scale(3_456_789),
        *(boards.side_scale(side) for side in (0, 1, 100, 999, 1920, 4000, 30_000)),
        boards.object_size_scale(0),
        boards.object_size_scale(640 * 480),
        boards.object_size_scale(8000 * 6000),
    ):
        assert (
            list(scale.edges) == sorted(set(scale.edges))
            and len(scale.highs) == len(scale.edges) - 1
        )
        assert all(high < edge for high, edge in zip(scale.highs, scale.edges[1:]))
        assert all(high >= edge for high, edge in zip(scale.highs, scale.edges))
    assert {0.15, 0.85} <= set(boards.IMAGE_SCALES["brightness"].edges)
    assert 75 in boards.IMAGE_SCALES["laplacian"].edges
    assert {32, 96} & set(boards.object_size_scale(640 * 480).edges) == {32}


async def test_the_strongest_color_follows_every_filter(engine, world):
    async with asgi_client(engine, world) as client:
        found = await board(client, world, "images", {})
        colors = found["colors"]["points"]
        assert len(colors) == found["colors"]["total"]
        strongest = Counter(color.index(max(color)) for color in colors)
        assert found["strongest"] == [strongest[channel] for channel in range(3)]
        # Blue is not the strongest where there is more red than blue, though the dots still show those images
        warm = await board(client, world, "images", {"warmth_min": 0.01})
        assert warm["strongest"][2] == 0 and sum(warm["strongest"]) > 0
        assert warm["colors"]["points"] == colors
