"""The object count range of the explorer has to select the same images everywhere it is sent."""

import pytest
from sqlalchemy import insert
from sqlalchemy.ext.asyncio import create_async_engine

from app.models.annotation import detections, segmentations
from app.models.data_management import tag_categories, tags
from app.models.image import images
from app.models.job import jobs
from app.models.task import tasks
from tests.api_support import add_pool_images, asgi_client, make_world


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


async def test_every_reader_of_the_filter_agrees(engine):
    world = await make_world(engine)
    ids = await add_pool_images(engine, world, [f"count/{n}.jpg" for n in range(5)])
    box = {"x_min": 0.1, "y_min": 0.1, "x_max": 0.2, "y_max": 0.2, "label_id": world.label_id}
    async with engine.begin() as conn:
        task = await conn.scalar(
            insert(tasks).values(name="t", project_id=world.project_id).returning(tasks.c.id)
        )
        job = await conn.scalar(
            insert(jobs).values(task_id=task, sequence_number=1).returning(jobs.c.id)
        )
        # Image n carries n objects; the last one of each is a polygon
        for n, shared_id in enumerate(ids):
            image = await conn.scalar(
                insert(images)
                .values(
                    job_id=job,
                    shared_image_id=shared_id,
                    filename=f"{n}.jpg",
                    s3_key=f"count/{n}.jpg",
                    width=1000,
                    height=500,
                    sequence_number=n,
                )
                .returning(images.c.id)
            )
            for _ in range(n - 1):
                await conn.execute(insert(detections).values(image_id=image, **box))
            if n:
                await conn.execute(
                    insert(segmentations).values(
                        image_id=image,
                        label_id=world.label_id,
                        polygon=[[0.1, 0.1], [0.2, 0.1], [0.2, 0.2]],
                    )
                )
        category = await conn.scalar(
            insert(tag_categories)
            .values(project_id=world.project_id, name="c")
            .returning(tag_categories.c.id)
        )
        tag = await conn.scalar(
            insert(tags)
            .values(project_id=world.project_id, category_id=category, name="t")
            .returning(tags.c.id)
        )

    async with asgi_client(engine, world) as client:
        for filters, expected in (
            ({"object_count_min": 2}, 3),
            ({"object_count_max": 2}, 3),
            ({"object_count_min": 1, "object_count_max": 3}, 3),
            ({"object_count_min": 0, "object_count_max": 0}, 1),
        ):
            gallery = await client.get(f"{world.url}/explore", params=filters)
            sidebar = await client.get(f"{world.url}/explore/sidebar", params=filters)
            analytics = await client.get(
                f"{world.url}/analytics/annotation-coverage", params=filters
            )
            select_all = await client.post(
                f"{world.url}/images/bulk-tag/preview",
                json={"tag_ids": [str(tag)], "scope": {"filters": filters}},
            )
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
                "analytics": analytics.json()["data"]["total_images"],
                "select all": select_all.json()["data"]["total_images"],
                "export": export.json()["data"]["image_count"],
            }
            assert set(counts.values()) == {expected}, (filters, counts)
