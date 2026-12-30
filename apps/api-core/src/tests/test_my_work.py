"""`GET /jobs/mine`: what waits for one person, for the home page."""

import itertools
from datetime import datetime, timezone

import pytest

from app.services import my_work
from tests.router_support import World, http_client, recorded_statements


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


async def work_of(client, user: dict) -> dict:
    response = await client.get("/api/v1/jobs/mine", headers=user["headers"])
    assert response.status_code == 200, response.text
    return response.json()["data"]


def ids(items: list[dict]) -> list[int]:
    return [item["job"]["id"] for item in items]


@pytest.fixture
def place(world):
    """A project with a task and somebody who works in it. `job` adds a job with images for them."""

    class Place:
        owner = world.user("member")
        worker = world.user()
        project = world.project(owner)
        task = world.task(project, name="Night shift")
        numbers = itertools.count(100)

        def job(self, **values) -> int:
            values = {
                "sequence_number": next(self.numbers),
                "assignee_id": self.worker["id"],
                "status": "assigned",
                "total_images": 5,
            } | values
            return world.job(values.pop("task", self.task), **values)["id"]

    place = Place()
    world.member(place.project, place.worker)
    return place


async def test_returned_work_comes_first_then_the_job_worked_on_last(client, place):
    def day(number: int) -> datetime:
        return datetime(2026, 1, number, tzinfo=timezone.utc)

    handed_out = place.job(sequence_number=0)
    older = place.job(sequence_number=1, status="in_progress", updated_at=day(2))
    newer = place.job(sequence_number=2, status="in_progress", updated_at=day(3))
    returned = place.job(
        sequence_number=3, status="in_progress", updated_at=day(1), rejection_reason="Too loose"
    )
    waiting = place.job(sequence_number=4, status="pending")
    also_handed_out = place.job(sequence_number=5)
    work = await work_of(client, place.worker)
    assert ids(work["next"]) == [returned, newer, older, handed_out, also_handed_out, waiting]
    assert work["next"][0]["task"] == {"id": place.task["id"], "name": "Night shift"}
    assert work["next"][0]["project"] == {
        "id": place.project["id"],
        "name": place.project["name"],
    }
    assert work["to_review"] == []


async def test_only_the_owner_is_asked_to_review(client, world, place):
    finished = place.job(status="completed", sequence_number=0)
    in_review = place.job(status="review", sequence_number=1)
    place.job(status="approved", sequence_number=2)
    maintainer = world.user()
    world.member(place.project, maintainer, "maintainer")
    work = await work_of(client, place.owner)
    assert work["next"] == []
    assert ids(work["to_review"]) == [finished, in_review]
    assert work["to_review"][0]["job"]["assignee"]["username"] == place.worker["username"]
    for person in (maintainer, place.worker):
        assert (await work_of(client, person))["to_review"] == []


async def test_what_is_empty_archived_or_done_is_left_out(client, world, place):
    place.job(total_images=0)
    place.job(is_archived=True)
    place.job(task=world.task(place.project, is_archived=True))
    place.job(task=world.task(place.project, status="approved"))
    place.job(status="completed")
    place.job(assignee_id=None)
    closed = world.project(place.owner, is_archived=True)
    world.member(closed, place.worker)
    place.job(task=world.task(closed))
    assert (await work_of(client, place.worker))["next"] == []


async def test_somebody_who_left_a_project_gets_nothing_from_it(client, world, place):
    place.job(task=world.task(world.project(place.owner)))
    assert (await work_of(client, place.worker))["next"] == []


@pytest.mark.parametrize("limit", ["allowed_task_ids", "allowed_job_ids"])
async def test_a_limited_member_gets_only_what_they_may_open(client, world, place, limit):
    limited = world.user()
    open_task = world.task(place.project)
    shown = place.job(task=open_task, assignee_id=limited["id"])
    place.job(assignee_id=limited["id"])
    allowed = {"allowed_task_ids": [open_task["id"]], "allowed_job_ids": [shown]}[limit]
    world.member(place.project, limited, **{limit: allowed})
    assert ids((await work_of(client, limited))["next"]) == [shown]


async def test_says_when_there_is_more(client, place, monkeypatch):
    monkeypatch.setattr(my_work, "MOST_JOBS", 2)
    for number in range(3):
        place.job(sequence_number=number)
    work = await work_of(client, place.worker)
    assert (len(work["next"]), work["has_more_next"]) == (2, True)
    assert (work["to_review"], work["has_more_to_review"]) == ([], False)


async def test_more_projects_take_no_more_statements(client, world, place, db_engine):
    place.job()
    with recorded_statements() as few:
        await work_of(client, place.worker)
    for _ in range(5):
        other = world.project(place.owner)
        world.member(other, place.worker)
        place.job(task=world.task(other))
    with recorded_statements() as many:
        assert len((await work_of(client, place.worker))["next"]) == 6
    assert len(many) == len(few)


async def test_somebody_without_projects_has_nothing_to_do(client, world):
    assert await work_of(client, world.user()) == {
        "next": [],
        "to_review": [],
        "has_more_next": False,
        "has_more_to_review": False,
    }
