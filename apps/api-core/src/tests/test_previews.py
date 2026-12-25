"""The pictures that lists show of projects, tasks and jobs: which ones, with which shapes, and for whom."""

import uuid

import pytest
from sqlalchemy import insert, update

from app.models.annotation import detections
from app.models.data_management import project_images, shared_images
from app.models.job import jobs
from app.models.project import projects
from app.models.task import tasks
from tests.router_support import World, http_client, recorded_statements

KINDS = ("projects", "tasks", "jobs")


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


def picture(world, *in_pools: dict, name: str | None = None) -> dict:
    name = name or f"{uuid.uuid4().hex}.jpg"
    row = world.insert(
        shared_images, file_path=f"folder/{name}", filename=name, width=1000, height=500
    )
    for project in in_pools:
        world.insert(project_images, project_id=project["id"], shared_image_id=row["id"])
    return row


def frame(world, job: dict, shared: dict, sequence: int = 0, **extra) -> dict:
    """The picture as an image of a job."""
    return world.image(job, shared_image_id=shared["id"], sequence_number=sequence, **extra)


async def ask(client, user: dict, kind: str, *ids: int, **params) -> dict[int, list[dict]]:
    response = await client.get(
        f"/api/v1/{kind}/previews",
        params={"ids": ",".join(map(str, ids)), **params},
        headers=user["headers"],
    )
    assert response.status_code == 200, response.text
    return {int(key): pictures for key, pictures in response.json()["data"].items()}


async def ids_shown(client, user: dict, kind: str, *ids: int, **params) -> dict[int, list[str]]:
    found = await ask(client, user, kind, *ids, **params)
    return {key: [picture["id"] for picture in pictures] for key, pictures in found.items()}


def ids_of(*pictures: dict) -> list[str]:
    return [str(picture["id"]) for picture in pictures]


# ---------------------------------------------------------------------------
# Which pictures
# ---------------------------------------------------------------------------
@pytest.fixture(scope="module")
def shop(world):
    """A project with two tasks. The first has two jobs of three and two pictures, the second has the first picture again and one of its own."""
    owner = world.user("member")
    project = world.project(owner)
    label = world.label(project, "thing", color="#123456")
    first, second = world.task(project), world.task(project)
    jobs_ = [
        world.job(first, sequence_number=0),
        world.job(first, sequence_number=1),
        world.job(second, sequence_number=0),
    ]
    p = [picture(world, project) for _ in range(6)]
    frame(world, jobs_[0], p[0], 0)
    frame(world, jobs_[0], p[1], 1, is_annotated=True)
    frame(world, jobs_[0], p[2], 2)
    frame(world, jobs_[1], p[3], 0)
    drawn = frame(world, jobs_[1], p[4], 1, is_annotated=True)
    world.box(drawn, label)
    world.polygon(drawn, label, confidence=0.25, source="model:x")
    frame(world, jobs_[2], p[0], 0, is_annotated=True)
    frame(world, jobs_[2], p[5], 1)
    return {
        "owner": owner,
        "project": project,
        "label": label,
        "tasks": [first, second],
        "jobs": jobs_,
        "pictures": p,
    }


async def test_annotated_pictures_come_first_and_then_the_order_of_the_job(client, shop):
    p, (first, second, third) = shop["pictures"], [job["id"] for job in shop["jobs"]]
    assert await ids_shown(client, shop["owner"], "jobs", third, first, second) == {
        first: ids_of(p[1], p[0], p[2]),
        second: ids_of(p[4], p[3]),
        third: ids_of(p[0], p[5]),
    }


async def test_a_task_shows_pictures_of_all_its_jobs(client, shop):
    p, (first, second) = shop["pictures"], [task["id"] for task in shop["tasks"]]
    assert await ids_shown(client, shop["owner"], "tasks", first, second, limit=4) == {
        first: ids_of(p[1], p[4], p[0], p[2]),
        second: ids_of(p[0], p[5]),
    }


async def test_a_project_shows_a_picture_of_several_tasks_once(client, shop):
    p, project = shop["pictures"], shop["project"]["id"]
    everything = ids_of(p[1], p[4], p[0], p[2], p[3], p[5])
    for limit in range(1, 7):
        found = await ids_shown(client, shop["owner"], "projects", project, limit=limit)
        assert found == {project: everything[:limit]}
    assert await ids_shown(client, shop["owner"], "projects", project) == {project: everything[:3]}


