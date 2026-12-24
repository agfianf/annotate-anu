"""An image added to a job names a file below the share and nowhere else."""

import pytest

from app.config import settings
from app.models.image import images
from tests.router_support import World, http_client


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture
def world(db_engine, tmp_path, monkeypatch):
    share = tmp_path / "share"
    share.mkdir()
    (tmp_path / "outside").mkdir()
    (share / "way-out").symlink_to(tmp_path / "outside")
    monkeypatch.setattr(settings, "SHARE_ROOT", share)
    world = World(db_engine)
    world.owner = world.user("member")
    world.job_id = world.job(world.task(world.project(world.owner)))["id"]
    return world


def payload(sequence_number=0, **changes) -> dict:
    return {
        "filename": "a.jpg",
        "s3_key": "set/a.jpg",
        "width": 10,
        "height": 10,
        "sequence_number": sequence_number,
    } | changes


@pytest.mark.parametrize(
    "changes",
    [
        {"s3_key": "/etc/passwd"},
        {"s3_key": "../secret.jpg"},
        {"s3_key": "set/../../secret.jpg"},
        {"s3_key": "set\\a.jpg"},
        {"s3_key": "set/a\x00.jpg"},
        {"s3_key": "way-out/secret.jpg"},
        {"filename": "../a.jpg"},
        {"thumbnail_s3_key": "../thumb.jpg"},
    ],
)
async def test_a_path_that_leaves_the_share_is_refused(client, world, changes):
    url = f"/api/v1/jobs/{world.job_id}/images"
    for response in [
        await client.post(url, json=payload(**changes), headers=world.owner["headers"]),
        await client.post(
            f"{url}/bulk",
            json={"images": [payload(), payload(1, **changes)]},
            headers=world.owner["headers"],
        ),
    ]:
        assert response.status_code == 400, response.text
        assert response.json()["message"].startswith("Invalid ")
    assert world.count(images, images.c.job_id == world.job_id) == 0


async def test_a_key_below_the_share_is_accepted_before_the_file_exists(client, world):
    url = f"/api/v1/jobs/{world.job_id}/images"
    single = await client.post(url, json=payload(), headers=world.owner["headers"])
    bulk = await client.post(
        f"{url}/bulk",
        json={"images": [payload(1, s3_key="p/tasks/1/jobs/2/b..v2.jpg")]},
        headers=world.owner["headers"],
    )
    assert (single.json()["status_code"], bulk.json()["status_code"]) == (201, 201)
    assert world.count(images, images.c.job_id == world.job_id) == 2
