"""The project's image pool, as the web app reads it."""

from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from sqlalchemy import insert, select, update
from sqlalchemy.ext.asyncio import create_async_engine

from app.models.data_management import shared_image_tags, tag_categories, tags
from app.models.image_quality import image_quality_metrics
from app.models.user import users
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


async def test_tags_without_a_category_add_up_in_a_new_project(engine):
    """Only one tag of a category fits on an image. Tags without one are no alternatives to each other."""
    world = await make_world(engine)
    async with engine.begin() as conn:
        await conn.execute(update(users).where(users.c.id == world.user_id).values(role="member"))
    async with asgi_client(engine, world) as client:
        made = await client.post("/api/v1/projects", json={"name": "New", "slug": uuid4().hex})
        assert made.is_success, made.text
        world.project_id = made.json()["data"]["id"]
        image, other = await add_pool_images(engine, world, [f"n/{uuid4().hex}" for _ in "ab"])
        ids = []
        for name in ("night", "blurry"):
            answer = await client.post(f"{world.url}/tags", json={"name": name})
            ids.append(answer.json()["data"]["id"])
        for tag in ids:
            answer = await client.post(f"{world.url}/images/{image}/tags", json={"tag_ids": [tag]})
        body = {"shared_image_ids": [str(other)], "tag_ids": ids}
        bulk = await client.post(f"{world.url}/images/bulk-tag", json=body)
    assert {tag["name"] for tag in answer.json()["data"]["tags"]} == {"night", "blurry"}
    assert (bulk.json()["data"]["tags_added"], bulk.json()["data"]["tags_replaced"]) == (2, 0)


async def test_many_images_get_one_tag_of_a_category_and_removing_says_removed(engine):
    world = await make_world(engine)
    images = await add_pool_images(engine, world, [f"b/{uuid4().hex}" for _ in "abc"])
    async with engine.begin() as conn:
        category = await conn.scalar(
            insert(tag_categories)
            .values(project_id=world.project_id, name="weather")
            .returning(tag_categories.c.id)
        )
        rain, sun = [
            await conn.scalar(
                insert(tags)
                .values(project_id=world.project_id, category_id=category, name=name)
                .returning(tags.c.id)
            )
            for name in ("rain", "sun")
        ]
    body = {"shared_image_ids": [str(i) for i in images], "tag_ids": [str(rain), str(sun)]}
    path = f"{world.url}/images/bulk-tag"
    async with asgi_client(engine, world) as client:
        preview = (await client.post(f"{path}/preview", json=body)).json()["data"]
        added = (await client.post(path, json=body)).json()["data"]
        async with engine.connect() as conn:
            on_images = await conn.execute(
                select(shared_image_tags.c.tag_id).where(
                    shared_image_tags.c.project_id == world.project_id
                )
            )
            # The last one asked for, as when they are added one after the other
            assert list(on_images.scalars()) == [sun] * 3
        removed = (await client.request("DELETE", path, json=body)).json()["data"]
    assert preview["total_tags_to_add"] == added["tags_added"] == 3
    assert (removed["tags_removed"], removed["tags_added"]) == (3, 0)