async def test_a_picture_that_is_twice_in_a_job_takes_one_place(client, world):
    owner = world.user("member")
    job = world.job(world.task(world.project(owner)))
    twice, other = picture(world), picture(world)
    for sequence, shared in enumerate([twice, twice, twice, other]):
        frame(world, job, shared, sequence)
    assert await ids_shown(client, owner, "jobs", job["id"], limit=2) == {
        job["id"]: ids_of(twice, other)
    }


async def test_a_picture_looks_as_in_explore(client, shop):
    project, drawn = shop["project"]["id"], shop["pictures"][4]
    explored = await client.get(
        f"/api/v1/projects/{project}/explore",
        params={"image_uids": str(drawn["id"])},
        headers=shop["owner"]["headers"],
    )
    explored = explored.json()["data"]["images"][0]
    [shown] = (await ask(client, shop["owner"], "jobs", shop["jobs"][1]["id"], limit=1)).values()
    keys = {"id", "filename", "width", "height", "thumbnail_url", "annotation_summary"}
    assert set(shown[0]) == keys
    summary, there = shown[0]["annotation_summary"], explored["annotation_summary"]
    # Suggestions are for Explore only
    assert there.pop("suggestions") is None
    # The box around the outline is not sent a second time
    there["bboxes"] = [box for box in there["bboxes"] if box["source"] == "manual"]
    assert summary == there
    assert {key: shown[0][key] for key in keys} == {
        key: explored[key] for key in keys - {"annotation_summary"}
    } | {"annotation_summary": there}
    assert shown[0]["thumbnail_url"] == f"/api/v1/share/thumbnail/{drawn['file_path']}"
    assert (summary["detection_count"], summary["segmentation_count"]) == (1, 1)
    assert summary["polygons"][0]["label_color"] == "#123456"
    assert summary["polygons"][0]["label_name"] == "thing"


async def test_a_project_without_jobs_shows_its_pool_in_gallery_order(client, world):
    owner = world.user("member")
    project = world.project(owner)
    late, early = picture(world, project, name="b.jpg"), picture(world, project, name="a.jpg")
    first = ids_of(early, late)
    assert await ids_shown(client, owner, "projects", project["id"]) == {project["id"]: first}

    # Pictures in jobs go before the rest of the pool, and are not repeated
    frame(world, world.job(world.task(project)), late)
    first = ids_of(late, early)
    assert await ids_shown(client, owner, "projects", project["id"]) == {project["id"]: first}


async def test_a_job_image_outside_the_shared_pool_is_left_out(client, world):
    owner = world.user("member")
    job = world.job(world.task(world.project(owner)))
    world.image(job, sequence_number=0, is_annotated=True)
    assert await ask(client, owner, "jobs", job["id"]) == {}
    shared = picture(world)
    frame(world, job, shared, 1)
    assert await ids_shown(client, owner, "jobs", job["id"], limit=1) == {job["id"]: ids_of(shared)}


# ---------------------------------------------------------------------------
# Parameters
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize(
    "params",
    [
        {},
        {"ids": ""},
        {"ids": "a"},
        {"ids": "1,,2"},
        {"ids": "1,"},
        {"ids": "1;2"},
        {"ids": "1.5"},
        {"ids": "0"},
        {"ids": "-1"},
        {"ids": "99999999999999999999"},
        {"ids": str(2**31)},
        {"ids": ",".join(map(str, range(1, 26)))},
        {"ids": "1", "limit": 0},
        {"ids": "1", "limit": 7},
        {"ids": "1", "limit": "many"},
    ],
)
async def test_unusable_parameters_are_refused(client, shop, kind, params):
    response = await client.get(
        f"/api/v1/{kind}/previews", params=params, headers=shop["owner"]["headers"]
    )
    assert response.status_code == 422, response.text
    assert response.json()["success"] is False


@pytest.mark.parametrize("kind", KINDS)
async def test_24_ids_are_answered_in_one_request(client, shop, kind):
    wanted = [shop["project"], *shop["tasks"], *shop["jobs"]]
    known = {"projects": wanted[:1], "tasks": wanted[1:3], "jobs": wanted[3:]}[kind]
    ids = [row["id"] for row in known]
    ids += [2**31 - 1 - i for i in range(24 - len(ids))]
    assert set(await ask(client, shop["owner"], kind, *ids, limit=6)) == {
        row["id"] for row in known
    }


