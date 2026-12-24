"""Batch classification writes tags, so it is held to the caller's role in the project and to what that project owns."""

import json
import uuid

import pytest
from sqlalchemy.ext.asyncio import create_async_engine

from app.models.data_management import (
    project_images,
    shared_image_tags,
    shared_images,
    tag_categories,
    tags,
)
from app.routers import inference
from app.tasks import classification
from app.tasks.classification import batch_classify_images_task
from tests.router_support import World, error, http_client

START = "/api/v1/inference/batch-classify/start"
PROGRESS = "/api/v1/inference/batch-classify/progress/"


class FakeRedis:
    def __init__(self):
        self.values: dict[str, str] = {}

    async def set(self, key, value, ex=None):
        self.values[key] = value

    async def get(self, key):
        return self.values.get(key)

    async def hgetall(self, key):
        return {"status": "running", "processed": "1", "total": "2"}


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture
def queued(monkeypatch):
    calls = []
    monkeypatch.setattr(
        batch_classify_images_task,
        "apply_async",
        lambda kwargs=None, task_id=None: calls.append(kwargs | {"task_id": task_id}),
    )
    monkeypatch.setattr(inference, "_redis_client", FakeRedis())
    return calls


@pytest.fixture(scope="module")
def world(db_engine):
    world = World(db_engine)
    owner = world.user()
    project, other = world.project(owner), world.project(owner)

    def pooled(into):
        path = f"batch/{uuid.uuid4().hex}.jpg"
        image = world.insert(shared_images, file_path=path, filename=path[6:])
        world.insert(project_images, project_id=into["id"], shared_image_id=image["id"])
        return str(image["id"])

    def tag(into):
        category = world.insert(tag_categories, project_id=into["id"], name="c")
        row = world.insert(tags, project_id=into["id"], category_id=category["id"], name="t")
        return str(row["id"])

    world.owner = owner
    world.ids = {
        "project": project["id"],
        "image": pooled(project),
        "foreign_image": pooled(other),
        "tag": tag(project),
        "foreign_tag": tag(other),
    }
    for name, role, extra in [
        ("annotator", "annotator", {}),
        ("viewer", "viewer", {}),
        ("restricted", "annotator", {"allowed_task_ids": [1]}),
    ]:
        user = world.user()
        world.member(project, user, role, **extra)
        setattr(world, name, user)
    world.stranger = world.user()
    return world


def form(world, **changes) -> dict:
    data = {
        "project_id": str(world.ids["project"]),
        "model_id": "mock-classifier",
        "image_ids": json.dumps([world.ids["image"]]),
    }
    return data | changes


def existing(tag_id) -> str:
    return json.dumps(
        {
            "mode": "uncategorized",
            "uncategorized": {"cat": {"action": "existing", "existingTagId": tag_id}},
        }
    )


def mapped(tag_id) -> str:
    return json.dumps(
        {
            "mode": "categorized",
            "categoryMode": "existing",
            "existingCategoryTagMapping": {"cat": tag_id},
        }
    )


async def test_an_annotator_queues_a_job_with_the_projects_own_images_and_tags(
    client, world, queued
):
    response = await client.post(
        START,
        data=form(world, label_mapping_config=existing(world.ids["tag"])),
        headers=world.annotator["headers"],
    )
    assert response.status_code == 200, response.text
    assert response.json() == {"job_id": queued[0]["task_id"], "status": "started", "total": 1}
    assert queued[0]["image_ids"] == [world.ids["image"]]
    assert queued[0]["create_tags"] is True


async def test_who_may_start_one(client, world, queued):
    async def answer(user, **changes):
        response = await client.post(START, data=form(world, **changes), headers=user["headers"])
        return response.json()

    assert await answer(world.stranger) == error(403, "You don't have access to this project")
    assert await answer(world.viewer) == error(
        403, "This action requires at least 'annotator' role"
    )
    assert (await answer(world.restricted))["status_code"] == 403
    assert await answer(world.annotator, project_id="999999") == error(404, "Project not found")
    assert queued == []


async def test_without_tags_to_write_a_viewer_may_run_it_and_no_mapping_is_passed_on(
    client, world, queued
):
    response = await client.post(
        START,
        data=form(world, create_tags="false", label_mapping_config=existing(world.ids["tag"])),
        headers=world.viewer["headers"],
    )
    assert response.status_code == 200, response.text
    assert queued[0]["label_mapping_config"] is None


@pytest.mark.parametrize(
    "changes",
    [
        lambda ids: {"image_ids": json.dumps([ids["image"], ids["foreign_image"]])},
        lambda ids: {"image_ids": json.dumps(["not-an-id"])},
        lambda ids: {"image_ids": json.dumps([])},
        lambda ids: {"image_ids": json.dumps({"a": 1})},
        lambda ids: {"label_mapping_config": existing(ids["foreign_tag"])},
        lambda ids: {"label_mapping_config": mapped(ids["foreign_tag"])},
        lambda ids: {"label_mapping_config": mapped("not-an-id")},
        lambda ids: {"label_mapping_config": json.dumps([1])},
        lambda ids: {"label_mapping_config": json.dumps({"uncategorized": [1]})},
    ],
)
async def test_nothing_outside_the_project_is_queued(client, world, queued, changes):
    response = await client.post(
        START, data=form(world, **changes(world.ids)), headers=world.annotator["headers"]
    )
    assert response.status_code == 400, response.text
    assert queued == []


async def test_progress_is_only_for_whoever_started_the_job_and_admins(client, world, queued):
    started = await client.post(START, data=form(world), headers=world.annotator["headers"])
    job_id = started.json()["job_id"]

    async def read(user, job=job_id):
        return (await client.get(PROGRESS + job, headers=user["headers"])).json()

    assert (await read(world.annotator))["status"] == "running"
    assert (await read(world.user(role="admin")))["status"] == "running"
    assert await read(world.owner) == error(404, "Job not found")
    assert await read(world.stranger) == error(404, "Job not found")
    assert await read(world.annotator, str(uuid.uuid4())) == error(404, "Job not found")


async def test_the_first_image_of_a_new_class_is_tagged_too(db_engine, monkeypatch):
    """Creating its tag used to commit inside the image's savepoint, which failed that image."""

    class NoRedis:
        def __getattr__(self, _name):
            return lambda *_args, **_kwargs: None

    monkeypatch.setattr(classification.redis, "from_url", lambda *_a, **_k: NoRedis())
    monkeypatch.setattr(
        classification,
        "get_async_engine",
        lambda: create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg")),
    )
    world = World(db_engine)
    project = world.project(world.user("member"))
    ids = []
    for i in range(3):
        path = f"new-class/{i}.jpg"
        ids.append(str(world.insert(shared_images, file_path=path, filename=f"{i}.jpg")["id"]))

    result = await classification._batch_classify_async(
        "job",
        project["id"],
        "mock-classifier",
        ids,
        True,
        {"mode": "categorized", "categoryMode": "create", "newCategory": {"name": "AI"}},
    )

    assert (result["processed"], result["failed"]) == (3, 0)
    tagged = world.rows(shared_image_tags, shared_image_tags.c.project_id == project["id"])
    assert sorted(str(row["shared_image_id"]) for row in tagged) == sorted(ids)
