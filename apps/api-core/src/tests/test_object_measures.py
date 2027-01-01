"""The pixels inside each box and polygon are measured once, and again when the object gets another place."""

import asyncio
import math

import numpy as np
import pytest
from PIL import Image
from sqlalchemy import delete, func, insert, select, update
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.models.annotation import detections, segmentations
from app.models.object_measures import detection_measures, segmentation_measures
from app.repositories.object_measures import ObjectMeasuresRepository
from app.services import object_measures
from app.services.image_quality_service import ImageQualityService
from app.tasks import object_measures as task
from tests.api_support import asgi_client, make_world
from tests.test_object_crops import add_job

RED, BLUE = (200, 0, 0), (0, 0, 100)


def row(box=(0.0, 0.0, 1.0, 1.0), polygon=None, rotation=0):
    return {
        **dict(zip(("x_min", "y_min", "x_max", "y_max"), box)),
        "polygon": polygon,
        "rotation": rotation,
    }


def painted(size=(200, 100), spot=(50, 20, 90, 60)):
    """Blue, with a red area."""
    photo = np.full((size[1], size[0], 3), BLUE, dtype=np.uint8)
    photo[spot[1] : spot[3], spot[0] : spot[2]] = RED
    return photo


def rgb(found):
    return [round(255 * found[channel]) for channel in ("red", "green", "blue")]


# ------------------------------------------------------------------- one object


def test_only_the_pixels_of_a_box_count():
    found = object_measures.measure_object(painted(), row((0.25, 0.2, 0.45, 0.6)))
    assert rgb(found) == list(RED)
    assert found["brightness"] == pytest.approx(200 / 3 / 255)
    # Red in 10,000 of 10,000 pixels is in the step from 200 to 207
    assert found["pixel_histogram"][25] == 10_000
    half = object_measures.measure_object(painted(), row((0.05, 0.2, 0.45, 0.6)))
    assert rgb(half) == [100, 0, 50]


def test_only_the_pixels_inside_an_outline_count():
    photo = painted((200, 100), (0, 0, 100, 100))
    # A triangle on the red half whose box reaches into the blue one
    left = [[0.0, 0.0], [0.5, 0.0], [0.0, 1.0]]
    assert rgb(object_measures.measure_object(photo, row(polygon=left))) == list(RED)
    wrapped = object_measures.measure_object(photo, row(polygon=[left]))
    assert rgb(wrapped) == list(RED)


def test_a_turned_box_is_measured_where_it_is_shown():
    photo = painted((200, 200), (95, 20, 105, 180))
    # Lying, and turned by a quarter it stands on the red line
    lying = (0.1, 0.48, 0.9, 0.52)
    assert rgb(object_measures.measure_object(photo, row(lying)))[2] > 80
    assert rgb(object_measures.measure_object(photo, row(lying, rotation=90))) == pytest.approx(
        RED, abs=2
    )


@pytest.mark.parametrize(
    "box", [(0, 0, 0, 0), (1, 1, 1, 1), (0.5, 0.5, 0.5, 0.9), (0.999, 0, 1, 0.001), (0, 0, 1, 1)]
)
@pytest.mark.parametrize("is_outline", [False, True])
def test_every_object_has_at_least_one_pixel(box, is_outline):
    left, top, right, bottom = box
    polygon = [[left, top], [right, top], [right, bottom], [left, bottom]] if is_outline else None
    found = object_measures.measure_object(painted(), row(box, polygon))
    assert all(
        math.isfinite(found[name]) for name in object_measures.NOTHING if "pixel" not in name
    )
    assert sum(found["pixel_histogram"][:32]) == pytest.approx(10_000, abs=20)


def test_a_whole_photo_measures_as_the_image_does():
    photo = np.random.default_rng(1).integers(0, 256, (80, 120, 3), dtype=np.uint8)
    found = object_measures.measure_object(photo, row())
    image = ImageQualityService.measure_pixels(photo)
    for name, of_image in (
        ("red", "red_avg"),
        ("brightness", "brightness"),
        ("contrast", "contrast"),
        ("laplacian", "laplacian_variance"),
        ("pixel_histogram", "pixel_histogram"),
    ):
        assert found[name] == image[of_image]


def test_what_is_next_to_an_object_does_not_make_it_sharp():
    """A plain object is plain, whatever lies around it, but for the line where both meet."""
    noise = np.random.default_rng(1).integers(0, 256, (200, 200, 3), dtype=np.uint8)
    noise[50:150, 50:150] = 120
    inside = object_measures.measure_object(noise, row((0.26, 0.26, 0.74, 0.74)))
    assert inside["laplacian"] == inside["contrast"] == 0


# ------------------------------------------------------------------- a project


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


@pytest.fixture
def share(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "SHARE_ROOT", tmp_path)
    return tmp_path