# ---------------------------------------------------------------------------
# For whom
# ---------------------------------------------------------------------------
@pytest.fixture(scope="module")
def guarded(world):
    """An open and a closed task, the open one with an open and a closed job. Every job has a picture of its own, and all of them share one, on which each has drawn something."""
    owner = world.user("member")
    project = world.project(owner)
    label = world.label(project)
    open_task, closed_task = world.task(project), world.task(project)
    jobs_ = {
        "open": world.job(open_task, sequence_number=1),
        "closed": world.job(open_task, sequence_number=0),
        "far": world.job(closed_task, sequence_number=0),
    }
    shared = picture(world, project)
    own = {name: picture(world, project) for name in jobs_}
    for number, (name, job) in enumerate(jobs_.items()):
        frame(world, job, own[name], 0, is_annotated=True)
        on_shared = frame(world, job, shared, 1, is_annotated=True)
        world.box(on_shared, label, x_min=0.0, x_max=(number + 1) / 10)
        world.polygon(on_shared, label, polygon=[[0, 0], [(number + 1) / 10, 0], [0, 1]])

    people = {name: world.user() for name in ("by_task", "by_job", "by_both", "free", "outsider")}
    world.member(project, people["by_task"], "maintainer", allowed_task_ids=[open_task["id"]])
    world.member(project, people["by_job"], "maintainer", allowed_job_ids=[jobs_["open"]["id"]])
    world.member(
        project,
        people["by_both"],
        "maintainer",
        allowed_task_ids=[open_task["id"]],
        allowed_job_ids=[jobs_["open"]["id"], jobs_["far"]["id"]],
    )
    # Empty lists limit nothing, as everywhere else
    world.member(project, people["free"], "viewer", allowed_task_ids=[], allowed_job_ids=[])
    return people | {
        "admin": world.user("admin"),
        "owner": owner,
        "project": project,
        "open_task": open_task,
        "closed_task": closed_task,
        "jobs": jobs_,
        "own": own,
        "shared": shared,
    }


#: The jobs each person may open
OPEN_TO = {
    "owner": {"open", "closed", "far"},
    "admin": {"open", "closed", "far"},
    "free": {"open", "closed", "far"},
    "by_task": {"open", "closed"},
    "by_job": {"open"},
    "by_both": {"open"},
    "outsider": set(),
}


@pytest.mark.parametrize("who", OPEN_TO)
async def test_pictures_come_only_from_jobs_the_caller_may_open(client, guarded, who):
    own, shared, jobs_ = guarded["own"], guarded["shared"], guarded["jobs"]

    def expected(*names: str) -> set[str]:
        names = OPEN_TO[who] & set(names)
        return {*ids_of(*(own[name] for name in names)), *(ids_of(shared) if names else [])}

    ids = [job["id"] for job in jobs_.values()]
    found = await ids_shown(client, guarded[who], "jobs", *ids)
    assert {key: set(shown) for key, shown in found.items()} == {
        jobs_[name]["id"]: expected(name) for name in OPEN_TO[who]
    }

    near, far = guarded["open_task"]["id"], guarded["closed_task"]["id"]
    found = await ids_shown(client, guarded[who], "tasks", near, far, limit=6)
    by_task = {near: expected("open", "closed"), far: expected("far")}
    assert {key: set(shown) for key, shown in found.items()} == {
        key: shown for key, shown in by_task.items() if shown
    }

    project = guarded["project"]["id"]
    found = await ids_shown(client, guarded[who], "projects", project, limit=6)
    everything = expected(*jobs_)
    assert {key: set(shown) for key, shown in found.items()} == (
        {project: everything} if everything else {}
    )


