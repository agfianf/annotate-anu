"""Taking a shared image away affects every project that uses it, so only somebody who maintains all of them may."""

import pytest

from app.models.data_management import project_images, shared_images
from app.models.image import images
from app.routers import share
from app.services.filesystem import FileSystemService
from app.services.shared_image import IN_USE_ELSEWHERE
from tests.router_support import World, app, error, http_client


@pytest.fixture
async def client(db_engine, tmp_path):
    app.dependency_overrides[share.get_filesystem_service] = lambda: FileSystemService(tmp_path)
    async for client in http_client(db_engine):
        yield client
    app.dependency_overrides.pop(share.get_filesystem_service, None)


@pytest.fixture
def world(db_engine, tmp_path):
    """One image in the pool of two projects, one only in a job of the second, one in no project."""
    world = World(db_engine)
    world.first, world.second = world.user(), world.user()
    projects = [world.project(world.first), world.project(world.second)]
    world.both = world.user()
    world.member(projects[0], world.both, "maintainer")
    world.member(projects[1], world.both, "maintainer")
    world.annotator = world.user()
    world.member(projects[0], world.annotator, "annotator")
    world.member(projects[1], world.annotator, "annotator")
    world.stranger, world.admin = world.user(), world.user("admin")

    world.folder = f"set%{projects[0]['id']}"
    (tmp_path / world.folder).mkdir()
    world.shared = {}
    for name in ("pool", "job", "free"):
        path = f"{world.folder}/{name}.jpg"
        (tmp_path / path).write_bytes(b"x")
        world.shared[name] = world.insert(shared_images, file_path=path, filename=f"{name}.jpg")
    for project in projects:
        world.insert(
            project_images, project_id=project["id"], shared_image_id=world.shared["pool"]["id"]
        )
    job = world.job(world.task(projects[1]))
    world.insert(
        images,
        job_id=job["id"],
        filename="job.jpg",
        s3_key="job.jpg",
        width=10,
        height=10,
        sequence_number=0,
        shared_image_id=world.shared["job"]["id"],
    )
    world.root = tmp_path
    return world


async def unregister(client, world, name, user):
    url = f"/api/v1/shared-images/{world.shared[name]['id']}"
    return await client.delete(url, headers=user["headers"])


async def test_only_who_maintains_every_project_may_unregister_an_image(client, world):
    refused = [
        ("pool", world.stranger),
        ("pool", world.first),
        ("pool", world.annotator),
        ("job", world.first),
        ("job", world.stranger),
    ]
    for name, user in refused:
        assert (await unregister(client, world, name, user)).json() == error(403, IN_USE_ELSEWHERE)
    assert (
        world.count(project_images, project_images.c.shared_image_id == world.shared["pool"]["id"])
        == 2
    )

    for name, user in [("free", world.stranger), ("job", world.second), ("pool", world.both)]:
        assert (await unregister(client, world, name, user)).status_code == 200
        assert world.row(shared_images, world.shared[name]["id"]) is None


async def test_an_admin_may_unregister_any_image(client, world):
    assert (await unregister(client, world, "pool", world.admin)).status_code == 200


async def test_files_and_folders_with_images_of_other_projects_stay(client, world):
    pool, job, free = (world.shared[name]["file_path"] for name in ("pool", "job", "free"))

    async def delete(user, *paths):
        response = await client.post(
            "/api/v1/share/delete", json={"paths": list(paths)}, headers=user["headers"]
        )
        data = response.json()["data"]
        return data["deleted"], {entry["path"]: entry["error"] for entry in data["failed"]}

    folder, detour = world.folder, f"{world.folder}/../{pool}"
    assert await delete(world.stranger, folder, f"/{folder}/", detour, pool, job, free) == (
        [free],
        {path: IN_USE_ELSEWHERE for path in (folder, f"/{folder}/", detour, pool, job)},
    )
    assert (world.root / pool).exists() and (world.root / job).exists()
    assert await delete(world.second, job, pool) == ([job], {pool: IN_USE_ELSEWHERE})
    assert await delete(world.both, folder) == ([folder], {})


async def test_a_folder_with_a_similar_name_is_not_mistaken_for_one_in_use(client, world):
    similar = [world.folder.replace("%", "X"), "set"]
    for name in similar:
        (world.root / name).mkdir()
    response = await client.post(
        "/api/v1/share/delete", json={"paths": similar}, headers=world.stranger["headers"]
    )
    assert response.json()["data"]["deleted"] == similar
