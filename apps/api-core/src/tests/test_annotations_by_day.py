"""`GET /projects/activity`: how many annotations the caller and others made on each day."""

import zoneinfo
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from app.models.annotation import image_tags, keypoints
from app.models.job import jobs
from tests.router_support import World, http_client, recorded_statements

URL = "/api/v1/projects/activity"
JAKARTA = "Asia/Jakarta"


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


async def by_day(client, user: dict, **params) -> dict[str, tuple[int, int]]:
    """Mine and others of each day that has any."""
    response = await client.get(URL, params=params, headers=user["headers"])
    assert response.status_code == 200, response.text
    return {
        day["date"]: (day["mine"], day["others"])
        for day in response.json()["data"]
        if day["mine"] or day["others"]
    }


def noon(days_ago: int) -> datetime:
    """The middle of a day in UTC."""
    date = datetime.now(timezone.utc).date() - timedelta(days=days_ago)
    return datetime.combine(date, time(12), timezone.utc)


def day(days_ago: int) -> str:
    return noon(days_ago).date().isoformat()


def workplace(world, owner: dict, **extra) -> dict:
    """A project with an image and a label to annotate with."""
    project = world.project(owner, **extra)
    task = world.task(project)
    job = world.job(task)
    return {
        "project": project,
        "task": task,
        "job": job,
        "image": world.image(job, sequence_number=0),
        "label": world.label(project),
    }


def draw(world, place: dict, user: dict | None, days_ago: int, **extra) -> dict:
    values = {"created_by": user and user["id"], "created_at": noon(days_ago)} | extra
    return world.box(place["image"], place["label"], **values)


async def test_every_day_is_there_with_today_last(client, world):
    user = world.user()
    response = await client.get(URL, headers=user["headers"])
    assert response.status_code == 200
    assert response.json()["data"] == [
        {"date": day(ago), "mine": 0, "others": 0} for ago in range(83, -1, -1)
    ]
    for days in (1, 366):
        response = await client.get(URL, params={"days": days}, headers=user["headers"])
        listed = [entry["date"] for entry in response.json()["data"]]
        assert (len(listed), listed[0], listed[-1]) == (days, day(days - 1), day(0))


async def test_every_kind_counts_for_the_person_who_made_it(client, world):
    owner, member = world.user("member"), world.user()
    place = workplace(world, owner)
    world.member(place["project"], member)
    where = {"image_id": place["image"]["id"], "label_id": place["label"]["id"]}
    draw(world, place, owner, 3)
    draw(world, place, member, 3)
    # Nobody knows whose this is, and the job is assigned to nobody
    draw(world, place, None, 3)
    world.polygon(place["image"], place["label"], created_by=owner["id"], created_at=noon(3))
    world.insert(keypoints, **where, points=[], created_by=owner["id"], created_at=noon(2))
    world.insert(image_tags, **where, created_by=member["id"], created_at=noon(1))
    # Before the period
    draw(world, place, owner, 7)

    assert await by_day(client, owner, days=7) == {day(3): (2, 2), day(2): (1, 0), day(1): (0, 1)}
    assert await by_day(client, member, days=7) == {day(3): (1, 3), day(2): (0, 1), day(1): (1, 0)}


async def test_a_day_begins_at_midnight_in_the_time_zone(client, world):
    owner = world.user("member")
    place = workplace(world, owner)
    before = noon(4).replace(hour=16, minute=59, second=59)
    after = noon(4).replace(hour=17)
    just_before_midnight = noon(4).replace(hour=23, minute=59)
    for moment in (before, after, just_before_midnight):
        draw(world, place, owner, 4, created_at=moment)
    assert await by_day(client, owner) == {day(4): (3, 0)}
    assert await by_day(client, owner, time_zone=JAKARTA) == {day(4): (1, 0), day(3): (2, 0)}
    # Nine and a half hours behind, all year round
    assert await by_day(client, owner, time_zone="Pacific/Marquesas") == {day(4): (3, 0)}


async def test_the_last_day_is_today_in_the_time_zone(client, world):
    user = world.user()
    # 26 hours apart, so these never have the same date
    for name in ("Pacific/Kiritimati", "Etc/GMT+12"):
        response = await client.get(
            URL, params={"days": 2, "time_zone": name}, headers=user["headers"]
        )
        today = datetime.now(ZoneInfo(name)).date()
        assert [entry["date"] for entry in response.json()["data"]] == [
            (today - timedelta(days=1)).isoformat(),
            today.isoformat(),
        ]


async def test_only_what_the_list_of_projects_holds(client, world):
    owner, stranger, admin = world.user("member"), world.user(), world.user("admin")
    place = workplace(world, owner)
    draw(world, place, owner, 1)
    draw(world, workplace(world, owner, is_archived=True), owner, 1)
    archived_task = world.task(place["project"], is_archived=True)
    image = world.image(world.job(archived_task), sequence_number=0)
    draw(world, place | {"image": image}, owner, 1)

    assert await by_day(client, owner) == {day(1): (1, 0)}
    assert await by_day(client, stranger) == {}
    # As in the list, although every project opens for an admin
    assert await by_day(client, admin) == {}
    # What somebody did in a project they have left is closed to them too
    draw(world, place, stranger, 1)
    assert await by_day(client, stranger) == {}
    assert await by_day(client, owner) == {day(1): (1, 1)}