@pytest.mark.parametrize("who", ["by_task", "by_job", "by_both", "free"])
@pytest.mark.parametrize("kind", KINDS)
async def test_shapes_come_only_from_jobs_the_caller_may_open(client, guarded, who, kind):
    """The shared picture is in every job, so an open job must not show what was drawn on it in a closed one."""
    asked = {
        "projects": guarded["project"],
        "tasks": guarded["open_task"],
        "jobs": guarded["jobs"]["open"],
    }
    [pictures] = (await ask(client, guarded[who], kind, asked[kind]["id"], limit=6)).values()
    [shared] = [p for p in pictures if p["id"] == str(guarded["shared"]["id"])]
    summary = shared["annotation_summary"]
    widths = {
        (number + 1) / 10 for number, name in enumerate(guarded["jobs"]) if name in OPEN_TO[who]
    }
    assert {box["x_max"] for box in summary["bboxes"]} == widths
    assert {outline["points"][1][0] for outline in summary["polygons"]} == widths
    counts = summary["detection_count"], summary["segmentation_count"]
    assert counts == (len(widths), len(widths))


@pytest.mark.parametrize("kind", KINDS)
async def test_a_closed_id_answers_like_one_that_does_not_exist(client, guarded, kind):
    asked = {
        "projects": guarded["project"],
        "tasks": guarded["closed_task"],
        "jobs": guarded["jobs"]["far"],
    }
    who = "outsider" if kind == "projects" else "by_job"
    answers = []
    for wanted in (asked[kind]["id"], 2**31 - 1):
        response = await client.get(
            f"/api/v1/{kind}/previews", params={"ids": wanted}, headers=guarded[who]["headers"]
        )
        answers.append((response.status_code, response.json()))
    assert answers[0] == answers[1]


async def test_a_limited_member_gets_nothing_from_the_pool(client, world):
    """Explore is closed to them for the same reason: the pool holds the pictures of every task."""
    owner = world.user("member")
    project = world.project(owner)
    picture(world, project)
    task = world.task(project)
    limited = world.user()
    world.member(project, limited, "maintainer", allowed_task_ids=[task["id"]])
    assert await ask(client, limited, "projects", project["id"], limit=6) == {}
    assert set(await ask(client, owner, "projects", project["id"], limit=6)) == {project["id"]}


async def test_what_the_lists_hide_as_archived_is_left_out(client, world):
    owner = world.user("member")
    project = world.project(owner)
    task = world.task(project)
    job = world.job(task)
    # Not in the pool, so that the project has it only through the job
    frame(world, job, picture(world))
    ids = {"projects": project["id"], "tasks": task["id"], "jobs": job["id"]}

    async def shown() -> set[str]:
        return {kind for kind, wanted in ids.items() if await ask(client, owner, kind, wanted)}

    def archive(table, row, value=True):
        world.execute(update(table).where(table.c.id == row["id"]).values(is_archived=value))

    assert await shown() == set(KINDS)
    for table, row, left in [
        # The tasks of an archived project are still listed, and so are the jobs of an archived task
        (projects, project, {"tasks", "jobs"}),
        (tasks, task, {"jobs"}),
        (jobs, job, set()),
    ]:
        archive(table, row)
        assert await shown() == left, table.name
        archive(table, row, False)

    picture(world, project)
    archive(projects, project)
    assert await ask(client, owner, "projects", project["id"]) == {}


# ---------------------------------------------------------------------------
# Shapes
# ---------------------------------------------------------------------------
async def test_another_project_on_the_same_picture_adds_nothing(client, world):
    shared = picture(world)
    sides = []
    for boxes in (1, 3):
        owner = world.user("member")
        project = world.project(owner)
        label = world.label(project, f"label {boxes}")
        job = world.job(world.task(project))
        on_shared = frame(world, job, shared, is_annotated=True)
        for _ in range(boxes):
            world.box(on_shared, label)
        sides.append((boxes, owner, {"projects": project, "tasks": None, "jobs": job}))
    for boxes, owner, asked in sides:
        for kind in ("projects", "jobs"):
            [[shown]] = (await ask(client, owner, kind, asked[kind]["id"])).values()
            summary = shown["annotation_summary"]
            assert summary["detection_count"] == len(summary["bboxes"]) == boxes
            assert {box["label_name"] for box in summary["bboxes"]} == {f"label {boxes}"}


