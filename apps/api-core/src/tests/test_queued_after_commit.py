"""Background jobs may only be queued once the rows they read are committed."""

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import create_async_engine

from app.models.data_management import project_images, shared_images
from app.models.export import exports
from app.models.image_quality import quality_jobs
from app.tasks.export import generate_export_task
from app.tasks.quality import process_quality_metrics_task
from tests.api_support import add_pool_images, asgi_client, make_world


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


@pytest.fixture
def queued(db_engine, monkeypatch):
    """What a worker starting at the moment of queueing finds in the database, per call."""
    seen = []

    def watch(task, statement):
        def apply_async(*_args, kwargs=None, task_id=None, **_options):
            with db_engine.connect() as conn:
                seen.append({"found": conn.scalar(statement), "task_id": task_id, **(kwargs or {})})

        monkeypatch.setattr(task, "apply_async", apply_async)

    watch(generate_export_task, select(func.count()).select_from(exports))
    watch(process_quality_metrics_task, select(func.count()).select_from(quality_jobs))
    return seen


@pytest.fixture
def broken_queue(monkeypatch):
    def refuse(*_args, **_kwargs):
        raise ConnectionError("no broker")

    for task in (generate_export_task, process_quality_metrics_task):
        monkeypatch.setattr(task, "apply_async", refuse)


EXPORT = {"export_mode": "detection", "output_format": "coco_json", "filter_snapshot": {}}


async def test_export_row_exists_when_its_job_is_queued(engine, queued):
    world = await make_world(engine)
    async with asgi_client(engine, world) as client:
        response = await client.post(f"{world.url}/exports", json=EXPORT)
    assert response.status_code == 200, response.text
    assert [(q["export_id"], q["found"]) for q in queued] == [(response.json()["data"]["id"], 1)]


async def test_export_that_cannot_be_queued_is_marked_failed(engine, broken_queue):
    world = await make_world(engine)
    async with asgi_client(engine, world) as client:
        response = await client.post(f"{world.url}/exports", json=EXPORT)
        listed = await client.get(f"{world.url}/exports")
    assert response.json()["data"]["status"] == "failed"
    assert "job queue is unavailable" in listed.json()["data"]["exports"][0]["error_message"]


async def test_quality_job_exists_with_its_task_id_when_queued(engine, queued):
    world = await make_world(engine)
    await add_pool_images(engine, world, ["quality/a.jpg"])
    async with asgi_client(engine, world) as client:
        response = await client.post(f"{world.url}/analytics/start-quality-job")
    assert response.status_code == 200, response.text
    assert queued[0]["found"] == 1
    async with engine.connect() as conn:
        saved = await conn.scalar(select(quality_jobs.c.celery_task_id))
    assert saved == queued[0]["task_id"] is not None


async def test_quality_job_that_cannot_be_queued_does_not_block_the_next(engine, broken_queue):
    world = await make_world(engine)
    await add_pool_images(engine, world, ["quality/b.jpg"])
    async with asgi_client(engine, world) as client:
        first = await client.post(f"{world.url}/analytics/start-quality-job")
        second = await client.post(f"{world.url}/analytics/start-quality-job")
    assert [first.status_code, second.status_code] == [503, 503]


async def test_images_stay_added_when_the_queue_is_down(engine, broken_queue):
    source = await make_world(engine)
    ids = await add_pool_images(engine, source, ["added/a.jpg"])
    world = await make_world(engine)
    async with asgi_client(engine, world) as client:
        response = await client.post(
            f"{world.url}/images", json={"shared_image_ids": [str(i) for i in ids]}
        )
    assert response.json()["data"]["images_added"] == 1
    async with engine.connect() as conn:
        saved = await conn.scalar(
            select(func.count())
            .select_from(project_images)
            .where(project_images.c.project_id == world.project_id)
        )
    assert saved == 1


async def test_failed_commit_queues_nothing_and_is_not_reported_as_added(
    engine, queued, monkeypatch
):
    from sqlalchemy.ext.asyncio import AsyncConnection

    source = await make_world(engine)
    ids = await add_pool_images(engine, source, ["added/b.jpg"])
    world = await make_world(engine)

    async def refuse(self):
        raise RuntimeError("disk full")

    monkeypatch.setattr(AsyncConnection, "commit", refuse)
    async with asgi_client(engine, world) as client:
        response = await client.post(
            f"{world.url}/images", json={"shared_image_ids": [str(i) for i in ids]}
        )
    assert response.status_code == 500
    assert queued == []


async def test_one_unregistrable_file_does_not_drop_the_others(engine, monkeypatch, tmp_path):
    from PIL import Image

    from app.repositories.shared_image import SharedImageRepository
    from app.routers import shared_images as router

    for name in ("good.jpg", "bad.jpg"):
        Image.new("RGB", (8, 8)).save(tmp_path / name)
    monkeypatch.setattr(router.filesystem_service, "base_path", tmp_path)
    monkeypatch.setattr(router.thumbnail_service, "base_path", tmp_path)
    create = SharedImageRepository.create

    async def create_or_collide(connection, data):
        # What a second user registering the same file at the same time causes
        if data["file_path"] == "bad.jpg":
            data = {**data, "file_path": "good.jpg"}
        return await create(connection, data)

    monkeypatch.setattr(SharedImageRepository, "create", create_or_collide)
    world = await make_world(engine)
    async with asgi_client(engine, world) as client:
        response = await client.post(
            "/api/v1/shared-images/register", json={"file_paths": ["good.jpg", "bad.jpg"]}
        )
    assert response.json()["data"]["total_registered"] == 1, response.text
    async with engine.connect() as conn:
        assert await conn.scalar(
            select(shared_images.c.id).where(shared_images.c.file_path == "good.jpg")
        )
