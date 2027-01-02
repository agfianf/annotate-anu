"""`/projects/{id}/overview/jobs`, `/people`, `/objects-by-day` and `/pace`: who worked where, and how far the images are."""

from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import delete

from app.dependencies.rbac import LIMITED_ACCESS
from app.models.activity import annotation_work
from app.models.annotation import detections, image_tags, keypoints
from app.models.job import jobs
from tests.router_support import World, http_client, parse_time, recorded_statements

UTC = ZoneInfo("UTC")
JAKARTA = "Asia/Jakarta"
MODEL = "model:sam3"


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


@pytest.fixture
def team(world):
    """The team of `World.team` with a job to annotate in."""
    team = world.team()
    team["task"] = world.task(team["project"], name="Night drive")
    team["job"] = world.job(team["task"], updated_at=datetime.now(timezone.utc))
    # Old, so that no annotation of a test is as old as its image
    team["image"] = world.image(team["job"], sequence_number=0, created_at=noon(900))
    team["label"] = world.label(team["project"])
    return team


async def ask(client, team: dict, who: str, path: str, status: int = 200, **params):
    response = await client.get(
        f"/api/v1/projects/{team['project']['id']}/overview/{path}",
        params=params,
        headers=team[who]["headers"],
    )
    assert response.status_code == status, response.text
    return response.json()["data"] if status == 200 else response.json()["message"]


def noon(days_ago: int) -> datetime:
    date = datetime.now(timezone.utc).date() - timedelta(days=days_ago)
    return datetime.combine(date, time(12), timezone.utc)


def draw(world, team: dict, who: str | None, moment: datetime, image=None, **extra) -> dict:
    values = {"created_by": team[who]["id"] if who else None, "created_at": moment} | extra
    return world.box(image or team["image"], team["label"], **values)


