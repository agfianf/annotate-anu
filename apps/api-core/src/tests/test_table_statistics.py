"""A large write is followed by ANALYZE, once it is committed."""

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from app.models.data_management import project_images, shared_images, tag_categories, tags
from app.services import table_statistics
from app.tasks import classification
from tests.router_support import World, http_client


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


def statistics(db_engine, table: str) -> tuple[bool, int]:
    """Whether the table has been analyzed, and the row count the planner now assumes."""
    with db_engine.connect() as conn:
        row = conn.execute(
            text(
                "select s.last_analyze is not null, c.reltuples from pg_stat_user_tables s join pg_class c on c.oid = s.relid where s.relname = :table"
            ),
            {"table": table},
        ).one()
    return row[0], int(row[1])


async def test_a_large_import_and_a_large_bulk_tag_are_analyzed(client, db_engine, monkeypatch):
    monkeypatch.setattr(table_statistics, "LARGE_WRITE_ROWS", 2)
    world = World(db_engine)
    owner = world.user("member")
    project = world.project(owner)

    async def create_task(count):
        response = await client.post(
            f"/api/v1/projects/{project['id']}/tasks/create-with-images",
            json={
                "name": "import",
                "images": [
                    {"filename": f"{i}.jpg", "width": 10, "height": 10} for i in range(count)
                ],
            },
            headers=owner["headers"],
        )
        assert response.json()["status_code"] == 201, response.text

    await create_task(2)
    assert statistics(db_engine, "images")[0] is False

    await create_task(3)
    # Five rows: the statistics saw the rows of the request that asked for them
    assert statistics(db_engine, "images") == (True, 5)
    assert statistics(db_engine, "jobs")[0] is True

    category = world.insert(tag_categories, project_id=project["id"], name="c")
    tag = world.insert(tags, project_id=project["id"], category_id=category["id"], name="t")
    pool = []
    for i in range(3):
        image = world.insert(shared_images, file_path=f"s/{i}.jpg", filename=f"{i}.jpg")
        world.insert(project_images, project_id=project["id"], shared_image_id=image["id"])
        pool.append(str(image["id"]))
    response = await client.post(
        f"/api/v1/projects/{project['id']}/images/bulk-tag",
        json={"shared_image_ids": pool, "tag_ids": [str(tag["id"])]},
        headers=owner["headers"],
    )
    assert response.status_code == 200, response.text
    assert statistics(db_engine, "shared_image_tags") == (True, 3)


async def test_the_worker_analyzes_after_tagging_many_images(db_engine, monkeypatch):
    class NoRedis:
        def __getattr__(self, _name):
            return lambda *_args, **_kwargs: None

    monkeypatch.setattr(table_statistics, "LARGE_WRITE_ROWS", 1)
    monkeypatch.setattr(classification.redis, "from_url", lambda *_a, **_k: NoRedis())
    monkeypatch.setattr(
        classification,
        "get_async_engine",
        lambda: create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg")),
    )
    world = World(db_engine)
    project = world.project(world.user("member"))
    ids = []
    for i in range(2):
        image = world.insert(shared_images, file_path=f"w/{i}.jpg", filename=f"{i}.jpg")
        ids.append(str(image["id"]))
    analyzed_before = statistics(db_engine, "shared_image_tags")[1]

    result = await classification._batch_classify_async(
        "job",
        project["id"],
        "mock-classifier",
        ids,
        True,
        {"mode": "categorized", "categoryMode": "create", "newCategory": {"name": "AI"}},
    )

    assert result["processed"] == 2
    assert statistics(db_engine, "shared_image_tags")[1] == max(analyzed_before, 0) + 2


async def test_a_failed_analyze_is_only_logged():
    class Broken:
        def connect(self):
            raise OSError("no database")

    await table_statistics.analyze(Broken(), shared_images)
