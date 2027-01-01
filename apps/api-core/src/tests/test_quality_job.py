"""The quality check shows how far it is, keeps what it measured when it is stopped, and does not wait for a worker that is gone."""

import asyncio
from datetime import timedelta
from threading import Barrier
from time import sleep

import cv2
import numpy as np
import pytest
from PIL import Image
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.models.data_management import project_images
from app.models.image_quality import image_quality_metrics, quality_jobs
from app.repositories.image_quality import ImageQualityRepository
from app.services import image_quality_service, quality_job
from app.services.image_quality_service import ImageQualityService
from app.tasks import quality as task
from app.tasks.main import celery_app
from tests.api_support import add_pool_images, asgi_client, make_world


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


@pytest.fixture
def worker(db_engine, monkeypatch, tmp_path):
    """The task, saving after every image, with nothing behind the queue. `kept` are the calls that revoke a task."""
    url = db_engine.url.set(drivername="postgresql+asyncpg")
    monkeypatch.setattr(settings, "SHARE_ROOT", tmp_path)
    monkeypatch.setattr(task, "get_async_engine", lambda: create_async_engine(url))
    monkeypatch.setattr(task, "SAVE_EVERY_SECONDS", 0)
    monkeypatch.setattr(task.process_quality_metrics_task, "apply_async", lambda *_, **__: None)
    revoked = []
    monkeypatch.setattr(
        celery_app.control, "revoke", lambda id_, **options: revoked.append(options)
    )
    return revoked


@pytest.fixture
def before_image(monkeypatch):
    """Something to do before the n-th image is measured, while the task is in the middle of its work."""
    steps = {}
    measure = ImageQualityService.process_single_image
    count = 0

    async def measure_after_step(path, until):
        nonlocal count
        count += 1
        if step := steps.get(count) or steps.get("every"):
            await step()
        return await measure(path, until)

    monkeypatch.setattr(ImageQualityService, "process_single_image", measure_after_step)
    return steps


@pytest.fixture
def memory(monkeypatch):
    """What the check after an upload writes to Redis."""

    class Redis:
        def __init__(self):
            self.values = {}
            self.lifetimes = []

        def hset(self, key, mapping):
            self.values.setdefault(key, {}).update({k: str(v) for k, v in mapping.items()})

        def expire(self, key, seconds):
            self.lifetimes.append(seconds)

        def get(self, key):
            return self.values.get(key)

        def hgetall(self, key):
            return dict(self.values.get(key, {}))

        def delete(self, key):
            self.values.pop(key, None)

        def close(self):
            pass

    class AsyncRedis:
        async def hgetall(self, key):
            return dict(fake.values.get(key, {}))

        async def get(self, key):
            return fake.values.get(key)

        async def set(self, key, value, ex):
            fake.values[key] = value

    fake = Redis()
    monkeypatch.setattr(task.redis, "from_url", lambda *_, **__: fake)
    monkeypatch.setattr(quality_job, "_get_redis", AsyncRedis)
    return fake


async def project_with(engine, folder, count):
    world = await make_world(engine)
    names = [f"{world.project_id}-{n}.png" for n in range(count)]
    noise = np.random.default_rng(count).integers(0, 256, (count, 32, 32, 3), dtype=np.uint8)
    for name, pixels in zip(names, noise):
        Image.fromarray(pixels).save(folder / name)
    await add_pool_images(engine, world, names)
    return world


async def call(engine, world, method, path):
    async with asgi_client(engine, world) as client:
        response = await client.request(method, f"{world.url}/analytics/{path}")
    assert response.status_code == 200, response.text
    return response.json()["data"]


def run(job_id, world):
    return task._process_quality_async("task", job_id, world.project_id, 50)


async def statuses(engine, world):
    async with engine.connect() as conn:
        rows = await conn.execute(
            select(image_quality_metrics.c.status, func.count())
            .join(
                project_images,
                project_images.c.shared_image_id == image_quality_metrics.c.shared_image_id,
            )
            .where(project_images.c.project_id == world.project_id)
            .group_by(image_quality_metrics.c.status)
        )
    return {status: count for status, count in rows}