@pytest.fixture
def redis(monkeypatch):
    """Redis as far as it is needed. `queued` are the tasks."""

    class Redis:
        def __init__(self):
            self.values, self.queued, self.before_write = {}, [], None

        async def hset(self, key, mapping):
            self.values[key] = {name: str(value) for name, value in mapping.items()}

        async def expire(self, key, seconds):
            pass

        async def hgetall(self, key):
            return dict(self.values.get(key, {}))

        async def delete(self, key):
            self.values.pop(key, None)

        async def eval(self, script, _, key, task_id, status, done, total, seconds):
            if self.before_write:
                await self.before_write(done)
            if self.values.get(key, {}).get("task_id") != task_id:
                return 0
            self.values[key] |= {"status": status, "done": str(done), "total": str(total)}
            return 1

    fake = Redis()
    monkeypatch.setattr(object_measures, "get_redis", lambda: fake)
    monkeypatch.setattr(
        task.measure_objects,
        "apply_async",
        lambda kwargs, task_id: fake.queued.append((kwargs["project_id"], task_id)),
    )
    return fake


async def ask(engine, world, method, path="object-measures", **params):
    async with asgi_client(engine, world) as client:
        response = await client.request(method, f"{world.url}/analytics/{path}", params=params)
    assert response.status_code == 200, response.text
    return response.json()["data"]


async def work(engine, redis):
    """What the worker does with the task that was queued last."""
    async with engine.connect() as connection:
        return await object_measures.measure_project(connection, redis, *redis.queued[-1])


async def numbers(engine, table, object_id):
    async with engine.connect() as conn:
        found = (await conn.execute(select(table).where(table.c.object_id == object_id))).first()
        return found and dict(found._mapping)


async def project(engine, share, names):
    for name in names:
        Image.fromarray(painted((1000, 500), (600, 100, 700, 300))).save(share / name, quality=95)
    world = await make_world(engine)
    _, objects = await add_job(engine, world, names)
    return world, objects


async def test_a_project_is_measured_in_the_background(engine, share, redis):
    names = [f"measured-{n}.jpg" for n in range(3)]
    world, objects = await project(engine, share, names)
    before = {"objects": 6, "measured": 0, "failed": 0, "waiting": 6}
    assert (await ask(engine, world, "GET", "boards/objects"))["check"] == before
    assert await ask(engine, world, "POST") == {"status": "waiting", "done": 0, "total": 6}
    # A second click starts no second task
    assert (await ask(engine, world, "POST"))["status"] == "waiting" and len(redis.queued) == 1

    assert await work(engine, redis) == 6
    assert (await ask(engine, world, "GET"))["status"] == "idle"
    board = await ask(engine, world, "GET", "boards/objects", pixels=True)
    assert board["check"] == {"objects": 6, "measured": 6, "failed": 0, "waiting": 0}
    assert board["strongest"] == [3, 0, 3] and board["pixels"]["total"] == 6
    box = await numbers(engine, detection_measures, objects[0]["box"])
    assert rgb(box) == pytest.approx(RED, abs=4)
    polygon = await numbers(engine, segmentation_measures, objects[0]["polygon"])
    assert rgb(polygon) == pytest.approx(BLUE, abs=4)
    # Nothing is left to do
    assert (await ask(engine, world, "POST"))["total"] == 0 and len(redis.queued) == 1

    red = await ask(engine, world, "GET", "boards/objects", object_red_min=0.5)
    assert (red["check"]["objects"], red["total"]) == (3, 3)


async def test_an_object_that_moves_is_measured_again(engine, share, redis):
    world, objects = await project(engine, share, ["moved.jpg"])
    await ask(engine, world, "POST")
    await work(engine, redis)
    box, polygon = objects[0]["box"], objects[0]["polygon"]
    async with engine.begin() as conn:
        # Neither of these changes the pixels
        await conn.execute(
            update(detections).where(detections.c.id == box).values(confidence=0.5, x_min=0.6)
        )
        await conn.execute(
            update(segmentations).where(segmentations.c.id == polygon).values(confidence=0.5)
        )
    assert await numbers(engine, detection_measures, box)
    assert await numbers(engine, segmentation_measures, polygon)
    async with engine.begin() as conn:
        await conn.execute(update(detections).where(detections.c.id == box).values(x_min=0.1))
        outline = [[0.6, 0.2], [0.7, 0.2], [0.7, 0.6]]
        await conn.execute(
            update(segmentations).where(segmentations.c.id == polygon).values(polygon=outline)
        )
    assert await numbers(engine, detection_measures, box) is None
    assert await numbers(engine, segmentation_measures, polygon) is None
    await ask(engine, world, "POST")
    assert await work(engine, redis) == 2
    assert rgb(await numbers(engine, segmentation_measures, polygon)) == pytest.approx(RED, abs=6)
    async with engine.begin() as conn:
        await conn.execute(delete(detections).where(detections.c.id == box))
    assert await numbers(engine, detection_measures, box) is None


