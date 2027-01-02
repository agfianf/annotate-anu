"""Saved filters and the choices of the export wizard, as the web app calls them."""

from math import nextafter
from uuid import uuid4

import pytest
from sqlalchemy import insert
from sqlalchemy.ext.asyncio import create_async_engine

from app.models.data_management import tag_categories, tags
from app.schemas.export import FilterSnapshot
from tests.api_support import asgi_client, make_world

#: The filters with a lower and an upper end
RANGES = [name for name in FilterSnapshot.model_fields if name.endswith(("_min", "_max"))]


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


async def test_a_filter_with_ids_can_be_saved_and_changed(engine):
    world = await make_world(engine)
    tag, image = str(uuid4()), str(uuid4())
    async with asgi_client(engine, world) as client:
        saved = await client.post(
            f"{world.url}/saved-filters", json={"name": "rain", "filter_config": {"tag_ids": [tag]}}
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()["data"]["filter_config"]["tag_ids"] == [tag]

        url = f"{world.url}/saved-filters/{saved.json()['data']['id']}"
        changed = await client.patch(
            url, json={"filter_config": {"image_uids": [image], "quality_min": 0.3}}
        )
        assert changed.status_code == 200, changed.text
        config = (await client.get(url)).json()["data"]["filter_config"]
        assert (config["image_uids"], config["quality_min"]) == ([image], 0.3)
        assert config["tag_ids"] is None

        renamed = await client.patch(url, json={"name": "sun", "filter_config": None})
        assert renamed.json()["data"]["name"] == "sun"
        assert renamed.json()["data"]["filter_config"] == config


async def test_every_filter_survives_saving_and_reading(engine):
    world = await make_world(engine)
    ids = [str(uuid4()), str(uuid4())]
    special = {
        "tag_ids": ids,
        "excluded_tag_ids": ids,
        "labels_together": ids,
        "image_uids": ids,
        "labels": [ids[0], f"{ids[1]}:0.07:0.8"],
        "include_match_mode": "AND",
        "exclude_match_mode": "AND",
        "task_ids": [1, 2],
        "job_id": 18,
        "is_annotated": False,
        "has_suggestions": False,
        "review": ["needs_fix", "unreviewed"],
        "box_region": "4,4,20,15",
        "polygon_region": "0,0,31,23",
        "search": "frame “07”",
        "filepath_pattern": "night",
        "filepath_paths": ["street/batch_07"],
        "issues": ["blur", "duplicate"],
        "formats": ["JPEG", "unknown"],
        "channels": ["1", "unknown"],
        # More than fits into 4 bytes
        "file_size_max": 5_000_000_000,
    }
    whole = [
        n for n, field in FilterSnapshot.model_fields.items() if field.annotation == int | None
    ]
    # The upper end of a bar in Explore is the last number below its edge
    numbers = {name: 7 if name in whole else nextafter(0.25, 0) for name in RANGES}
    wanted = numbers | special
    assert wanted.keys() == FilterSnapshot.model_fields.keys()
    async with asgi_client(engine, world) as client:
        url = f"{world.url}/saved-filters"
        saved = await client.post(url, json={"name": "all of it", "filter_config": wanted})
        assert saved.status_code == 200, saved.text
        assert (await client.get(url)).json()["data"][0]["filter_config"] == wanted


async def test_a_filter_name_is_used_once_and_only_in_its_project(engine):
    world, other = await make_world(engine), await make_world(engine)
    async with asgi_client(engine, world) as client:
        ids = [
            (
                await client.post(
                    f"{world.url}/saved-filters", json={"name": name, "filter_config": {}}
                )
            ).json()["data"]["id"]
            for name in ("a", "b")
        ]
        again = await client.post(
            f"{world.url}/saved-filters", json={"name": "a", "filter_config": {}}
        )
        taken = await client.patch(f"{world.url}/saved-filters/{ids[1]}", json={"name": "a"})
        same = await client.patch(f"{world.url}/saved-filters/{ids[1]}", json={"name": "b"})
        assert [r.status_code for r in (again, taken, same)] == [409, 409, 200]
    async with asgi_client(engine, other) as client:
        for method in ("GET", "PATCH", "DELETE"):
            answer = await client.request(
                method,
                f"{other.url}/saved-filters/{ids[0]}",
                json={"name": "x"} if method == "PATCH" else None,
            )
            assert answer.status_code == 404
    async with asgi_client(engine, world) as client:
        assert (await client.delete(f"{world.url}/saved-filters/{ids[0]}")).status_code == 200
        left = (await client.get(f"{world.url}/saved-filters")).json()["data"]
    assert [f["name"] for f in left] == ["b"]


async def test_classification_options_list_tags_under_their_category(engine):
    world = await make_world(engine)
    async with engine.begin() as conn:
        for order, (category, names) in enumerate(
            {"weather": ["sun", "rain"], "time": [], "road": ["wet"]}.items()
        ):
            category_id = await conn.scalar(
                insert(tag_categories)
                .values(project_id=world.project_id, name=category, sidebar_order=order)
                .returning(tag_categories.c.id)
            )
            for name in names:
                await conn.execute(
                    insert(tags).values(
                        project_id=world.project_id, category_id=category_id, name=name
                    )
                )
    async with asgi_client(engine, world) as client:
        options = (await client.get(f"{world.url}/exports/classification-options")).json()["data"]
    assert [(c["name"], [t["name"] for t in c["tags"]]) for c in options["categories"]] == [
        ("weather", ["rain", "sun"]),
        ("time", []),
        ("road", ["wet"]),
    ]
    assert [label["name"] for label in options["labels"]] == ["car"]
    assert options["labels"][0]["id"] == str(world.label_id)