async def test_others_see_every_step_of_a_running_check(engine, worker, before_image, tmp_path):
    world = await project_with(engine, tmp_path, 3)
    seen = []

    async def look():
        now = await call(engine, world, "GET", "quality-progress")
        seen.append((now["status"], now["processed"], now["total"], now["is_stalled"]))

    before_image["every"] = look
    job = await call(engine, world, "POST", "start-quality-job")
    assert (await run(job["job_id"], world))["status"] == "completed"
    assert seen == [("processing", n, 3, False) for n in range(3)]
    done = await call(engine, world, "GET", "quality-progress")
    assert (done["status"], done["processed"], done["progress_pct"]) == ("completed", 3, 100)


async def test_a_slow_image_ends_the_batch_and_the_rest_stays_for_the_next(
    engine, worker, tmp_path
):
    world = await project_with(engine, tmp_path, 3)
    async with engine.begin() as conn:
        found = []
        for seconds in (0, None):
            outcome = await ImageQualityService.process_pending_for_project(
                conn, world.project_id, seconds=seconds
            )
            found.append((outcome["processed"], outcome["remaining"]))
    assert found == [(1, 2), (2, 0)]


async def test_stop_keeps_what_was_measured(engine, worker, before_image, tmp_path):
    world = await project_with(engine, tmp_path, 5)

    async def stop():
        assert (await call(engine, world, "POST", "cancel-quality-job"))["cancelled"]

    before_image[3] = stop
    job = await call(engine, world, "POST", "start-quality-job")
    outcome = await run(job["job_id"], world)
    # The third was being measured when somebody pressed Stop
    assert (outcome["status"], outcome["processed"]) == ("cancelled", 3)
    assert await statuses(engine, world) == {"completed": 3, "pending": 2}
    assert (await call(engine, world, "GET", "quality-progress"))["status"] == "cancelled"
    # A killed worker would lose the image it is at
    assert worker == [{}]

    rest = await call(engine, world, "POST", "start-quality-job")
    assert rest["total_images"] == 2
    assert (await run(rest["job_id"], world))["processed"] == 2
    assert await statuses(engine, world) == {"completed": 5}


async def test_a_job_stopped_in_the_queue_never_begins(engine, worker, tmp_path):
    world = await project_with(engine, tmp_path, 1)
    job = await call(engine, world, "POST", "start-quality-job")
    await call(engine, world, "POST", "cancel-quality-job")
    assert (await run(job["job_id"], world))["status"] == "cancelled"
    assert await statuses(engine, world) == {}
    # Nor does an error bring it back
    await task._update_job_failed(job["job_id"], "broken")
    assert (await call(engine, world, "GET", "quality-progress"))["status"] == "cancelled"


@pytest.mark.parametrize("status", ["pending", "processing"])
async def test_a_job_whose_worker_is_gone_is_reported_and_replaced(
    engine, worker, tmp_path, status
):
    world = await project_with(engine, tmp_path, 1)
    lost = await call(engine, world, "POST", "start-quality-job")
    again = await call(engine, world, "POST", "start-quality-job")
    assert again["job_id"] == lost["job_id"]
    async with engine.begin() as conn:
        await conn.execute(
            update(quality_jobs)
            .where(quality_jobs.c.id == lost["job_id"])
            .values(
                status=status,
                updated_at=func.now() - quality_job.STALLED_AFTER - timedelta(seconds=1),
            )
        )
    now = await call(engine, world, "GET", "quality-progress")
    assert (now["status"], now["is_stalled"]) == (status, True)

    new = await call(engine, world, "POST", "start-quality-job")
    assert new["job_id"] != lost["job_id"]
    # Should the old worker be alive after all, it has nothing to do any more
    assert (await run(lost["job_id"], world))["status"] == "cancelled"
    assert (await run(new["job_id"], world))["status"] == "completed"