async def test_numbers_of_the_old_place_are_not_saved(engine, share):
    """Somebody moves one box while its photo is read, and is about to move another."""
    world, objects = await project(engine, share, ["busy-1.jpg", "busy-2.jpg", "busy-3.jpg"])
    boxes = [found["box"] for found in objects]
    async with engine.connect() as worker, engine.connect() as person:
        rows = await ObjectMeasuresRepository.waiting_on(
            worker, world.project_id, [found["shared"] for found in objects]
        )
        await worker.commit()
        move = update(detections).values(y_min=0.3)
        await person.execute(move.where(detections.c.id == boxes[0]))
        await person.commit()
        await person.execute(move.where(detections.c.id == boxes[1]))
        found = [(row, object_measures.NOTHING) for row in rows if row["kind"] == "box"]
        # Without waiting for the person
        save = ObjectMeasuresRepository.save(worker, "box", found)
        assert await asyncio.wait_for(save, timeout=5) == 1
        await worker.commit()
        await person.commit()
    assert [bool(await numbers(engine, detection_measures, box)) for box in boxes] == [
        False,
        False,
        True,
    ]


async def test_stopping_keeps_what_was_measured(engine, share, redis, monkeypatch):
    monkeypatch.setattr(object_measures, "PHOTOS_A_ROUND", 1)
    world, _ = await project(engine, share, [f"stopped-{n}.jpg" for n in range(3)])
    await ask(engine, world, "POST")

    async def stop(done):
        if done:
            await ask(engine, world, "DELETE")

    redis.before_write = stop
    assert await work(engine, redis) == 2
    assert await ask(engine, world, "GET") == {"status": "idle", "done": 0, "total": 0}
    redis.before_write = None
    # A task of before finds a record that is not its own, and ends without touching it
    old = redis.queued[-1]
    assert (await ask(engine, world, "POST"))["total"] == 4
    redis.queued.append(old)
    assert await work(engine, redis) == 0
    assert (await ask(engine, world, "GET"))["status"] == "waiting"


async def test_photos_that_cannot_be_read(engine, share, redis):
    world, objects = await project(engine, share, ["gone.jpg", "broken.jpg", "there.jpg"])
    (share / "gone.jpg").unlink()
    (share / "broken.jpg").write_bytes(b"no picture")
    await ask(engine, world, "POST")
    assert await work(engine, redis) == 6
    check = (await ask(engine, world, "GET", "boards/objects"))["check"]
    assert check == {"objects": 6, "measured": 2, "failed": 4, "waiting": 0}


async def test_a_folder_that_is_not_mounted_marks_nothing(engine, share, redis):
    world, _ = await project(engine, share, ["away.jpg"])
    (share / "away.jpg").unlink()
    await ask(engine, world, "POST")
    with pytest.raises(FileNotFoundError):
        await work(engine, redis)
    assert (await ask(engine, world, "GET"))["status"] == "failed"
    assert (await ask(engine, world, "GET", "boards/objects"))["check"]["waiting"] == 2
    # It can be started again
    assert (await ask(engine, world, "POST"))["status"] == "waiting"


async def test_without_a_queue_it_says_so(engine, share, redis, monkeypatch):
    world, _ = await project(engine, share, ["unqueued.jpg"])

    def unreachable(**_):
        raise ConnectionError

    monkeypatch.setattr(task.measure_objects, "apply_async", unreachable)
    async with asgi_client(engine, world) as client:
        response = await client.post(f"{world.url}/analytics/object-measures")
    assert response.status_code == 503
    assert (await ask(engine, world, "GET"))["status"] == "idle"


async def test_a_mask_without_a_place_is_not_waited_for(engine, share, redis):
    world, objects = await project(engine, share, ["mask.jpg"])
    async with engine.begin() as conn:
        image = await conn.scalar(
            select(detections.c.image_id).where(detections.c.id == objects[0]["box"])
        )
        await conn.execute(
            insert(segmentations).values(
                image_id=image, label_id=world.label_id, format="rle", rle={"counts": "x"}
            )
        )
    assert (await ask(engine, world, "POST"))["total"] == 2
    await work(engine, redis)
    assert (await ask(engine, world, "GET", "boards/objects"))["check"]["objects"] == 2


async def test_objects_of_another_project_stay_out(engine, share, redis):
    """Both have the same photo."""
    world, _ = await project(engine, share, ["shared.jpg"])
    other = await make_world(engine)
    _, theirs = await add_job(engine, other, ["shared.jpg"])
    await ask(engine, world, "POST")
    assert await work(engine, redis) == 2
    assert await numbers(engine, detection_measures, theirs[0]["box"]) is None
    async with asgi_client(engine, other) as client:
        for method in ("GET", "POST", "DELETE"):
            response = await client.request(method, f"{world.url}/analytics/object-measures")
            assert response.status_code in (403, 404)
        response = await client.get(f"{world.url}/analytics/boards/objects")
        assert response.status_code in (403, 404)
    async with engine.connect() as conn:
        waiting = await ObjectMeasuresRepository.waiting(conn, other.project_id)
        assert [count for _, count in waiting] == [2]
        assert await conn.scalar(select(func.count()).select_from(detection_measures)) > 0
