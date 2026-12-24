"""`GET /projects/{id}/labels/overview`: how often each label is used, what it looks like, and for whom."""

import random
import uuid
from collections import defaultdict

import pytest

from app.models.data_management import project_images, shared_images
from app.repositories import label_overview
from tests.router_support import SQUARE, World, http_client, recorded_statements


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


@pytest.fixture(
    params=[(128, False), (2, False), (128, True), (2, True)],
    ids=["small blocks", "large blocks", "small blocks closed up", "large blocks closed up"],
)
def blocks(request, monkeypatch):
    """With 128 blocks every picture here has its own; with two most labels are in fewer blocks than the examples need. The answers are the same when the gaps between the sequence numbers are closed up first."""
    most, is_closed_up = request.param
    monkeypatch.setattr(label_overview, "MOST_BLOCKS", most)
    if is_closed_up:
        monkeypatch.setattr(label_overview, "FEW_NUMBERS", 0)
        monkeypatch.setattr(label_overview, "MOST_NUMBERS_PER_IMAGE", 0)


def picture(world, project: dict | None = None, name: str | None = None) -> dict:
    folder = uuid.uuid4().hex
    name = name or f"{folder}.jpg"
    row = world.insert(
        shared_images, file_path=f"{folder}/{name}", filename=name, width=1000, height=500
    )
    if project:
        world.insert(project_images, project_id=project["id"], shared_image_id=row["id"])
    return row


def frame(world, job: dict, sequence: int, shared: dict | None) -> dict:
    return world.image(
        job, sequence_number=sequence, shared_image_id=shared and shared["id"], is_annotated=True
    )


def box(world, image, label, size: float, **extra):
    """A box that covers `size` of the picture."""
    corners = {"x_min": 0.0, "y_min": 0.0, "x_max": size, "y_max": 1.0}
    return world.box(image, label, **(corners | extra))


def outline(world, image, label, size: float, polygon=SQUARE, **extra):
    corners = {"bbox_x_min": 0.0, "bbox_y_min": 0.0, "bbox_x_max": size, "bbox_y_max": 1.0}
    return world.polygon(image, label, polygon=polygon, **(corners | extra))