async def test_images_that_fail_count_as_checked(engine, worker, tmp_path):
    world = await project_with(engine, tmp_path, 2)
    for path in tmp_path.iterdir():
        path.write_bytes(b"no picture")
    job = await call(engine, world, "POST", "start-quality-job")
    await run(job["job_id"], world)
    async with engine.begin() as conn:
        await conn.execute(update(quality_jobs).values(status="processing"))
    now = await call(engine, world, "GET", "quality-progress")
    assert (now["failed"], now["progress_pct"]) == (2, 100)


async def test_the_check_after_an_upload_reports_without_a_job(
    engine, worker, before_image, memory, tmp_path
):
    world = await project_with(engine, tmp_path, 2)
    seen = []

    async def look():
        now = await call(engine, world, "GET", "quality-progress")
        seen.append((now["job_id"], now["status"], now["processed"], now["total"]))

    before_image["every"] = look
    assert (await run(None, world))["processed"] == 2
    assert seen == [(None, "processing", n, 2) for n in range(2)]
    # It is forgotten soon after a worker that died, and at once after one that finished
    assert set(memory.lifetimes) == {task.REDIS_PROGRESS_TTL} and not memory.values
    assert (await call(engine, world, "GET", "quality-progress"))["status"] == "idle"


async def test_stop_works_for_the_check_after_an_upload(
    engine, worker, before_image, memory, tmp_path
):
    world = await project_with(engine, tmp_path, 4)

    async def stop():
        assert (await call(engine, world, "POST", "cancel-quality-job"))["cancelled"]
        # Said at once, although the worker is still at its image
        assert (await call(engine, world, "GET", "quality-progress"))["status"] == "idle"

    before_image[2] = stop
    outcome = await run(None, world)
    assert (outcome["status"], outcome["processed"]) == ("cancelled", 2)
    assert await statuses(engine, world) == {"completed": 2, "pending": 2}
    # It was about that check only
    assert (await run(None, world))["processed"] == 2


async def test_uploads_in_a_row_share_one_check(engine, worker, before_image, memory, tmp_path):
    """Each upload queues a check of all waiting images. Side by side they would measure the same ones, each with several threads."""
    world = await project_with(engine, tmp_path, 2)

    async def upload_more():
        Image.new("RGB", (32, 32)).save(tmp_path / f"{world.project_id}-late.png")
        await add_pool_images(engine, world, [f"{world.project_id}-late.png"])
        assert (await run(None, world))["status"] == "skipped"
        assert (await call(engine, world, "GET", "quality-progress"))["status"] == "processing"

    before_image[2] = upload_more
    outcome = await run(None, world)
    assert (outcome["status"], outcome["processed"], outcome["total"]) == ("completed", 3, 3)


async def test_an_upload_right_after_stop_is_checked(
    engine, worker, before_image, memory, tmp_path
):
    """The stopped check still holds the project until its image is done, and does not look for new ones."""
    world = await project_with(engine, tmp_path, 3)
    later = []

    async def stop_and_upload():
        await call(engine, world, "POST", "cancel-quality-job")
        later.append(asyncio.create_task(run(None, world)))
        await asyncio.sleep(0.3)

    before_image[2] = stop_and_upload
    assert (await run(None, world))["status"] == "cancelled"
    assert (await later[0])["processed"] == 1
    assert await statuses(engine, world) == {"completed": 3}


async def test_the_check_after_an_upload_hands_over_to_a_job(
    engine, worker, before_image, memory, tmp_path
):
    world = await project_with(engine, tmp_path, 4)
    jobs = []

    async def start_job():
        job = await call(engine, world, "POST", "start-quality-job")
        jobs.append(asyncio.create_task(run(job["job_id"], world)))
        await asyncio.sleep(0.3)

    before_image[2] = start_job
    upload = await run(None, world)
    job = await jobs[0]
    # No image is measured twice
    assert (upload["status"], upload["processed"]) == ("cancelled", 2)
    assert (job["status"], job["processed"], job["total"]) == ("completed", 2, 2)