def work(world, team: dict, who: str | None, minutes_ago: float, job: dict | None = None) -> str:
    """Somebody saved annotations in a job. Gives back when, as the answers write it."""
    last_at = datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)
    period = last_at.replace(minute=last_at.minute // 15 * 15, second=0, microsecond=0)
    world.insert(
        annotation_work,
        project_id=team["project"]["id"],
        job_id=(job or team["job"])["id"],
        user_id=team[who]["id"] if who else None,
        period=period,
        created=1,
        last_at=last_at,
    )
    return last_at


def person(user: dict) -> dict:
    return {"id": str(user["id"]), "name": user["full_name"]}


# ---------------------------------------------------------------- jobs


async def test_the_whole_answer_about_jobs(client, world):
    team = world.team()
    project, worker = team["project"], team["annotator"]
    nameless = world.user(full_name="")
    first = world.task(project, name="First", created_at=noon(2))
    second = world.task(project, name="Second", created_at=noon(1))
    empty = world.task(project, name="Empty", created_at=noon(3))
    later = world.job(
        first, sequence_number=1, total_images=5, annotated_images=5, assignee_id=nameless["id"]
    )
    returned = world.job(
        first,
        sequence_number=0,
        total_images=50,
        annotated_images=20,
        status="rejected",
        rejection_reason="Two boxes",
        assignee_id=worker["id"],
        completed_at=noon(1),
        updated_at=noon(0),
    )
    quiet = world.job(second, total_images=7)
    world.job(second, sequence_number=1, is_archived=True)
    world.job(world.task(project, is_archived=True))
    world.job(world.task(world.project(team["owner"])))
    work(world, team, "annotator", 90, returned)
    worked_at = work(world, team, "maintainer", 30, returned)
    work(world, team, None, 30, later)

    for who in ("admin", "owner", "maintainer", "annotator", "viewer"):
        found = (await ask(client, team, who, "jobs"))["tasks"]
        assert [(task["id"], task["name"]) for task in found] == [
            (second["id"], "Second"),
            (first["id"], "First"),
            (empty["id"], "Empty"),
        ]
        assert [[job["id"] for job in task["jobs"]] for task in found] == [
            [quiet["id"]],
            [returned["id"], later["id"]],
            [],
        ]
        assert (found[1]["total_images"], found[1]["annotated_images"]) == (55, 25)
        answer = found[1]["jobs"][0]
        for name, moment in (
            ("completed_at", noon(1)),
            ("updated_at", noon(0)),
            ("worked_at", worked_at),
        ):
            assert parse_time(answer.pop(name)) == moment
        assert answer == {
            "id": returned["id"],
            "number": returned["id"],
            "status": "rejected",
            "total_images": 50,
            "annotated_images": 20,
            "assignee": person(worker),
            "rejection_reason": "Two boxes",
            "worked_by": person(team["maintainer"]),
        }
        assert found[1]["jobs"][1]["assignee"] == {
            "id": str(nameless["id"]),
            "name": nameless["username"],
        }
        # The account of who worked in it is gone
        assert found[1]["jobs"][1]["worked_at"]
        assert found[1]["jobs"][1]["worked_by"] is None
        nobody = found[0]["jobs"][0]
        assert (nobody["worked_at"], nobody["worked_by"], nobody["assignee"]) == (None, None, None)
    await ask(client, team, "outsider", "jobs", 403)


async def test_a_limited_member_gets_only_the_open_jobs(client, world, team):
    project, task = team["project"], team["task"]
    second = world.job(task, sequence_number=1)
    closed = world.task(project)
    world.job(closed)
    empty = world.task(project)
    for name, limits in (
        ("by_task", {"allowed_task_ids": [task["id"], empty["id"]]}),
        ("by_job", {"allowed_job_ids": [second["id"]]}),
        ("by_both", {"allowed_task_ids": [closed["id"]], "allowed_job_ids": [second["id"]]}),
        ("free", {"allowed_task_ids": [], "allowed_job_ids": []}),
    ):
        team[name] = world.user()
        world.member(project, team[name], "maintainer", **limits)

    async def seen(who: str) -> dict:
        found = (await ask(client, team, who, "jobs"))["tasks"]
        return {task["id"]: [job["id"] for job in task["jobs"]] for task in found}

    both = [team["job"]["id"], second["id"]]
    assert await seen("by_task") == {task["id"]: both, empty["id"]: []}
    assert await seen("by_job") == {task["id"]: [second["id"]]}
    assert await seen("by_both") == {}
    assert await seen("free") == await seen("owner")
    for who in ("by_task", "by_job", "by_both"):
        for path in ("people", "objects-by-day", "pace"):
            assert await ask(client, team, who, path, 403) == LIMITED_ACCESS


async def test_the_number_of_statements_does_not_depend_on_the_amount(client, world):
    async def statements(path: str, count: int) -> int:
        team = world.team()
        for _ in range(count):
            member = world.user()
            world.member(team["project"], member)
            job = world.job(world.task(team["project"]), assignee_id=member["id"])
            team["member"], team["label"] = member, world.label(team["project"])
            work(world, team, "member", 5, job)
            draw(world, team, "member", noon(0), world.image(job, sequence_number=0))
        with recorded_statements() as sent:
            await ask(client, team, "maintainer", path)
        return len(sent)

    for path, most in (("jobs", 8), ("people", 8), ("objects-by-day", 5), ("pace", 4)):
        assert await statements(path, 1) == await statements(path, 12) <= most, path


# ---------------------------------------------------------------- people


async def test_the_whole_answer_about_people(client, world, team):
    draw(world, team, "annotator", noon(1))
    draw(world, team, "annotator", noon(0))
    draw(world, team, "annotator", noon(0))
    draw(world, team, "maintainer", noon(2))
    draw(world, team, "maintainer", noon(3))
    draw(world, team, "outsider", noon(0))
    other = world.job(world.task(team["project"], name="Rain"))
    now = work(world, team, "annotator", 9, other)
    work(world, team, "annotator", 40)
    earlier = work(world, team, "viewer", 11)
    # Work in another project is none of this one
    elsewhere = world.project(team["owner"])
    world.insert(
        annotation_work,
        project_id=elsewhere["id"],
        job_id=world.job(world.task(elsewhere))["id"],
        user_id=team["owner"]["id"],
        period=noon(0),
    )

    found = (await ask(client, team, "maintainer", "people", days=3))["people"]
    assert [parse_time(one["last_at"]) for one in found[:3] if one["last_at"]] == [now, earlier]
    for one in found:
        one.pop("last_at")
    nothing = {"is_me": False, "is_now": False, "last_job": None, "days": [0, 0, 0]}
    assert found == [
        person(team["annotator"])
        | {
            "role": "annotator",
            "is_me": False,
            "is_now": True,
            "last_job": {
                "id": other["id"],
                "number": other["id"],
                "task_id": other["task_id"],
                "task_name": "Rain",
            },
            "days": [0, 1, 2],
        },
        person(team["maintainer"])
        | nothing
        | {"role": "maintainer", "is_me": True, "days": [1, 0, 0]},
        # Did nothing that counts in these days, but worked last
        person(team["viewer"])
        | nothing
        | {
            "role": "viewer",
            "last_job": {
                "id": team["job"]["id"],
                "number": team["job"]["id"],
                "task_id": team["task"]["id"],
                "task_name": "Night drive",
            },
        },
        # Owns the project without being a member
        person(team["owner"]) | nothing | {"role": "owner"},
    ]
    assert len((await ask(client, team, "owner", "people"))["people"][0]["days"]) == 14


async def test_an_owner_who_is_a_member_is_there_once(client, world):
    owner = world.user("member")
    project = world.project(owner)
    world.member(project, owner, "maintainer")
    team = {"project": project, "owner": owner}
    [found] = (await ask(client, team, "owner", "people"))["people"]
    assert (found["id"], found["role"], found["is_me"]) == (str(owner["id"]), "owner", True)


@pytest.mark.parametrize("who", ["annotator", "viewer", "outsider"])
async def test_what_each_person_did_is_for_maintainers(client, team, who):
    await ask(client, team, who, "people", 403)


async def test_work_in_a_deleted_job_is_gone(client, world, team):
    work(world, team, "annotator", 1)
    world.execute(delete(jobs).where(jobs.c.id == team["job"]["id"]))
    for one in (await ask(client, team, "admin", "people"))["people"]:
        assert (one["is_now"], one["last_at"], one["last_job"]) == (False, None, None)


# ---------------------------------------------------------------- objects by day


async def by_day(client, team: dict, who: str, **params) -> tuple[list[int], list[int]]:
    found = await ask(client, team, who, "objects-by-day", **params)
    return found["mine"], found["all"]


async def test_objects_are_counted_for_the_caller_and_for_everybody(client, world, team):
    where = {"image_id": team["image"]["id"], "label_id": team["label"]["id"]}
    own = {"created_by": team["annotator"]["id"]}
    draw(world, team, "annotator", noon(0))
    world.polygon(team["image"], team["label"], created_at=noon(0), **own)
    world.insert(keypoints, **where, points=[], created_at=noon(1), **own)
    world.insert(image_tags, **where, created_at=noon(1), **own)
    draw(world, team, "maintainer", noon(1))
    # Accepted by a person
    draw(world, team, "maintainer", noon(2), source=MODEL)
    # Before the first day
    draw(world, team, "annotator", noon(4))

    assert await by_day(client, team, "annotator", days=4) == ([0, 0, 2, 2], [0, 1, 3, 2])
    assert await by_day(client, team, "maintainer", days=4) == ([0, 1, 1, 0], [0, 1, 3, 2])
    for who in ("admin", "owner", "viewer"):
        assert await by_day(client, team, who, days=4) == ([0] * 4, [0, 1, 3, 2])
    found = await ask(client, team, "viewer", "objects-by-day", days=2)
    assert found["days"] == [noon(1).date().isoformat(), noon(0).date().isoformat()]
    await ask(client, team, "outsider", "objects-by-day", 403)


async def test_imported_and_server_made_objects_are_nobodys_work(client, world, team):
    imported = world.image(team["job"], sequence_number=1, created_at=noon(1))
    draw(world, team, "annotator", noon(1), source="import")
    draw(world, team, "annotator", noon(1), image=imported)
    draw(world, team, None, noon(1), source=MODEL)
    assert await by_day(client, team, "annotator", days=3) == ([0, 0, 0], [0, 0, 0])
    # Older than the column with the author: a person drew it, and not necessarily who has the job
    world.execute(
        jobs.update()
        .where(jobs.c.id == team["job"]["id"])
        .values(assignee_id=team["annotator"]["id"])
    )
    draw(world, team, None, noon(1))
    assert await by_day(client, team, "annotator", days=3) == ([0, 0, 0], [0, 1, 0])
    for one in (await ask(client, team, "owner", "people", days=3))["people"]:
        assert one["days"] == [0, 0, 0]


async def test_archived_tasks_and_other_projects_are_left_out(client, world, team):
    archived = world.job(world.task(team["project"], is_archived=True))
    elsewhere = world.job(world.task(world.project(team["owner"])))
    for job in (archived, elsewhere):
        image = world.image(job, sequence_number=0, created_at=noon(900))
        draw(world, team, "owner", noon(0), image=image)
    assert await by_day(client, team, "owner", days=1) == ([0], [0])
    pace = await ask(client, team, "owner", "pace", weeks=1)
    assert (pace["total_images"], pace["annotated_images"]) == (1, 0)


async def test_a_day_begins_at_midnight_in_the_time_zone(client, world, team):
    for hour in (16, 17):
        draw(world, team, "owner", noon(4).replace(hour=hour))
    zone = ZoneInfo(JAKARTA)
    found = await ask(client, team, "owner", "objects-by-day", days=10, time_zone=JAKARTA)
    assert found["days"][-1] == datetime.now(zone).date().isoformat()
    per_day = {day: count for day, count in zip(found["days"], found["mine"]) if count}
    assert per_day == {noon(4).date().isoformat(): 1, noon(3).date().isoformat(): 1}


# ---------------------------------------------------------------- pace


def monday(weeks_ago: int = 0, zone: ZoneInfo = UTC) -> datetime:
    today = datetime.now(zone).date()
    start = today - timedelta(days=today.weekday(), weeks=weeks_ago)
    return datetime.combine(start, time(), zone)


def weeks_of(pace: dict) -> list[tuple[int, int]]:
    return [(week["images"], week["by_people"]) for week in pace["weeks"]]


async def test_an_image_counts_since_its_oldest_annotation(client, world, team):
    def image(at: int, **extra) -> dict:
        values = {"created_at": noon(900), "sequence_number": at} | extra
        return world.image(team["job"], **values)

    hour = timedelta(hours=1)
    # Long before the first week
    draw(world, team, "owner", noon(800), image(1))
    draw(world, team, "owner", monday(2) + hour, image(2))
    # The later ones change nothing, whatever kind they are
    twice = image(3)
    first = draw(world, team, "owner", monday(1) + hour, twice)
    world.polygon(twice, team["label"], created_at=monday(0))
    # Imported, and then a person went on
    for at, imported in ((4, {"source": "import"}), (5, {})):
        made = monday(1) + hour
        picture = image(at, **({} if imported else {"created_at": made}))
        draw(world, team, None, made, picture, **imported)
        draw(world, team, "owner", monday(0), picture)
    tagged = image(6)
    world.insert(
        image_tags, image_id=tagged["id"], label_id=team["label"]["id"], created_at=monday(0)
    )

    for who in ("admin", "owner", "maintainer", "annotator", "viewer"):
        pace = await ask(client, team, who, "pace", weeks=3)
        assert (pace["total_images"], pace["annotated_images"]) == (7, 6)
        assert weeks_of(pace) == [(2, 1), (5, 1), (6, 1)]
        assert [week["start"] for week in pace["weeks"]] == [
            monday(ago).date().isoformat() for ago in (2, 1, 0)
        ]
    await ask(client, team, "outsider", "pace", 403)

    # Once the first is deleted, the second one is the oldest
    world.execute(delete(detections).where(detections.c.id == first["id"]))
    assert weeks_of(await ask(client, team, "owner", "pace", weeks=3)) == [(2, 1), (4, 0), (6, 2)]


async def test_a_week_begins_on_monday_in_the_time_zone(client, world, team):
    start = monday(1, ZoneInfo(JAKARTA))
    for at, moment in enumerate((start - timedelta(seconds=1), start), start=1):
        image = world.image(team["job"], sequence_number=at, created_at=noon(900))
        draw(world, team, "owner", moment, image)
    pace = await ask(client, team, "owner", "pace", weeks=3, time_zone=JAKARTA)
    assert weeks_of(pace) == [(1, 1), (2, 1), (2, 0)]
    assert pace["weeks"][1]["start"] == start.date().isoformat()


async def test_archived_jobs_count_as_in_their_task(client, world, team):
    archived = world.job(team["task"], sequence_number=1, is_archived=True)
    image = world.image(archived, sequence_number=0, created_at=noon(900))
    draw(world, team, "owner", noon(0), image)
    pace = await ask(client, team, "owner", "pace", weeks=1)
    assert (pace["total_images"], pace["annotated_images"]) == (2, 1)


async def test_the_pace_ends_at_the_counts_of_the_tasks(client, world, team):
    """After real saves, which keep the counts."""
    second = world.image(team["job"], sequence_number=1)
    for image in (team["image"], second, second):
        response = await client.post(
            f"/api/v1/images/{image['id']}/annotations/detections",
            json={"label_id": str(team["label"]["id"])}
            | {"x_min": 0.1, "y_min": 0.1, "x_max": 0.2, "y_max": 0.2},
            headers=team["annotator"]["headers"],
        )
        assert response.status_code == 200, response.text
    [task] = (await ask(client, team, "owner", "jobs"))["tasks"]
    pace = await ask(client, team, "owner", "pace")
    assert task["annotated_images"] == pace["annotated_images"] == 2
    assert weeks_of(pace)[-1] == (2, 2)
    assert (await by_day(client, team, "annotator", days=1)) == ([3], [3])


async def test_an_empty_project(client, world):
    team = world.team()
    assert await ask(client, team, "owner", "jobs") == {"tasks": []}
    assert await by_day(client, team, "owner", days=2) == ([0, 0], [0, 0])
    assert len((await ask(client, team, "owner", "people"))["people"]) == 4
    pace = await ask(client, team, "owner", "pace", weeks=2)
    assert (pace["total_images"], pace["annotated_images"]) == (0, 0)
    assert weeks_of(pace) == [(0, 0), (0, 0)]


@pytest.mark.parametrize(
    "path, params",
    [
        ("people", {"days": 0}),
        ("people", {"time_zone": "Mars/Olympus"}),
        ("objects-by-day", {"days": 367}),
        ("objects-by-day", {"time_zone": ""}),
        ("pace", {"weeks": 0}),
        ("pace", {"weeks": 105}),
        ("pace", {"time_zone": "Asia"}),
    ],
)
async def test_other_values_are_refused(client, team, path, params):
    await ask(client, team, "owner", path, 422, **params)


async def test_the_longest_periods_cross_a_change_of_the_clock(client, world, team):
    """A day of 23 or 25 hours is one day."""
    zone = ZoneInfo("Europe/Amsterdam")
    today = datetime.now(zone).date()
    for ago in range(366):
        day = today - timedelta(days=ago)
        moment = datetime.combine(day, time(0, 30), zone)
        if moment > datetime.now(zone):
            continue
        draw(world, team, "owner", moment)
    found = await ask(
        client, team, "owner", "objects-by-day", days=366, time_zone="Europe/Amsterdam"
    )
    assert set(found["mine"][:-1]) == {1}