async def ask(client, user: dict, project: dict, **params) -> list[dict]:
    response = await client.get(
        f"/api/v1/projects/{project['id']}/labels/overview", params=params, headers=user["headers"]
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


def names(overview: dict) -> list[str]:
    return [example["picture"]["filename"] for example in overview["examples"]]


# ---------------------------------------------------------------------------
# What it holds
# ---------------------------------------------------------------------------
async def test_the_whole_answer(client, world, blocks):
    owner = world.user("member")
    project = world.project(owner)
    zebra, ant, unused = (world.label(project, name) for name in ("zebra", "ant", "bee"))
    job = world.job(world.task(project))
    first, second = picture(world, project, "a b#1.jpg"), picture(world, project)
    folder = first["file_path"].split("/")[0]
    on_first, on_second = frame(world, job, 0, first), frame(world, job, 1, second)
    box(world, on_first, zebra, 0.123456)
    box(world, on_first, zebra, 0.05)
    outline(world, on_second, zebra, 0.4, polygon=[[0, 0], [0.4, 0.123456], [0.2, 1]])
    box(world, on_second, ant, 0.3)

    found = await ask(client, owner, project)

    assert [overview["label_id"] for overview in found] == [
        str(label["id"]) for label in (ant, unused, zebra)
    ]
    size = {"width": 1000, "height": 500}
    assert found[1] == {
        "label_id": str(unused["id"]),
        "image_count": 0,
        "annotation_count": 0,
        "examples": [],
    }
    assert found[2] == {
        "label_id": str(zebra["id"]),
        "image_count": 2,
        "annotation_count": 3,
        "examples": [
            {
                "picture": {
                    "id": str(second["id"]),
                    "filename": second["filename"],
                    "thumbnail_url": f"/api/v1/share/thumbnail/{second['file_path']}",
                }
                | size,
                "box": {"x_min": 0, "y_min": 0, "x_max": 0.4, "y_max": 1},
                "points": [[0, 0], [0.4, 0.1235], [0.2, 1]],
            },
            {
                "picture": {
                    "id": str(first["id"]),
                    "filename": "a b#1.jpg",
                    "thumbnail_url": f"/api/v1/share/thumbnail/{folder}/a%20b%231.jpg",
                }
                | size,
                "box": {"x_min": 0, "y_min": 0, "x_max": 0.1235, "y_max": 1},
                "points": None,
            },
        ],
    }
    listed = await client.get(f"/api/v1/projects/{project['id']}/labels", headers=owner["headers"])
    assert [label["id"] for label in listed.json()["data"]] == [o["label_id"] for o in found]


async def test_a_project_without_jobs_or_without_labels(client, world):
    owner = world.user("member")
    project = world.project(owner)
    assert await ask(client, owner, project) == []
    label = world.label(project)
    [overview] = await ask(client, owner, project)
    assert overview == {
        "label_id": str(label["id"]),
        "image_count": 0,
        "annotation_count": 0,
        "examples": [],
    }


@pytest.mark.parametrize("examples", [0, 1, 5, 8])
async def test_the_largest_shapes_are_shown_each_on_another_picture(
    client, world, blocks, examples
):
    owner = world.user("member")
    project = world.project(owner)
    label = world.label(project)
    jobs = [world.job(world.task(project)) for _ in range(2)]
    for number in range(10):
        image = frame(world, jobs[number % 2], number, picture(world, project, f"{number}.jpg"))
        # The picture with the higher number has the larger shape, and a smaller one that must not take a place
        box(world, image, label, (number + 1) / 20)
        outline(world, image, label, (number + 1) / 40)
    [overview] = await ask(client, owner, project, examples=examples)
    shown = names(overview)
    assert len(shown) == len(set(shown)) == examples
    assert (overview["image_count"], overview["annotation_count"]) == (10, 20)
    assert all(example["points"] is None for example in overview["examples"])
    assert shown == [f"{number}.jpg" for number in range(9, 9 - examples, -1)]


async def test_a_shape_over_the_whole_picture_is_the_last_choice(client, world, blocks):
    owner = world.user("member")
    project = world.project(owner)
    label = world.label(project)
    job = world.job(world.task(project))
    for sequence, size in enumerate([1.0, 0.01, 0.5]):
        image = frame(world, job, sequence, picture(world, project, f"{size}.jpg"))
        box(world, image, label, size)
    [overview] = await ask(client, owner, project)
    assert names(overview) == ["0.5.jpg", "0.01.jpg", "1.0.jpg"]


async def test_a_picture_in_several_jobs_counts_once(client, world, blocks):
    owner = world.user("member")
    project = world.project(owner)
    label = world.label(project)
    shared = picture(world, project)
    for sequence, size in enumerate([0.1, 0.3, 0.2]):
        image = frame(world, world.job(world.task(project)), sequence, shared)
        box(world, image, label, size)
    [overview] = await ask(client, owner, project)
    assert (overview["image_count"], overview["annotation_count"]) == (1, 3)
    [example] = overview["examples"]
    assert example["box"]["x_max"] == 0.3


@pytest.mark.parametrize(
    "numbers",
    [
        pytest.param([-1, 0, 1], id="negative"),
        pytest.param([1_700_000_000, 1_700_000_060, 1_700_000_120], id="times"),
        pytest.param([0, 1, 2_147_483_647], id="the highest there is"),
    ],
)
async def test_any_sequence_numbers_do(client, world, numbers):
    owner = world.user("member")
    project = world.project(owner)
    label, task = world.label(project), world.task(project)
    for job_number in range(6):
        job = world.job(task, sequence_number=job_number)
        for place, number in enumerate(numbers):
            shared = picture(world, project, f"{job_number}-{place}.jpg")
            size = 0.7 if (job_number, place) == (4, 1) else 0.1
            box(world, frame(world, job, number, shared), label, size)
    [overview] = await ask(client, owner, project)
    assert (overview["image_count"], overview["annotation_count"]) == (18, 18)
    assert names(overview)[0] == "4-1.jpg"
    assert len(set(names(overview))) == len(names(overview)) > 1


async def test_an_image_cannot_be_given_a_negative_place(client, world):
    data = world.reviewable(1)
    url = f"/api/v1/images/{data['images'][0]['id']}"
    for number, status in ((-1, 422), (7, 200)):
        response = await client.patch(
            url, json={"sequence_number": number}, headers=data["owner"]["headers"]
        )
        assert response.status_code == status


async def test_an_image_outside_the_shared_pool_counts_but_is_not_shown(client, world, blocks):
    owner = world.user("member")
    project = world.project(owner)
    label = world.label(project)
    job = world.job(world.task(project))
    for sequence in range(3):
        box(world, frame(world, job, sequence, None), label, 0.5)
    shown = picture(world, project)
    box(world, frame(world, job, 3, shown), label, 0.1)
    [overview] = await ask(client, owner, project)
    assert (overview["image_count"], overview["annotation_count"]) == (4, 4)
    assert names(overview) == [shown["filename"]]


async def test_odd_shapes_do_no_harm(client, world, blocks):
    """Nothing checks what the canvas or a model stores: missing boxes, broken points, coordinates in pixels."""
    owner = world.user("member")
    project = world.project(owner)
    labels = {name: world.label(project, name) for name in ("a", "b", "c", "d", "e")}
    job = world.job(world.task(project))
    images = [frame(world, job, i, picture(world, project)) for i in range(5)]
    no_box = {f"bbox_{side}": None for side in ("x_min", "y_min", "x_max", "y_max")}
    world.polygon(images[0], labels["a"], **no_box)
    outline(world, images[1], labels["b"], 0.5, polygon=None)
    outline(world, images[2], labels["c"], 0.5, polygon=[[0], [], [0.1, 0.2], [0.2, 0.3]])
    box(world, images[3], labels["d"], 1e300)
    box(world, images[3], labels["d"], 0.2, x_min=0.9)
    many = [[i / 1000, i / 1000] for i in range(501)]
    outline(world, images[4], labels["e"], 0.5, polygon=many)

    outline(world, images[0], labels["a"], 0.5, bbox_x_max=None)

    a, b, c, d, e = await ask(client, owner, project)
    assert (a["image_count"], a["annotation_count"], a["examples"]) == (1, 2, [])
    assert b["examples"][0]["points"] is None
    assert c["examples"][0]["points"] is None
    assert (d["annotation_count"], len(d["examples"])) == (2, 1)
    assert 40 <= len(e["examples"][0]["points"]) <= 50


@pytest.mark.parametrize("examples", [-1, 9, "many"])
async def test_the_number_of_examples_is_limited(client, world, examples):
    owner = world.user("member")
    response = await client.get(
        f"/api/v1/projects/{world.project(owner)['id']}/labels/overview",
        params={"examples": examples},
        headers=owner["headers"],
    )
    assert response.status_code == 422


async def test_the_counts_are_those_of_explore(client, world, blocks):
    """The page links to Explore with this number, so both have to agree. Another project on the same pictures adds nothing."""
    chance = random.Random(3)
    owner = world.user("member")
    projects = [world.project(owner) for _ in range(2)]
    shared = [picture(world) for _ in range(30)]
    drawn = defaultdict(lambda: defaultdict(list))
    labels = {}
    for project in projects:
        labels[project["id"]] = [world.label(project, f"label {i}") for i in range(6)]
        for row in shared:
            world.insert(project_images, project_id=project["id"], shared_image_id=row["id"])
        for _ in range(3):
            job = world.job(world.task(project))
            for sequence, row in enumerate(chance.sample(shared, 12)):
                image = frame(world, job, sequence * 7, row)
                for _ in range(chance.randrange(4)):
                    label = labels[project["id"]][min(chance.randrange(9), 5)]
                    size = round(chance.uniform(0.01, 0.8), 3)
                    chance.choice([box, outline])(world, image, label, size)
                    drawn[label["id"]][row["filename"]].append(size)
    for project in projects:
        found = await ask(client, owner, project, examples=8)
        for overview, label in zip(found, labels[project["id"]], strict=True):
            on = drawn[label["id"]]
            assert overview["image_count"] == len(on)
            assert overview["annotation_count"] == sum(map(len, on.values()))
            shown = {e["picture"]["filename"]: e["box"]["x_max"] for e in overview["examples"]}
            assert len(shown) == len(overview["examples"]) == min(8, len(on))
            assert shown == {name: max(on[name]) for name in shown}
        sidebar = await client.get(
            f"/api/v1/projects/{project['id']}/explore/sidebar", headers=owner["headers"]
        )
        assert {label["id"]: label["count"] for label in sidebar.json()["data"]["labels"]} == {
            overview["label_id"]: overview["image_count"] for overview in found
        }


# ---------------------------------------------------------------------------
# For whom
# ---------------------------------------------------------------------------
@pytest.fixture(scope="module")
def guarded(world):
    """An open and a closed task, the open one with an open and a closed job. Every job has a picture of its own, and all of them share one, on which the closed ones have drawn the larger shape."""
    owner = world.user("member")
    project = world.project(owner)
    label, closed_label = world.label(project, "a"), world.label(project, "b")
    open_task, closed_task = world.task(project), world.task(project)
    jobs = {
        "open": world.job(open_task, sequence_number=1),
        "closed": world.job(open_task, sequence_number=0),
        "far": world.job(closed_task, sequence_number=0),
    }
    shared = picture(world, project, "shared.jpg")
    for number, (name, job) in enumerate(jobs.items()):
        size = (number + 1) / 10
        own = frame(world, job, 0, picture(world, project, f"{name}.jpg"))
        on_shared = frame(world, job, 1, shared)
        for image in (own, on_shared):
            box(world, image, label, size)
            outline(world, image, label, size / 2)
            if name != "open":
                box(world, image, closed_label, size)
    people = {name: world.user() for name in ("by_task", "by_job", "by_both", "free", "outsider")}
    limits = {
        "by_task": {"allowed_task_ids": [open_task["id"]]},
        "by_job": {"allowed_job_ids": [jobs["open"]["id"]]},
        "by_both": {
            "allowed_task_ids": [open_task["id"]],
            "allowed_job_ids": [jobs["open"]["id"], jobs["far"]["id"]],
        },
        "free": {"allowed_task_ids": [], "allowed_job_ids": []},
    }
    for name, limit in limits.items():
        world.member(project, people[name], "viewer", **limit)
    return people | {"admin": world.user("admin"), "owner": owner, "project": project}


@pytest.mark.parametrize(
    "who, jobs",
    [
        ("owner", ["open", "closed", "far"]),
        ("admin", ["open", "closed", "far"]),
        ("free", ["open", "closed", "far"]),
        ("by_task", ["open", "closed"]),
        ("by_job", ["open"]),
        ("by_both", ["open"]),
    ],
)
async def test_only_jobs_the_caller_may_open_count(client, guarded, blocks, who, jobs):
    label, closed_label = await ask(client, guarded[who], guarded["project"])
    assert label["image_count"] == len(jobs) + 1
    assert label["annotation_count"] == 4 * len(jobs)
    assert set(names(label)) == {"shared.jpg", *(f"{name}.jpg" for name in jobs)}
    size = dict(zip(["open", "closed", "far"], [0.1, 0.2, 0.3]))
    shown = {e["picture"]["filename"]: e["box"]["x_max"] for e in label["examples"]}
    assert shown == {f"{name}.jpg": size[name] for name in jobs} | {
        "shared.jpg": max(size[name] for name in jobs)
    }
    others = len(jobs) - 1
    assert closed_label["annotation_count"] == 2 * others
    assert closed_label["image_count"] == (others + 1 if others else 0)
    assert bool(closed_label["examples"]) == bool(others)


async def test_it_needs_access_to_the_project(client, guarded):
    path = f"/api/v1/projects/{guarded['project']['id']}/labels/overview"
    refused = await client.get(path, headers=guarded["outsider"]["headers"])
    assert refused.status_code == 403
    assert (await client.get(path)).status_code == 401


async def test_a_member_whose_jobs_are_gone_sees_nothing(client, guarded, world):
    left = world.user()
    world.member(guarded["project"], left, "viewer", allowed_job_ids=[2**31 - 1])
    found = await ask(client, left, guarded["project"])
    assert [(o["image_count"], o["annotation_count"], o["examples"]) for o in found] == [
        (0, 0, []),
        (0, 0, []),
    ]


async def test_the_number_of_statements_does_not_depend_on_the_size(client, world, blocks):
    async def statements(count: int) -> int:
        owner = world.user("member")
        project = world.project(owner)
        labels = [world.label(project) for _ in range(count)]
        for _ in range(count):
            job = world.job(world.task(project))
            for sequence in range(3):
                image = frame(world, job, sequence, picture(world, project))
                for label in labels:
                    box(world, image, label, 0.2)
        with recorded_statements() as sent:
            assert len(await ask(client, owner, project)) == count
        return len(sent)

    assert await statements(6) <= await statements(2) <= 9
