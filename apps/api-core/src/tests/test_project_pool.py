"""The project's image pool, as the web app reads it."""

from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from sqlalchemy import insert, select
from sqlalchemy.ext.asyncio import create_async_engine

from app.models.data_management import shared_image_tags, tag_categories, tags
from app.models.image_quality import image_quality_metrics
from tests.api_support import add_pool_images, asgi_client, make_world


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


#: Every field `SharedImage` in apps/web/src/lib/data-management-client.ts reads
SHARED_IMAGE_FIELDS = {
    "id",
    "file_path",
    "filename",
    "width",
    "height",
    "file_size_bytes",
    "mime_type",
    "checksum_sha256",
    "metadata",
    "registered_by",
    "created_at",
    "updated_at",
    "thumbnail_url",
    "tags",
}


async def test_pool_lists_its_images_with_tags(engine):
    world = await make_world(engine)
    ids = await add_pool_images(engine, world, ["a/1.jpg", "a/2.jpg", "3.jpg"])
    async with engine.begin() as conn:
        category = await conn.scalar(
            insert(tag_categories)
            .values(project_id=world.project_id, name="weather")
            .returning(tag_categories.c.id)
        )
        tag = await conn.scalar(
            insert(tags)
            .values(project_id=world.project_id, category_id=category, name="rain")
            .returning(tags.c.id)
        )
        await conn.execute(
            insert(shared_image_tags).values(
                project_id=world.project_id,
                shared_image_id=ids[0],
                tag_id=tag,
                category_id=category,
            )
        )
    async with asgi_client(engine, world) as client:
        first = await client.get(f"{world.url}/images", params={"page_size": 2})
        second = await client.get(f"{world.url}/images", params={"page_size": 2, "page": 2})
    assert first.status_code == 200, first.text
    page = first.json()["data"]
    assert (page["total"], page["page"], page["page_size"]) == (3, 1, 2)
    listed = page["images"] + second.json()["data"]["images"]
    assert [i["file_path"] for i in listed] == ["a/1.jpg", "a/2.jpg", "3.jpg"]
    assert set(listed[0]) == SHARED_IMAGE_FIELDS
    assert [t["name"] for t in listed[0]["tags"]] == ["rain"]
    assert listed[0]["thumbnail_url"] == "/api/v1/share/thumbnail/a/1.jpg"


async def test_the_image_picker_gets_every_image_in_gallery_order(engine):
    world = await make_world(engine)
    ids = await add_pool_images(engine, world, ["p/2.jpg", "q/1.jpg", "5.jpg"])
    async with asgi_client(engine, world) as client:
        images = (await client.get(f"{world.url}/images/names")).json()["data"]
    assert images == [
        {
            "id": str(ids[1]),
            "filename": "1.jpg",
            "thumbnail_url": "/api/v1/share/thumbnail/q/1.jpg",
        },
        {
            "id": str(ids[0]),
            "filename": "2.jpg",
            "thumbnail_url": "/api/v1/share/thumbnail/p/2.jpg",
        },
        {"id": str(ids[2]), "filename": "5.jpg", "thumbnail_url": "/api/v1/share/thumbnail/5.jpg"},
    ]


async def test_directories_are_what_the_path_filter_takes(engine):
    world = await make_world(engine)
    paths = ["root.jpg", "/slash.jpg", "x/y/z/1.jpg", "x/y/2.jpg", "xy/3.jpg", "/abs/deep/4.jpg"]
    await add_pool_images(engine, world, paths)
    async with asgi_client(engine, world) as client:
        directories = (await client.get(f"{world.url}/images/directories")).json()["data"]
        # The same list the web app's extractUniquePaths builds from all file paths
        assert directories == ["", "/", "/abs", "/abs/deep", "x", "x/y", "x/y/z", "xy"]
        found = await client.get(f"{world.url}/explore", params={"filepath_paths": "x/y"})
    assert found.json()["data"]["total"] == 2


async def test_images_join_and_leave_the_pool_in_one_go(engine, monkeypatch):
    monkeypatch.setattr("app.services.project_image.commit_and_queue", AsyncMock())
    donor, world = await make_world(engine), await make_world(engine)
    ids = [str(i) for i in await add_pool_images(engine, donor, ["j/1.jpg", "j/2.jpg", "j/3.jpg"])]
    async with engine.begin() as conn:
        category = await conn.scalar(
            insert(tag_categories)
            .values(project_id=world.project_id, name="weather")
            .returning(tag_categories.c.id)
        )
        tag = str(
            await conn.scalar(
                insert(tags)
                .values(project_id=world.project_id, category_id=category, name="rain")
                .returning(tags.c.id)
            )
        )
        # One image was measured before: that record has to survive
        await conn.execute(
            insert(image_quality_metrics).values(
                shared_image_id=ids[0], status="completed", sharpness=0.5
            )
        )

    async def send(method: str, path: str, body: dict) -> tuple[int, dict]:
        answer = await client.request(method, f"{world.url}/images{path}", json=body)
        return answer.status_code, answer.json()

    async with asgi_client(engine, world) as client:
        first = await send("POST", "", {"shared_image_ids": [ids[0], ids[1], ids[1]]})
        again = await send("POST", "", {"shared_image_ids": ids})
        gone = await send("DELETE", "", {"shared_image_ids": [ids[1], ids[1], str(uuid4())]})
        refused = await send("POST", "/bulk-tag", {"shared_image_ids": ids, "tag_ids": [tag]})
        tagged = await send(
            "POST", "/bulk-tag", {"shared_image_ids": [ids[0], ids[2]], "tag_ids": [tag]}
        )
    assert (first[1]["data"]["images_added"], first[1]["data"]["total_images"]) == (2, 2)
    assert (again[1]["data"]["images_added"], again[1]["data"]["total_images"]) == (1, 3)
    assert (gone[1]["data"]["images_removed"], gone[1]["data"]["total_images"]) == (1, 2)
    assert refused[0] == 400 and ids[1] in str(refused[1])
    assert tagged[1]["data"]["tags_added"] == 2
    async with engine.connect() as conn:
        records = await conn.execute(
            select(image_quality_metrics.c.shared_image_id, image_quality_metrics.c.status).where(
                image_quality_metrics.c.shared_image_id.in_(ids)
            )
        )
        assert {str(i): status for i, status in records} == {
            ids[0]: "completed",
            ids[1]: "pending",
            ids[2]: "pending",
        }