async def test_a_limited_member_gets_only_the_open_tasks_and_jobs(client, world):
    owner = world.user("member")
    place = workplace(world, owner)
    second_job = world.job(place["task"], sequence_number=1)
    other_job = world.job(world.task(place["project"]))
    for days_ago, job in enumerate((place["job"], second_job, other_job), start=1):
        image = world.image(job, sequence_number=1)
        draw(world, place | {"image": image}, owner, days_ago)

    free, by_task, by_job = world.user(), world.user(), world.user()
    world.member(place["project"], free, "viewer")
    world.member(place["project"], by_task, allowed_task_ids=[place["task"]["id"]])
    world.member(place["project"], by_job, "maintainer", allowed_job_ids=[second_job["id"]])
    assert await by_day(client, free) == {day(1): (0, 1), day(2): (0, 1), day(3): (0, 1)}
    assert await by_day(client, by_task) == {day(1): (0, 1), day(2): (0, 1)}
    assert await by_day(client, by_job) == {day(2): (0, 1)}


async def test_imported_annotations_are_left_out(client, world):
    owner = world.user("member")
    place = workplace(world, owner)
    imported = world.image(place["job"], sequence_number=1, created_at=noon(2))
    # An import from CVAT writes the image and its annotations in one transaction
    draw(world, place | {"image": imported}, None, 2)
    draw(world, place, None, 2, source="import")
    assert await by_day(client, owner) == {}
    draw(world, place | {"image": imported}, None, 1)
    assert await by_day(client, owner) == {day(1): (0, 1)}


async def test_one_without_an_author_counts_for_the_assignee_of_its_job(client, world):
    owner, member = world.user("member"), world.user()
    place = workplace(world, owner)
    world.member(place["project"], member)
    job = world.job(place["task"], sequence_number=1, assignee_id=member["id"])
    assigned = place | {"image": world.image(job, sequence_number=0)}
    draw(world, assigned, None, 3)
    draw(world, place, None, 2)
    # The author counts, not the assignee
    draw(world, assigned, owner, 1)
    assert await by_day(client, member) == {day(3): (1, 0), day(2): (0, 1), day(1): (0, 1)}
    assert await by_day(client, owner) == {day(3): (0, 1), day(2): (0, 1), day(1): (1, 0)}


async def test_what_is_saved_through_the_api_counts_today(client, world):
    """The query passes over jobs that have not changed since the first day, so a save has to change its job."""
    owner = world.user("member")
    place = workplace(world, owner)
    world.execute(jobs.update().where(jobs.c.id == place["job"]["id"]).values(updated_at=noon(300)))
    assert await by_day(client, owner) == {}
    response = await client.post(
        f"/api/v1/images/{place['image']['id']}/annotations/detections",
        json={
            "label_id": str(place["label"]["id"]),
            "x_min": 0.1,
            "y_min": 0.1,
            "x_max": 0.2,
            "y_max": 0.2,
        },
        headers=owner["headers"],
    )
    assert response.status_code == 200, response.text
    assert list((await by_day(client, owner)).values()) == [(1, 0)]


@pytest.mark.parametrize(
    "params",
    [
        {"days": 0},
        {"days": 367},
        {"days": "many"},
        {"time_zone": "Mars/Olympus"},
        {"time_zone": "Asia"},
        {"time_zone": ""},
        {"time_zone": "../../etc/passwd"},
    ],
)
async def test_other_values_are_refused(client, world, params):
    response = await client.get(URL, params=params, headers=world.user()["headers"])
    assert response.status_code == 422, response.text


async def test_older_names_of_time_zones_are_known_without_those_of_the_system(client, world):
    """Browsers can still report these, and the image of the container does not have them."""
    zoneinfo.reset_tzpath(to=[])
    ZoneInfo.clear_cache()
    try:
        for name in ("Asia/Calcutta", "Asia/Saigon"):
            assert await by_day(client, world.user(), time_zone=name) == {}
    finally:
        zoneinfo.reset_tzpath()


async def test_it_takes_a_sign_in(client):
    assert (await client.get(URL)).status_code == 401


async def test_the_number_of_statements_does_not_depend_on_the_number_of_projects(client, world):
    async def statements(count: int) -> int:
        owner, member = world.user("member"), world.user()
        for _ in range(count):
            place = workplace(world, owner)
            world.member(place["project"], member, allowed_job_ids=[place["job"]["id"]])
            draw(world, place, owner, 1)
        with recorded_statements() as sent:
            assert await by_day(client, member) == {day(1): (0, count)}
        return len(sent)

    assert await statements(1) == await statements(20) <= 6
