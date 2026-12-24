"""`GET /projects/{id}/members/overview`: the open jobs of every member, as far as the caller may open them."""

import pytest
from sqlalchemy import update

from app.models.job import jobs
from app.services import job_status
from tests.router_support import World, http_client, recorded_statements


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


async def ask(client, user: dict, project: dict) -> list[dict]:
    response = await client.get(
        f"/api/v1/projects/{project['id']}/members/overview", headers=user["headers"]
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


def nothing(user: dict) -> dict:
    return {
        "user_id": str(user["id"]),
        "open_job_count": 0,
        "total_images": 0,
        "annotated_images": 0,
        "jobs": [],
    }


async def test_the_whole_answer(client, world):
    owner = world.user("member")
    project = world.project(owner)
    busy, idle, gone = world.user(), world.user(), world.user()
    world.member(project, busy)
    world.member(project, idle, "viewer")
    task = world.task(project, name="Batch 1")
    mine = {"assignee_id": busy["id"]}
    first = world.job(task, sequence_number=0, total_images=100, annotated_images=7, **mine)
    second = world.job(
        task,
        sequence_number=1,
        total_images=50,
        annotated_images=20,
        status="in_progress",
        **mine,
    )
    world.job(task, sequence_number=2, total_images=9, assignee_id=gone["id"])
    world.job(task, sequence_number=3, total_images=9)
    elsewhere = world.project(owner)
    world.job(world.task(elsewhere), total_images=9, **mine)

    found = await ask(client, owner, project)

    shared = {"task_id": task["id"], "task_name": "Batch 1"}
    assert found == [
        {
            "user_id": str(busy["id"]),
            "open_job_count": 2,
            "total_images": 150,
            "annotated_images": 27,
            "jobs": [
                {
                    "id": second["id"],
                    "sequence_number": 1,
                    "status": "in_progress",
                    "total_images": 50,
                    "annotated_images": 20,
                }
                | shared,
                {
                    "id": first["id"],
                    "sequence_number": 0,
                    "status": "pending",
                    "total_images": 100,
                    "annotated_images": 7,
                }
                | shared,
            ],
        },
        nothing(idle),
    ]
    members = await client.get(
        f"/api/v1/projects/{project['id']}/members", headers=owner["headers"]
    )
    assert [m["user_id"] for m in members.json()["data"]] == [m["user_id"] for m in found]


async def test_only_open_jobs_count(client, world):
    owner = world.user("member")
    project = world.project(owner)
    member = world.user()
    world.member(project, member)
    job = world.job(world.task(project), assignee_id=member["id"])
    world.job(world.task(project), assignee_id=member["id"], is_archived=True)
    world.job(world.task(project, is_archived=True), assignee_id=member["id"])
    is_open = {}
    for status in job_status.STATUSES:
        world.execute(update(jobs).where(jobs.c.id == job["id"]).values(status=status))
        [overview] = await ask(client, owner, project)
        assert overview["open_job_count"] == len(overview["jobs"])
        is_open[status] = bool(overview["jobs"])
    # A returned job is work again
    assert {status for status, value in is_open.items() if value} == {
        "pending",
        "assigned",
        "in_progress",
        "rejected",
    }


async def test_at_most_twenty_jobs_are_listed_and_all_are_counted(client, world):
    owner = world.user("member")
    project = world.project(owner)
    members = [world.user() for _ in range(2)]
    for member in members:
        world.member(project, member)
        for _ in range(23):
            task = world.task(project)
            world.job(task, assignee_id=member["id"], total_images=10, annotated_images=1)
    for overview in await ask(client, owner, project):
        assert len(overview["jobs"]) == 20
        assert overview["open_job_count"] == 23
        assert (overview["total_images"], overview["annotated_images"]) == (230, 23)


@pytest.fixture(scope="module")
def guarded(world):
    owner = world.user("member")
    project = world.project(owner)
    worker = world.user()
    world.member(project, worker)
    open_task, closed_task = world.task(project, name="open"), world.task(project, name="closed")
    jobs_ = [
        world.job(task, sequence_number=at, total_images=10**at, assignee_id=worker["id"])
        for at, task in enumerate([open_task, open_task, closed_task])
    ]
    people = {name: world.user() for name in ("by_task", "by_job", "by_both", "free")}
    world.member(project, people["free"], "viewer", allowed_task_ids=[], allowed_job_ids=[])
    world.member(project, people["by_task"], "viewer", allowed_task_ids=[open_task["id"]])
    world.member(project, people["by_job"], "viewer", allowed_job_ids=[jobs_[1]["id"]])
    world.member(
        project,
        people["by_both"],
        "maintainer",
        allowed_task_ids=[open_task["id"]],
        allowed_job_ids=[jobs_[0]["id"], jobs_[2]["id"]],
    )
    return people | {
        "outsider": world.user(),
        "admin": world.user("admin"),
        "owner": owner,
        "worker": worker,
        "project": project,
        "jobs": [job["id"] for job in jobs_],
    }


@pytest.mark.parametrize(
    "who, seen, total",
    [
        ("owner", [0, 1, 2], 111),
        ("admin", [0, 1, 2], 111),
        ("free", [0, 1, 2], 111),
        ("by_task", [0, 1], 11),
        ("by_job", [1], 10),
        ("by_both", [0], 1),
    ],
)
async def test_only_jobs_the_caller_may_open_count(client, guarded, who, seen, total):
    worker, *others = await ask(client, guarded[who], guarded["project"])
    assert worker["user_id"] == str(guarded["worker"]["id"])
    assert [job["id"] for job in worker["jobs"]] == [guarded["jobs"][at] for at in seen]
    assert (worker["open_job_count"], worker["total_images"]) == (len(seen), total)
    assert len(others) == 4 and not any(other["open_job_count"] for other in others)


async def test_it_needs_access_to_the_project(client, guarded):
    path = f"/api/v1/projects/{guarded['project']['id']}/members/overview"
    refused = await client.get(path, headers=guarded["outsider"]["headers"])
    assert refused.status_code == 403
    assert (await client.get(path)).status_code == 401


async def test_the_number_of_statements_does_not_depend_on_the_number_of_members(client, world):
    async def statements(count: int) -> int:
        owner = world.user("member")
        project = world.project(owner)
        for _ in range(count):
            member = world.user()
            world.member(project, member)
            world.job(world.task(project), assignee_id=member["id"])
        with recorded_statements() as sent:
            assert len(await ask(client, owner, project)) == count
        return len(sent)

    assert await statements(1) == await statements(12) <= 5