async def test_a_job_does_not_wait_forever_for_a_check_that_hangs(
    engine, worker, tmp_path, monkeypatch
):
    monkeypatch.setattr(task, "LONGEST_WAIT_SECONDS", 0)
    world = await project_with(engine, tmp_path, 1)
    job = await call(engine, world, "POST", "start-quality-job")
    async with engine.connect() as conn:
        assert await ImageQualityRepository.try_lock(conn, world.project_id)
        assert (await run(job["job_id"], world))["processed"] == 1
        await ImageQualityRepository.unlock(conn, world.project_id)


async def test_an_upload_at_the_last_moment_is_checked_too(
    engine, worker, memory, tmp_path, monkeypatch
):
    world = await project_with(engine, tmp_path, 1)
    unlock = ImageQualityRepository.unlock
    late = [f"{world.project_id}-late.png"]

    async def unlock_after_an_upload(connection, project_id):
        if late:
            name = late.pop()
            Image.new("RGB", (32, 32)).save(tmp_path / name)
            await add_pool_images(engine, world, [name])
            assert (await run(None, world))["status"] == "skipped"
        await unlock(connection, project_id)

    monkeypatch.setattr(ImageQualityRepository, "unlock", unlock_after_an_upload)
    assert (await run(None, world))["processed"] == 2


async def test_several_images_are_measured_at_once(engine, worker, tmp_path, monkeypatch):
    world = await project_with(engine, tmp_path, 6)
    monkeypatch.setattr(image_quality_service, "IMAGES_AT_ONCE", 2)
    measure = ImageQualityService.measure_file
    # Nobody goes on before two are there
    together = Barrier(2, timeout=20)

    def measure_together(*args):
        together.wait()
        return measure(*args)

    monkeypatch.setattr(ImageQualityService, "measure_file", staticmethod(measure_together))
    async with engine.begin() as conn:
        outcome = await ImageQualityService.process_pending_for_project(conn, world.project_id)
    assert (outcome["processed"], outcome["failed"]) == (6, 0)


@pytest.mark.parametrize("pixels", [32 * 32 - 1, 2 * 32 * 32 - 1])
async def test_images_wait_until_there_is_memory_for_them(
    engine, worker, tmp_path, monkeypatch, pixels
):
    world = await project_with(engine, tmp_path, 6)
    monkeypatch.setattr(image_quality_service, "IMAGES_AT_ONCE", 2)
    monkeypatch.setattr(image_quality_service, "PIXELS_AT_ONCE", pixels)
    measure = ImageQualityService.measure_pixels
    at_it, most = [], []

    def measure_and_count(image):
        at_it.append(1)
        most.append(len(at_it))
        sleep(0.02)
        at_it.pop()
        return measure(image)

    monkeypatch.setattr(ImageQualityService, "measure_pixels", staticmethod(measure_and_count))
    async with engine.begin() as conn:
        outcome = await ImageQualityService.process_pending_for_project(conn, world.project_id)
    assert outcome["processed"] == 6 and most == [1] * 6


async def test_a_batch_does_not_wait_for_images_without_room(engine, worker, tmp_path, monkeypatch):
    """Otherwise the progress stands still for as long as eight large images take."""
    world = await project_with(engine, tmp_path, 4)
    monkeypatch.setattr(image_quality_service, "IMAGES_AT_ONCE", 4)
    monkeypatch.setattr(image_quality_service, "PIXELS_AT_ONCE", 32 * 32)
    measure = ImageQualityService.measure_pixels

    def measure_slowly(image):
        sleep(0.3)
        return measure(image)

    monkeypatch.setattr(ImageQualityService, "measure_pixels", staticmethod(measure_slowly))
    async with engine.begin() as conn:
        outcome = await ImageQualityService.process_pending_for_project(
            conn, world.project_id, seconds=0.2
        )
    assert (outcome["processed"], outcome["failed"], outcome["remaining"]) == (1, 0, 3)


