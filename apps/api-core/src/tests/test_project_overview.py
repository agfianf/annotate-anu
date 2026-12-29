"""`GET /projects/overview`: what the list of projects shows of each one besides its name."""

from datetime import datetime, timedelta, timezone

import pytest

from tests.router_support import World, http_client, recorded_statements


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


async def data(client, user: dict, path: str, **params):
    response = await client.get(f"/api/v1/{path}", params=params, headers=user["headers"])
    assert response.status_code == 200, response.text
    return response.json()["data"]


async def overviews(client, user: dict, **params) -> dict[int, dict]:
    found = await data(client, user, "projects/overview", **params)
    return {overview["project_id"]: overview for overview in found}


async def test_the_whole_answer(client, world):
    owner = world.user("member", full_name="Olive Owner")
    project = world.project(owner)
    member = world.user(full_name="", username="no-full-name")
    world.member(project, member)
    zebra = world.label(project, "zebra", color="#111111")
    ant = world.label(project, "ant", color="#222222")
    task = world.task(project)
    world.job(task, sequence_number=0, total_images=10, annotated_images=4)
    world.job(task, sequence_number=1, total_images=5, annotated_images=5)
    found = await data(client, owner, "projects/overview")
    assert datetime.fromisoformat(found[0].pop("changed_at"))
    assert found == [
        {
            "project_id": project["id"],
            "task_count": 1,
            "total_images": 15,
            "annotated_images": 9,
            "labels": [
                {"id": str(ant["id"]), "name": "ant", "color": "#222222"},
                {"id": str(zebra["id"]), "name": "zebra", "color": "#111111"},
            ],
            "member_count": 1,
            "members": [
                {"id": str(owner["id"]), "name": "Olive Owner"},
                {"id": str(member["id"]), "name": "no-full-name"},
            ],
            "can_manage": True,
        }
    ]


async def test_only_those_who_may_change_a_project_can_manage_it(client, world):
    team = world.team()
    for name, may in [
        ("owner", True),
        ("maintainer", True),
        ("annotator", False),
        ("viewer", False),
    ]:
        found = await overviews(client, team[name])
        assert found[team["project"]["id"]]["can_manage"] is may, name


async def test_the_last_change_follows_the_work_in_a_project(client, world):
    def day(number: int) -> datetime:
        return datetime(2026, 1, 1, tzinfo=timezone.utc) + timedelta(days=number)

    owner = world.user("member")
    idle = world.project(owner, updated_at=day(1))
    renamed = world.project(owner, updated_at=day(9))
    world.job(world.task(renamed, updated_at=day(2)), updated_at=day(3))
    annotated = world.project(owner, updated_at=day(1))
    task = world.task(annotated, updated_at=day(2))
    world.job(task, sequence_number=0, updated_at=day(7))
    world.job(task, sequence_number=1, updated_at=day(4))
    world.task(annotated, updated_at=day(5))
    # Archived tasks are not in the counts either
    world.job(world.task(annotated, is_archived=True, updated_at=day(20)), updated_at=day(20))

    found = await overviews(client, owner)
    changed = {key: datetime.fromisoformat(found[key]["changed_at"]) for key in found}
    assert changed == {idle["id"]: day(1), renamed["id"]: day(9), annotated["id"]: day(7)}
    listed = await data(client, owner, f"projects/{annotated['id']}/tasks")
    assert {t["id"]: datetime.fromisoformat(t["updated_at"]) for t in listed}[task["id"]] == day(7)


async def test_it_covers_the_projects_of_the_list_in_its_order(client, world):
    owner, member, outsider = world.user("member"), world.user(), world.user()
    admin = world.user("admin")
    mine = [world.project(owner) for _ in range(3)]
    archived = world.project(owner, is_archived=True)
    world.member(mine[1], member)
    for user, params in [
        (owner, {}),
        (owner, {"include_archived": True}),
        (member, {}),
        (outsider, {}),
        # The list holds an admin's own projects only, although every project opens for them
        (admin, {}),
    ]:
        listed = [project["id"] for project in await data(client, user, "projects", **params)]
        assert list(await overviews(client, user, **params)) == listed
    assert archived["id"] not in await overviews(client, owner)
    assert archived["id"] in await overviews(client, owner, include_archived=True)
    assert list(await overviews(client, member)) == [mine[1]["id"]]
    assert await overviews(client, outsider) == {}


@pytest.fixture(scope="module")
def busy(world):
    """Tasks with jobs, one without, and an archived one, with members of every kind."""
    owner = world.user("member")
    project = world.project(owner)
    first, second = world.task(project), world.task(project)
    # Counts on the task itself hold only as long as it has no jobs
    world.task(project, total_images=100, annotated_images=50)
    hidden = world.task(project, is_archived=True)
    jobs = [
        world.job(first, sequence_number=0, total_images=1, annotated_images=1),
        world.job(first, sequence_number=1, total_images=2, annotated_images=0, is_archived=True),
        world.job(second, sequence_number=0, total_images=4, annotated_images=2),
        world.job(hidden, sequence_number=0, total_images=1000, annotated_images=1000),
    ]
    people = {name: world.user() for name in ("free", "by_task", "by_job", "by_both")}
    world.member(project, people["free"], "viewer")
    world.member(project, people["by_task"], allowed_task_ids=[first["id"], hidden["id"]])
    world.member(project, people["by_job"], allowed_job_ids=[jobs[2]["id"], jobs[3]["id"]])
    world.member(
        project,
        people["by_both"],
        allowed_task_ids=[first["id"]],
        allowed_job_ids=[jobs[0]["id"], jobs[2]["id"]],
    )
    return people | {"owner": owner, "project": project}


@pytest.mark.parametrize(
    "who, expected",
    [
        ("owner", (3, 107, 53)),
        ("free", (3, 107, 53)),
        ("by_task", (1, 3, 1)),
        ("by_job", (1, 4, 2)),
        ("by_both", (1, 3, 1)),
    ],
)
async def test_the_counts_are_those_of_the_task_list(client, busy, who, expected):
    project_id = busy["project"]["id"]
    overview = (await overviews(client, busy[who]))[project_id]
    counts = tuple(overview[key] for key in ("task_count", "total_images", "annotated_images"))
    assert counts == expected
    listed = await data(client, busy[who], f"projects/{project_id}/tasks")
    assert counts == (
        len(listed),
        sum(task["total_images"] for task in listed),
        sum(task["annotated_images"] for task in listed),
    )


@pytest.mark.parametrize("owner_is_member", [True, False])
async def test_at_most_four_people_are_named_and_all_members_counted(
    client, world, owner_is_member
):
    owner = world.user("member")
    project = world.project(owner)
    joined = [world.user() for _ in range(5)]
    for user in joined:
        world.member(project, user)
    if owner_is_member:
        world.member(project, owner, "maintainer")
    overview = (await overviews(client, owner))[project["id"]]
    assert [person["id"] for person in overview["members"]] == [
        str(user["id"]) for user in (owner, *joined[:3])
    ]
    detail = await data(client, owner, f"projects/{project['id']}")
    assert overview["member_count"] == detail["member_count"] == 5 + owner_is_member


async def test_the_number_of_statements_does_not_depend_on_the_number_of_projects(client, world):
    async def statements(count: int) -> int:
        owner, member = world.user("member"), world.user()
        for _ in range(count):
            project = world.project(owner)
            world.label(project)
            job = world.job(world.task(project))
            world.member(project, member, allowed_job_ids=[job["id"]])
        with recorded_statements() as sent:
            assert len(await overviews(client, member)) == count
        return len(sent)

    assert await statements(1) == await statements(20) <= 9