@pytest.fixture
def crowded(world):
    """A picture with 50 boxes and 50 outlines whose sizes alternate, the largest first in neither table."""
    owner = world.user("member")
    project = world.project(owner)
    label = world.label(project)
    job = world.job(world.task(project))
    on_picture = frame(world, job, picture(world), is_annotated=True)
    for i in range(50):
        width = (2 * i + 1) / 123
        world.box(on_picture, label, x_min=0, y_min=0, x_max=width, y_max=1)
        width = (2 * i + 2) / 123
        world.polygon(
            on_picture,
            label,
            polygon=[[0, 0], [width, 0], [width, 1], [0, 1]],
            bbox_x_min=0,
            bbox_y_min=0,
            bbox_x_max=width,
            bbox_y_max=1,
        )
    return owner, job, on_picture, label


async def test_the_60_largest_shapes_are_sent_and_all_are_counted(client, crowded):
    owner, job, *_ = crowded
    [[shown]] = (await ask(client, owner, "jobs", job["id"])).values()
    summary = shown["annotation_summary"]
    assert (summary["detection_count"], summary["segmentation_count"]) == (50, 50)
    widths = [box["x_max"] for box in summary["bboxes"]]
    widths += [outline["points"][1][0] for outline in summary["polygons"]]
    assert sorted(widths) == pytest.approx([i / 123 for i in range(41, 101)], abs=1e-4)
    assert (len(summary["bboxes"]), len(summary["polygons"])) == (30, 30)
    assert summary["bboxes_truncated"] and summary["polygons_truncated"]


@pytest.mark.parametrize("count, is_cut", [(60, False), (61, True)])
async def test_a_picture_says_whether_shapes_were_left_out(client, world, count, is_cut):
    owner = world.user("member")
    project = world.project(owner)
    job, label = world.job(world.task(project)), world.label(project)
    on_picture = frame(world, job, picture(world))
    for _ in range(count):
        world.box(on_picture, label)
    [[shown]] = (await ask(client, owner, "jobs", job["id"])).values()
    summary = shown["annotation_summary"]
    assert (summary["detection_count"], len(summary["bboxes"])) == (count, 60)
    assert (summary["bboxes_truncated"], summary["polygons_truncated"]) == (is_cut, is_cut)


async def test_a_long_outline_is_thinned(client, world, crowded):
    owner, job, on_picture, label = crowded
    long = [[i / 1000, i / 999] for i in range(1000)]
    extent = {"bbox_x_min": 0, "bbox_y_min": 0, "bbox_x_max": 1, "bbox_y_max": 1}
    world.polygon(on_picture, label, polygon=long, **extent)
    [[shown]] = (await ask(client, owner, "jobs", job["id"])).values()
    points = shown["annotation_summary"]["polygons"][0]["points"]
    assert 50 <= len(points) < 100
    assert all(value == round(value, 4) for point in points for value in point)


async def test_an_outline_that_cannot_be_drawn_does_not_break_the_list(client, world):
    owner = world.user("member")
    project = world.project(owner)
    label = world.label(project)
    job = world.job(world.task(project))
    on_picture = frame(world, job, picture(world), is_annotated=True)
    # None becomes a JSON null in the column
    world.polygon(on_picture, label, polygon=None)
    for outline in ([], [[0.5]]):
        world.polygon(on_picture, label, polygon=outline, bbox_x_min=None)
    [[shown]] = (await ask(client, owner, "jobs", job["id"])).values()
    summary = shown["annotation_summary"]
    assert summary["segmentation_count"] == 3
    assert summary["polygons"] is None
    assert [box["x_max"] for box in summary["bboxes"]] == [0.5]


# ---------------------------------------------------------------------------
# Cost
# ---------------------------------------------------------------------------
async def test_the_work_grows_with_the_projects_and_not_with_the_jobs(client, world):
    owner = world.user("member")
    project = world.project(owner)
    label = world.label(project)
    task = world.task(project)
    made = [world.job(task, sequence_number=i) for i in range(24)]
    with world.engine.begin() as conn:
        for job in made:
            on_picture = frame(world, job, picture(world), is_annotated=True)
            conn.execute(
                insert(detections).values(
                    image_id=on_picture["id"],
                    label_id=label["id"],
                    x_min=0,
                    y_min=0,
                    x_max=1,
                    y_max=1,
                )
            )

    async def statements(*ids: int) -> int:
        with recorded_statements() as sent:
            assert len(await ask(client, owner, "jobs", *ids)) == len(ids)
        return len(sent)

    ids = [job["id"] for job in made]
    assert await statements(ids[0]) == await statements(*ids) <= 8