async def test_images_are_saved_in_one_order(engine, worker, tmp_path, monkeypatch):
    """Two checks that save the same images in different orders end in a deadlock."""
    world = await project_with(engine, tmp_path, 8)
    measure, save = ImageQualityService.measure_file, ImageQualityRepository.update_metrics
    saved = []

    def finish_in_any_order(path, until):
        # The first ones take longest
        sleep(0.02 * (8 - int(path.stem.split("-")[1])))
        return measure(path, until)

    async def save_and_note(connection, image_id, values):
        saved.append(image_id)
        return await save(connection, image_id, values)

    monkeypatch.setattr(ImageQualityService, "measure_file", staticmethod(finish_in_any_order))
    monkeypatch.setattr(ImageQualityRepository, "update_metrics", save_and_note)
    async with engine.begin() as conn:
        await ImageQualityService.process_pending_for_project(conn, world.project_id)
    assert len(saved) == 8 and saved == sorted(saved)


@pytest.mark.parametrize("kind", ["noise", "smooth", "flat", "one row", "white"])
def test_the_measures_are_what_they_say(kind):
    """Against the definitions, written down in the plain way. Numbers saved by an earlier version have to stay comparable."""
    noise = np.random.default_rng(7).integers(0, 256, (90, 121, 3), dtype=np.uint8)
    pixels = {
        "noise": noise,
        "smooth": np.asarray(Image.fromarray(noise).resize((301, 200), Image.Resampling.BICUBIC)),
        "flat": np.full((50, 70, 3), (200, 13, 77), dtype=np.uint8),
        "one row": noise[:1],
        "white": np.full((40, 40, 3), 255, dtype=np.uint8),
    }[kind]
    found = ImageQualityService.measure_pixels(pixels)
    gray = cv2.cvtColor(pixels, cv2.COLOR_RGB2GRAY)
    histogram = []
    for channel in range(3):
        steps = np.bincount((pixels[:, :, channel] >> 3).ravel(), minlength=32)
        histogram += np.round(steps / steps.sum() * 10_000).astype(int).tolist()
    assert found.pop("pixel_histogram") == histogram
    assert found == pytest.approx(
        {
            "laplacian_variance": cv2.Laplacian(gray, cv2.CV_64F).var(),
            "brightness": pixels.mean() / 255,
            "contrast": pixels.std() / 127.5,
            "red_avg": pixels[:, :, 0].mean() / 255,
            "green_avg": pixels[:, :, 1].mean() / 255,
            "blue_avg": pixels[:, :, 2].mean() / 255,
        },
        rel=1e-9,
        abs=1e-7,
    )


async def test_uniqueness_does_not_depend_on_the_batches(engine, worker, tmp_path):
    """Measured one by one or all together, the same images get the same scores."""
    found = []
    for seconds in (0, None):
        world = await project_with(engine, tmp_path, 12)
        remaining = 12
        async with engine.begin() as conn:
            while remaining:
                outcome = await ImageQualityService.process_pending_for_project(
                    conn, world.project_id, seconds=seconds
                )
                remaining = outcome["remaining"]
            rows = await conn.execute(
                select(
                    image_quality_metrics.c.perceptual_hash,
                    image_quality_metrics.c.uniqueness,
                    image_quality_metrics.c.overall_quality,
                    image_quality_metrics.c.issues,
                )
                .join(
                    project_images,
                    project_images.c.shared_image_id == image_quality_metrics.c.shared_image_id,
                )
                .where(project_images.c.project_id == world.project_id)
                .order_by(image_quality_metrics.c.perceptual_hash)
            )
        found.append([tuple(row) for row in rows])
    assert len(found[0]) == 12 and found[0] == found[1]
