"""What needs a look in a project: what is found, who sees it, what happens when things are deleted or a worker dies, and the other figures of the overview."""

import asyncio
import time
import uuid
from datetime import datetime, timedelta, timezone

import numpy as np
import pytest
from sqlalchemy import delete, insert, select, update
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.dependencies.rbac import LIMITED_ACCESS
from app.models.annotation import detections, image_tags, segmentations
from app.models.data_management import shared_images
from app.models.dataset_version import dataset_versions
from app.models.image import images
from app.models.image_quality import image_quality_metrics
from app.models.job import jobs
from app.models.overview import look_findings, look_runs
from app.models.prediction import prediction_runs, predictions
from app.models.project import labels
from app.models.task import tasks
from app.repositories.dataset_version import DatasetVersionRepository
from app.repositories.project_look import LookRepository
from app.schemas.image_set import SetCreate
from app.services import project_look
from app.services.dataset_version_worker import work
from app.services.project_look import look_at, surplus
from app.services.project_objects import steps
from app.tasks.dataset_version import work_on_version
from app.tasks.main import celery_app
from app.tasks.project_look import look_at_project
from tests.router_support import World, error, http_client

KINDS = ["twice", "large", "speck", "unsure", "empty", "bad_image"]
NOW = datetime.now(timezone.utc)


def box(left, top, right, bottom, **extra) -> dict:
    return {"x_min": left, "y_min": top, "x_max": right, "y_max": bottom, **extra}


def outline(left, top, right, bottom, **extra) -> dict:
    """Arguments for `World.polygon`: an upright rectangle."""
    return {
        "polygon": [[left, top], [right, top], [right, bottom], [left, bottom]],
        **{f"bbox_{name}": value for name, value in box(left, top, right, bottom).items()},
        **extra,
    }


class Site:
    """A project with a task of two jobs. The annotator has the first one."""

    def __init__(self, client, db_engine, engine, queue):
        self.client, self.world, self.engine, self.queue = client, World(db_engine), engine, queue
        self.team = self.world.team()
        self.project = self.team["project"]
        self.car = self.world.label(self.project, "Car", color="#0000ff")
        self.van = self.world.label(self.project, "Van", color="#ff0000")
        self.task = self.world.task(self.project, name="Batch 1")
        self.mine = self.world.job(
            self.task, sequence_number=1, assignee_id=self.team["annotator"]["id"]
        )
        self.other = self.world.job(self.task, sequence_number=2)

    def image(self, job=None, **extra) -> dict:
        job = job or self.mine
        number = self.world.count(images, images.c.job_id == job["id"])
        return self.world.image(job, sequence_number=number, **extra)

    async def ask(self, path="/look", user="maintainer"):
        person = self.team[user] if isinstance(user, str) else user
        url = f"/api/v1/projects/{self.project['id']}/overview{path}"
        return await self.client.get(url, headers=person["headers"])

    async def get(self, path="/look", user="maintainer") -> dict:
        response = await self.ask(path, user)
        assert response.status_code == 200, response.text
        return response.json()["data"]

    async def look(self) -> None:
        """Ask for a look like a visitor, and do the work."""
        if run := self.run():
            self.run(requested_at=run["finished_at"] + timedelta(microseconds=1))
        else:
            await self.get()
        assert await look_at(self.engine, self.project["id"])

    def run(self, **values) -> dict | None:
        """The row of the look, after changing it."""
        mine = look_runs.c.project_id == self.project["id"]
        if values:
            self.world.execute(update(look_runs).where(mine).values(**values))
        rows = self.world.rows(look_runs, mine)
        return rows[0] if rows else None

    def older(self, **how) -> None:
        """Let the last look and everything else be this much older."""
        by = timedelta(**how)
        run = self.run()
        self.run(**{name: run[name] - by for name in run if name.endswith("_at") and run[name]})
        for table in (tasks, jobs, detections, segmentations):
            self.world.execute(update(table).values(updated_at=table.c.updated_at - by))

    async def as_set(self, kind) -> SetCreate:
        """What the web app sends to open these images in Explore."""
        found = await self.get(f"/look/{kind}")
        request = {"job_image_ids": found["job_image_ids"]}
        return SetCreate(name="Look", request=request, matches=found["matches"])

    async def found(self, user="maintainer") -> dict[str, tuple[int, int]]:
        """Objects and images of each kind that has any."""
        look = await self.get(user=user)
        assert [kind["kind"] for kind in look["kinds"]] == KINDS
        return {
            kind["kind"]: (kind["objects"], kind["images"])
            for kind in look["kinds"]
            if kind["images"]
        }

    async def samples(self, kind, user="maintainer") -> list[dict]:
        look = await self.get(user=user)
        return look["kinds"][KINDS.index(kind)]["samples"]


@pytest.fixture
def queue(monkeypatch):
    calls = []
    monkeypatch.setattr(look_at_project, "apply_async", lambda kwargs, **_: calls.append(kwargs))
    return calls


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


@pytest.fixture
async def site(db_engine, engine, queue):
    async for client in http_client(db_engine):
        yield Site(client, db_engine, engine, queue)


# ---------------------------------------------------------------- twice


def places(boxes, turns=None, groups=None) -> list[tuple[int, int]]:
    boxes = np.array(boxes, dtype=float)
    turns = np.zeros(len(boxes)) if turns is None else np.array(turns, dtype=float)
    groups = np.zeros(len(boxes)) if groups is None else np.array(groups)
    return sorted((place, first) for place, first, _ in surplus(boxes, turns, groups))


def test_a_group_of_equal_shapes_has_one_that_stays():
    same, far = [0.1, 0.1, 0.3, 0.3], [0.6, 0.6, 0.8, 0.8]
    assert places([same] * 4) == [(1, 0), (2, 0), (3, 0)]
    assert places([same, far, same, far, far]) == [(2, 0), (3, 1), (4, 1)]
    # Another label or another image is another group
    assert places([same, same, same], groups=[1, 2, 2]) == [(2, 1)]
    assert places([same]) == places(np.zeros((0, 4))) == []


def test_only_shapes_that_are_nearly_the_same_count():
    whole = [0.0, 0.0, 1.0, 1.0]
    assert places([whole, [0.0, 0.0, 1.0, 0.86]]) == [(1, 0)]
    assert places([whole, [0.0, 0.0, 1.0, 0.85]]) == []
    # Without any extent nothing can be said
    assert places([[0.5, 0.5, 0.5, 0.5]] * 3) == []
    # Each lies on the one before, but the last not on the first, so it is no copy of what stays
    row = [[0.0, 0.0, 1.0, 1.0], [0.1, 0.0, 1.1, 1.0], [0.2, 0.0, 1.2, 1.0]]
    row = [[left / 1.5, top, right / 1.5, bottom] for left, top, right, bottom in row]
    assert places(row) == []
    row = [[0.07 * n, 0.0, 1 + 0.07 * n, 1.0] for n in range(3)]
    assert places(row) == [(1, 0)]


def test_a_box_that_is_turned_another_way_is_another_object():
    same = [[0.1, 0.1, 0.3, 0.3]] * 2
    assert places(same, [45, -45]) == []
    assert places(same, [45, 225]) == places(same, [175, -1]) == [(1, 0)]
    # An outline has no such number
    assert places(same, [45, np.nan]) == places(same, [np.nan, np.nan]) == [(1, 0)]


async def test_shapes_drawn_twice_are_found(site):
    image, second = site.image(), site.image(site.other)
    first = site.world.box(image, site.car, **box(0.2, 0.2, 0.6, 0.6), created_at=NOW)
    copy = site.world.polygon(image, site.car, **outline(0.2, 0.2, 0.6, 0.59))
    site.world.execute(
        update(segmentations)
        .where(segmentations.c.id == copy["id"])
        .values(created_at=NOW + timedelta(1))
    )
    # Another label on the same place, and the same label somewhere else
    site.world.box(image, site.van, **box(0.2, 0.2, 0.6, 0.6))
    site.world.box(image, site.car, **box(0.6, 0.6, 0.9, 0.9))
    for _ in range(4):
        site.world.polygon(second, site.van, **outline(0.1, 0.1, 0.4, 0.4))
    await site.look()

    assert await site.found() == {"twice": (4, 2)}
    worst, *rest = await site.samples("twice")
    # The image with most of them first, and every image before the second of one
    assert worst["image_id"] == str(second["id"])
    assert [sample["image_id"] for sample in rest] == [str(image["id"]), *[str(second["id"])] * 2]
    sample = rest[0]
    assert sample["value"] == pytest.approx(0.39 / 0.4)
    assert sample["job"] == {
        "id": site.mine["id"],
        "number": site.mine["id"],
        "task_id": site.task["id"],
        "task_name": "Batch 1",
    }
    assert (sample["width"], sample["height"], sample["detail"]) == (100, 80, None)
    assert sample["shapes"][1]["box"] == pytest.approx([0.2, 0.2, 0.4, 0.4])
    assert sample["shapes"][0]["box"] == pytest.approx([0.2, 0.2, 0.4, 0.39])
    assert sample["shapes"][0]["label_id"] == str(site.car["id"])
    assert (sample["shapes"][0]["label_name"], sample["shapes"][0]["color"]) == ("Car", "#0000ff")

    # Only what is too many is marked, so deleting that leaves one of each
    found = await site.get("/look/twice")
    assert found["job_image_ids"] == [str(second["id"]), str(image["id"])]
    assert found["matches"][str(image["id"])] == [str(copy["id"])]
    assert len(found["matches"][str(second["id"])]) == 3
    assert str(first["id"]) not in str(found["matches"])


async def test_a_turned_box_is_compared_where_it_is_shown(site):
    # A lying box turned by a quarter on an image of 100 x 80 stands
    image = site.image()
    site.world.box(image, site.car, **box(0.3, 0.45, 0.7, 0.55), rotation=90)
    site.world.polygon(image, site.car, **outline(0.46, 0.25, 0.54, 0.75))
    await site.look()
    [sample] = await site.samples("twice")
    for shape in sample["shapes"]:
        assert shape["box"] == pytest.approx([0.46, 0.25, 0.08, 0.5])


async def test_very_many_equal_shapes_are_one_group(site):
    image = site.image()
    rows = [{"image_id": image["id"], "label_id": site.car["id"], **box(0.1, 0.1, 0.5, 0.5)}]
    with site.world.engine.begin() as conn:
        conn.execute(insert(detections), rows * 500)
    await site.look()
    assert await site.found() == {"twice": (499, 1)}
    assert len(await site.samples("twice")) == 5
    assert len((await site.as_set("twice")).matches[image["id"]]) == 499


# ---------------------------------------------------------------- the other kinds


async def test_odd_sizes_are_compared_with_the_same_kind_of_shape_of_the_label(site):
    plain, large_photo = site.image(), site.image(width=1000, height=800)
    for n in range(20):
        # A box covers 0.004 of the image, an outline 20 times as much, which is usual among outlines
        site.world.box(plain, site.car, **box(0.04 * n, 0.1, 0.04 * n + 0.04, 0.2))
        site.world.polygon(plain, site.car, **outline(0.03 * n, 0.5, 0.03 * n + 0.2, 0.9))
    large = site.world.box(plain, site.car, **box(0.5, 0.2, 0.7, 0.45))
    speck = site.world.polygon(plain, site.car, **outline(0.9, 0.9, 0.95, 0.95))
    # Nearly 6 times as large is not enough
    site.world.box(plain, site.car, **box(0.0, 0.3, 0.23, 0.4))
    # 100 times as many pixels, but usual as a part of its image
    site.world.box(large_photo, site.car, **box(0.1, 0.1, 0.14, 0.2))
    # Too few to say what is usual
    for n in range(19):
        size = 0.01 if n else 0.9
        site.world.box(large_photo, site.van, **box(0, 0.02 * n, size, 0.02 * n + size / 10))
    await site.look()

    assert await site.found() == {"large": (1, 1), "speck": (1, 1)}
    [found] = await site.samples("large")
    assert found["value"] == pytest.approx(0.05 / 0.004)
    [found] = await site.samples("speck")
    assert found["value"] == pytest.approx(0.0025 / 0.08, rel=0.01)
    for kind, wrong in (("large", large), ("speck", speck)):
        matches = (await site.get(f"/look/{kind}"))["matches"]
        assert matches == {str(plain["id"]): [str(wrong["id"])]}


async def test_nobody_confirmed_an_unsure_model(site):
    image, good = site.image(), site.image(qc_verdict="good")
    model = {"source": "model:sam3", "confidence": 0.2}
    shapes = [
        site.world.box(image, site.car, **box(0.1 * n, 0, 0.1 * n + 0.05, 0.1), **model)
        for n in range(3)
    ]
    site.world.execute(
        update(detections).where(detections.c.id == shapes[0]["id"]).values(confidence=0.1)
    )
    # A person changed it
    site.world.execute(
        update(detections)
        .where(detections.c.id == shapes[1]["id"])
        .values(updated_at=detections.c.created_at + timedelta(minutes=1))
    )
    site.world.box(image, site.car, **box(0, 0.5, 0.1, 0.6), **model | {"confidence": 0.4})
    site.world.box(image, site.car, **box(0, 0.7, 0.1, 0.8), confidence=0.1)
    site.world.polygon(image, site.car, **model, qc_verdict="good")
    bad = site.world.polygon(image, site.van, **model, qc_verdict="bad")
    site.world.box(good, site.car, **model)
    # Accepted as a suggestion
    run = site.world.insert(
        prediction_runs,
        id=uuid.uuid4(),
        project_id=site.project["id"],
        model_id="sam3",
        model_name="S",
    )
    place = {"image_id": image["id"], "label_id": site.car["id"], **box(0.8, 0.8, 0.9, 0.9)}
    suggested = site.world.insert(predictions, run_id=run["id"], **place, state="accepted")
    site.world.insert(detections, **place, **model, prediction_id=suggested["id"])
    await site.look()

    assert await site.found() == {"unsure": (3, 1)}
    matches = (await site.get("/look/unsure"))["matches"][str(image["id"])]
    assert matches[0] == str(shapes[0]["id"])
    assert set(matches) == {str(shape["id"]) for shape in (shapes[0], shapes[2], bad)}


async def test_empty_images_of_finished_jobs_are_found(site):
    statuses = ("completed", "review", "approved", "in_progress", "rejected")
    for number, status in enumerate(statuses, 3):
        job = site.world.job(site.task, sequence_number=number, status=status)
        bare, tagged, boxed = (site.image(job) for _ in range(3))
        site.world.insert(image_tags, image_id=tagged["id"], label_id=site.car["id"])
        site.world.box(boxed, site.car)
    await site.look()
    assert await site.found() == {"empty": (0, 3)}
    [sample, *_] = await site.samples("empty")
    assert (sample["shapes"], sample["value"], sample["detail"]) == ([], None, None)
    found = await site.get("/look/empty")
    assert len(found["job_image_ids"]) == 3 and found["matches"] == {}
    assert len((await site.as_set("empty")).request.job_image_ids) == 3

    # Somebody draws on one, another job goes back to work
    bare = uuid.UUID(found["job_image_ids"][0])
    site.world.box({"id": bare}, site.car)
    assert await site.found() == {"empty": (0, 2)}
    site.world.execute(
        update(jobs).where(jobs.c.task_id == site.task["id"]).values(status="in_progress")
    )
    assert await site.found() == {}


async def test_bad_images_are_those_of_the_quality_check(site):
    details = {
        "blurred": ["blur", "low_contrast", "duplicate"],
        "dark": ["low_brightness"],
        "bright": ["high_brightness"],
        "duplicate": ["duplicate"],
        None: ["low_contrast"],
    }
    for issues in details.values():
        path = f"{uuid.uuid4()}.jpg"
        shared = site.world.insert(shared_images, file_path=path, filename=path)
        site.world.insert(
            image_quality_metrics, shared_image_id=shared["id"], status="completed", issues=issues
        )
        site.image(shared_image_id=shared["id"])
    # The same picture in another job is another image, but one picture in Explore
    site.image(site.other, shared_image_id=shared["id"])
    site.world.execute(
        update(image_quality_metrics)
        .where(image_quality_metrics.c.shared_image_id == shared["id"])
        .values(issues=["blur"])
    )
    await site.look()
    assert await site.found() == {"bad_image": (0, 6)}
    found = await site.get("/look/bad_image")
    assert (len(found["job_image_ids"]), len(found["shared_image_ids"])) == (6, 5)
    assert len((await site.as_set("bad_image")).request.job_image_ids) == 6
    rows = site.world.rows(look_findings, look_findings.c.project_id == site.project["id"])
    assert sorted(row["detail"] for row in rows) == [
        *("blurred",) * 3,
        "bright",
        "dark",
        "duplicate",
    ]


async def test_archived_work_is_left_out(site):
    closed = site.world.task(site.project, is_archived=True)
    away = site.world.job(site.task, sequence_number=7, is_archived=True)
    for job in (site.world.job(closed), away, site.other):
        image = site.image(job)
        site.world.box(image, site.car)
        site.world.box(image, site.car)
    await site.look()
    assert await site.found() == {"twice": (1, 1)}
    site.world.execute(update(tasks).where(tasks.c.id == site.task["id"]).values(is_archived=True))
    assert await site.found() == {}


# ---------------------------------------------------------------- after the look


async def test_what_was_deleted_or_changed_since_is_over(site):
    image, second = site.image(), site.image()
    for on in (image, second):
        for _ in range(3):
            site.world.box(on, site.car)
    await site.look()
    assert await site.found() == {"twice": (4, 2)}
    rows = site.world.rows(look_findings, look_findings.c.image_id == image["id"])

    # One that was too many, and then the one they all lie on
    site.world.execute(delete(detections).where(detections.c.id == rows[0]["object_id"]))
    assert await site.found() == {"twice": (3, 2)}
    site.world.execute(delete(detections).where(detections.c.id == rows[0]["other_id"]))
    assert await site.found() == {"twice": (2, 1)}
    assert (await site.get("/look/twice"))["job_image_ids"] == [str(second["id"])]

    left = site.world.rows(look_findings, look_findings.c.image_id == second["id"])
    site.world.execute(
        update(detections)
        .where(detections.c.id == left[0]["object_id"])
        .values(label_id=site.van["id"])
    )
    assert await site.found() == {"twice": (1, 1)}

    # Moved, and the job knows. An outline that was only made simpler does not change its job
    later = datetime.now(timezone.utc) + timedelta(seconds=5)
    site.world.execute(
        update(detections).where(detections.c.id == left[1]["object_id"]).values(updated_at=later)
    )
    assert await site.found() == {"twice": (1, 1)}
    site.world.execute(update(jobs).where(jobs.c.id == site.mine["id"]).values(updated_at=later))
    assert await site.found() == {}

    site.world.execute(delete(images).where(images.c.id == second["id"]))
    site.world.execute(delete(labels).where(labels.c.id == site.car["id"]))
    assert site.world.count(look_findings, look_findings.c.project_id == site.project["id"]) == 0
    assert await site.found() == {}


async def test_a_new_look_replaces_the_findings(site):
    image = site.image()
    site.world.box(image, site.car)
    copy = site.world.box(image, site.car)
    await site.look()
    await site.look()
    assert site.world.count(look_findings, look_findings.c.project_id == site.project["id"]) == 1
    site.world.execute(delete(detections).where(detections.c.id == copy["id"]))
    await site.look()
    assert site.world.count(look_findings, look_findings.c.project_id == site.project["id"]) == 0


async def test_samples_come_from_different_images_and_lists_end(site, monkeypatch):
    model = {"source": "model:m"}
    for n in range(7):
        image = site.image()
        for k in range(3):
            place = box(0.3 * k, 0, 0.3 * k + 0.1, 0.1)
            site.world.box(image, site.car, **place, **model, confidence=0.01 * n + 0.001 * k)
    await site.look()
    samples = await site.samples("unsure")
    assert [sample["value"] for sample in samples] == pytest.approx([0, 0.01, 0.02, 0.03, 0.04])
    assert len({sample["image_id"] for sample in samples}) == 5
    monkeypatch.setattr(project_look, "MOST_IMAGES", 2)
    assert (await site.get("/look/unsure"))["job_image_ids"] == [
        sample["image_id"] for sample in samples[:2]
    ]


async def test_the_longest_list_fits_into_a_set(site):
    with site.world.engine.begin() as conn:
        many = [
            {"id": uuid.uuid4(), "job_id": site.mine["id"], "filename": f"{n}.jpg", "width": 10}
            | {"height": 10, "sequence_number": n, "s3_key": f"{n}.jpg"}
            for n in range(project_look.MOST_IMAGES + 1)
        ]
        conn.execute(insert(images), many)
        shape = {"label_id": site.car["id"], **box(0, 0, 1, 1)}
        conn.execute(insert(detections), [{"image_id": row["id"], **shape} for row in many] * 2)
    await site.look()
    most = project_look.MOST_IMAGES
    assert await site.found() == {"twice": (most + 1, most + 1)}
    asked = await site.as_set("twice")
    assert len(asked.request.job_image_ids) == len(asked.matches) == most


# ---------------------------------------------------------------- who sees what


async def test_everybody_sees_what_is_open_to_them(site):
    world = site.world
    third = world.job(world.task(site.project, name="Batch 2"))
    places = {name: site.image(job) for name, job in (("m", site.mine), ("o", site.other))}
    places["t"] = site.image(third)
    for image in places.values():
        world.box(image, site.car)
        world.box(image, site.car)
    await site.look()

    def member(role, **limits):
        user = world.user()
        world.member(site.project, user, role, **limits)
        return user

    by_task = {"allowed_task_ids": [site.task["id"]]}
    limited_annotator = member("annotator", **by_task)
    for job in (site.other, third):
        world.execute(
            update(jobs).where(jobs.c.id == job["id"]).values(assignee_id=limited_annotator["id"])
        )
    expected = [
        *((name, "mot") for name in ("admin", "owner", "maintainer", "viewer")),
        ("annotator", "m"),
        (member("annotator"), ""),
        (limited_annotator, "o"),
        (member("maintainer", **by_task), "mo"),
        (member("viewer", allowed_job_ids=[third["id"]]), "t"),
        (member("maintainer", allowed_job_ids=[site.mine["id"]]), "m"),
    ]
    for user, seen in expected:
        ids = {str(places[name]["id"]) for name in seen}
        assert await site.found(user) == ({"twice": (len(ids),) * 2} if ids else {}), user
        assert {sample["image_id"] for sample in await site.samples("twice", user)} == ids
        found = await site.get("/look/twice", user)
        assert set(found["job_image_ids"]) == set(found["matches"]) == ids

    for path in ("/look", "/look/twice", "/objects", "/versions"):
        assert (await site.ask(path, "outsider")).status_code == 403
        for role in ("viewer", "annotator", "maintainer"):
            assert (await site.ask(path, role)).status_code == 200
    limited = member("maintainer", **by_task)
    for path in ("/objects", "/versions"):
        assert (await site.ask(path, limited)).json() == error(403, LIMITED_ACCESS)
    assert (await site.ask("/look/other")).status_code == 422


# ---------------------------------------------------------------- when it looks


async def test_the_first_visit_asks_for_a_look(site):
    found = await site.get("/look/twice")
    assert found == {"job_image_ids": [], "shared_image_ids": [], "matches": {}}
    assert site.run() is None
    look = await site.get(user="viewer")
    assert (look["state"], look["looked_at"]) == ("never", None)
    assert [kind["kind"] for kind in look["kinds"]] == KINDS
    assert site.queue == [{"project_id": site.project["id"]}]
    await asyncio.gather(*(site.get() for _ in range(5)))
    assert len(site.queue) == 1

    assert await look_at(site.engine, site.project["id"])
    look = await site.get()
    assert look["state"] == "ready" and look["looked_at"]
    # A message that came twice finds nothing to do
    assert not await look_at(site.engine, site.project["id"])


async def test_a_worker_can_run_the_task(site, monkeypatch):
    def engine():
        return create_async_engine(site.engine.url)

    monkeypatch.setattr("app.tasks.project_look.get_async_engine", engine)
    assert look_at_project.name in celery_app.tasks
    await site.get()
    [message] = site.queue
    # A worker has no event loop of its own around a task
    await asyncio.to_thread(look_at_project.run, **message)
    assert (await site.get())["state"] == "ready"


async def test_two_first_visits_at_once_ask_once(site):
    await asyncio.gather(*(site.get() for _ in range(8)))
    assert len(site.queue) == 1


async def test_it_looks_again_when_something_changed(site):
    site.image()
    await site.get()
    await look_at(site.engine, site.project["id"])
    site.queue.clear()

    def touch(table, row):
        site.world.execute(
            update(table)
            .where(table.c.id == row["id"])
            .values(updated_at=datetime.now(timezone.utc))
        )

    # Too soon
    touch(jobs, site.mine)
    assert (await site.get())["state"] == "ready"
    # Nothing changed since. A change right before counts too, because it may have been saved a moment later
    site.older(minutes=5)
    site.run(started_at=site.run()["finished_at"] + timedelta(seconds=30))
    assert (await site.get())["state"] == "ready"
    assert site.queue == []

    touch(jobs, site.mine)
    before = site.run()["finished_at"]
    look = await site.get()
    assert look["state"] == "running"
    assert datetime.fromisoformat(look["looked_at"]) == before
    assert len(site.queue) == 1
    assert (await site.get())["state"] == "running"
    assert len(site.queue) == 1


async def test_a_check_of_the_images_is_a_change_too(site):
    shared = site.world.insert(shared_images, file_path="check/a.jpg", filename="a.jpg")
    site.image(shared_image_id=shared["id"])
    await site.get()
    await look_at(site.engine, site.project["id"])
    site.older(minutes=5)
    site.run(started_at=site.run()["started_at"] + timedelta(seconds=60))
    assert (await site.get())["state"] == "ready"
    site.world.insert(
        image_quality_metrics, shared_image_id=shared["id"], status="completed", issues=["blur"]
    )
    assert (await site.get())["state"] == "running"


async def test_a_look_that_died_is_asked_for_again(site):
    await site.get()
    async with site.engine.begin() as conn:
        # The worker took it and was gone
        assert await LookRepository.start(conn, site.project["id"])
    assert (await site.get())["state"] == "running"
    assert len(site.queue) == 1
    site.older(minutes=9)
    await site.get()
    assert len(site.queue) == 1
    site.older(minutes=2)
    assert (await site.get())["state"] == "running"
    assert len(site.queue) == 2
    await site.get()
    assert len(site.queue) == 2
    assert await look_at(site.engine, site.project["id"])
    assert (await site.get())["state"] == "ready"


async def test_never_two_looks_at_once(site):
    await site.get()
    async with site.engine.connect() as conn:
        assert await LookRepository.take_lock(conn, site.project["id"])
        assert not await look_at(site.engine, site.project["id"])
        assert site.run()["started_at"] is None
        await LookRepository.give_lock_back(conn, site.project["id"])
    assert await look_at(site.engine, site.project["id"])


async def test_a_look_that_failed_keeps_what_was_found_and_is_tried_again(site, monkeypatch):
    image = site.image()
    site.world.box(image, site.car)
    site.world.box(image, site.car)
    await site.look()
    before = site.run()["finished_at"]
    site.queue.clear()

    async def broken(connection, project_id, twice):
        await connection.execute(delete(look_findings))
        raise RuntimeError("secret")

    with monkeypatch.context() as patch:
        patch.setattr(LookRepository, "replace", broken)
        site.run(requested_at=before + timedelta(seconds=1))
        assert not await look_at(site.engine, site.project["id"])
    look = await site.get()
    assert look["state"] == "failed"
    assert datetime.fromisoformat(look["looked_at"]) == before
    assert await site.found() == {"twice": (1, 1)}
    assert "secret" not in site.run()["error"]
    # A page that asks every few seconds does not start one after the other
    assert site.queue == []

    site.older(seconds=31)
    look = await site.get()
    assert (look["state"], len(site.queue)) == ("running", 1)
    assert datetime.fromisoformat(look["looked_at"]) == before - timedelta(seconds=31)
    assert await look_at(site.engine, site.project["id"])
    assert (await site.get())["state"] == "ready"


async def test_a_broken_queue_does_not_break_the_page(site, monkeypatch):
    asked = []

    def refuse(**_):
        asked.append(1)
        raise ConnectionError("no broker")

    with monkeypatch.context() as patch:
        patch.setattr(look_at_project, "apply_async", refuse)
        assert (await site.get())["state"] == "failed"
        assert (await site.get())["state"] == "failed"
        assert len(asked) == 1
        site.older(seconds=31)
        look = await site.get()
        assert (look["state"], look["looked_at"], len(asked)) == ("failed", None, 2)
    site.older(seconds=31)
    assert (await site.get())["state"] == "running"
    assert (await site.get())["state"] == "running"
    assert len(site.queue) == 1


async def test_a_queue_that_does_not_answer_keeps_nobody_waiting(site, monkeypatch):
    monkeypatch.setattr(project_look, "QUEUE_SECONDS", 0.05)
    monkeypatch.setattr(look_at_project, "apply_async", lambda **_: time.sleep(0.5))
    assert (await site.get())["state"] == "failed"


async def test_an_image_deleted_while_it_looks_does_not_matter(site, monkeypatch):
    image = site.image()
    site.world.box(image, site.car)
    site.world.box(image, site.car)
    await site.get()
    replace = LookRepository.replace

    async def late(connection, project_id, twice):
        site.world.execute(delete(images).where(images.c.id == image["id"]))
        await replace(connection, project_id, twice)

    monkeypatch.setattr(LookRepository, "replace", late)
    assert await look_at(site.engine, site.project["id"])
    assert (await site.get())["state"] == "ready"


# ---------------------------------------------------------------- objects


def test_steps_fit_the_data():
    def shown(counts):
        return [(step.from_, step.to, step.images) for step in steps(counts)]

    assert shown({}) == []
    assert shown({1: 4}) == [(1, None, 4)]
    assert shown({1: 4, 3: 2}) == [(1, 1, 4), (2, 2, 0), (3, None, 2)]
    assert shown({10: 1, 11: 1}) == [
        *((2 * n + 1, 2 * n + 2, 0) for n in range(4)),
        (9, 10, 1),
        (11, None, 1),
    ]
    # One image with thousands does not push all others into the first step
    many = shown({n: 10 for n in range(1, 11)} | {3000: 1})
    assert many == [*((n, n, 10) for n in range(1, 10)), (10, None, 11)]
    wide = shown({n: 1 for n in range(1, 1000)})
    assert len(wide) == 10 and wide[0] == (1, 100, 100) and wide[-1] == (901, None, 99)


async def test_objects_of_a_project(site):
    empty = await site.get("/objects")
    assert [(label["name"], label["objects"], label["size"]) for label in empty["labels"]] == [
        ("Car", 0, None),
        ("Van", 0, None),
    ]
    assert empty["by_source"] == {"people": 0, "model": 0, "imported": 0}
    assert empty["per_image"] == empty["pairs"] == []

    shared = site.world.insert(shared_images, file_path="objects/a.jpg", filename="a.jpg")
    both = [site.image(job, shared_image_id=shared["id"]) for job in (site.mine, site.other)]
    for image in both:
        site.world.box(image, site.van, **box(0, 0, 0.1, 0.125))
        site.world.polygon(image, site.car, **outline(0, 0, 0.4, 0.5), source="model:sam3")
    alone = site.image()
    for side in (0.2, 0.4):
        site.world.box(alone, site.van, **box(0, 0, side, side * 1.25))
    site.world.box(alone, site.van, source="import", **box(0, 0, 0.3, 0.375))
    # As old as its image, so it came with it
    site.world.box(alone, site.van, created_at=alone["created_at"], **box(0, 0, 0.3, 0.375))
    site.image()
    closed = site.image(site.world.job(site.world.task(site.project, is_archived=True)))
    site.world.box(closed, site.car)

    found = await site.get("/objects", "viewer")
    van, car = found["labels"]
    assert (van["id"], van["name"], van["color"], van["objects"]) == (
        str(site.van["id"]),
        "Van",
        "#ff0000",
        6,
    )
    assert van["size"] == {"low": 10, "middle": 25, "high": 35}
    assert (car["objects"], car["size"]) == (2, {"low": 40, "middle": 40, "high": 40})
    assert found["by_source"] == {"people": 4, "model": 2, "imported": 2}
    assert found["per_image"] == [
        {"from": 1, "to": 1, "images": 0},
        {"from": 2, "to": 2, "images": 2},
        {"from": 3, "to": 3, "images": 0},
        {"from": 4, "to": None, "images": 1},
    ]
    # Ids, and the picture counts in both of its jobs
    assert found["pairs"] == [{"labels": [str(site.car["id"]), str(site.van["id"])], "images": 2}]


async def test_only_the_most_frequent_pairs_are_named(site):
    more = [site.world.label(site.project, f"L{n}") for n in range(6)]
    for count in range(1, 7):
        image = site.image()
        for label in more[:count]:
            site.world.box(image, label)
    pairs = (await site.get("/objects"))["pairs"]
    assert len(pairs) == 10
    assert [pair["images"] for pair in pairs] == [5, 4, 4, 3, 3, 3, 2, 2, 2, 2]
    assert pairs[0]["labels"] == [str(more[0]["id"]), str(more[1]["id"])]


# ---------------------------------------------------------------- versions


@pytest.fixture
def approved(site, tmp_path, monkeypatch):
    """Four approved images with a box each and a file, as the newest version needs them."""
    monkeypatch.setattr(settings, "SHARE_ROOT", tmp_path)
    monkeypatch.setattr(work_on_version, "apply_async", lambda **_: None)
    site.world.execute(
        update(jobs).where(jobs.c.id == site.mine["id"]).values(status="approved", approved_at=NOW)
    )

    def add(name):
        path = f"{site.project['id']}-{name}.jpg"
        (tmp_path / path).write_bytes(b"picture")
        shared = site.world.insert(shared_images, file_path=path, filename=path)
        image = site.image(shared_image_id=shared["id"])
        return image, site.world.box(image, site.car)

    site.add, site.share = add, tmp_path
    site.boxes = [add(n) for n in range(4)]
    return site


async def freeze(site, **body) -> None:
    url = f"/api/v1/projects/{site.project['id']}/versions"
    headers = site.team["owner"]["headers"]
    made = await site.client.post(url, json=body, headers=headers)
    assert made.is_success, made.text
    while await work(site.engine, uuid.UUID(made.json()["data"]["id"])):
        pass
    # As if that was an hour ago
    by = timedelta(hours=1)
    frozen = dataset_versions.c.frozen_at
    site.world.execute(update(dataset_versions).values(frozen_at=frozen - by))
    for table in (detections, segmentations):
        early = {name: table.c[name] - 2 * by for name in ("created_at", "updated_at")}
        site.world.execute(update(table).values(early))


async def since(site) -> tuple[int, int, int, int]:
    """New, changed, same and gone, which are those of the preview that maintainers get."""
    found = await site.get("/versions", "viewer")
    url = f"/api/v1/projects/{site.project['id']}/versions/preview/changes"
    headers = site.team["owner"]["headers"]
    preview = (await site.client.post(url, json={}, headers=headers)).json()["data"]
    assert found["since"] == preview["counts"]
    assert found["newest"] == preview["number"]
    return tuple(found["since"][name] for name in ("new", "changed", "same", "gone"))


async def test_approved_images_are_compared_with_the_newest_version(approved, monkeypatch):
    site = approved
    assert await since(site) == (4, 0, 0, 0)
    await freeze(site)
    assert await since(site) == (0, 0, 4, 0)

    # Only the image that somebody touched is compared label by label
    compared = []
    compare = DatasetVersionRepository.compare_picked

    async def watched(connection, version_id, label_ids):
        compared.append(version_id)
        return await compare(connection, version_id, label_ids)

    monkeypatch.setattr(DatasetVersionRepository, "compare_picked", watched)
    await site.get("/versions")
    assert compared == []

    now = datetime.now(timezone.utc)
    (first, box_1), (second, box_2), (third, box_3), (fourth, _) = site.boxes
    site.world.execute(
        update(detections).where(detections.c.id == box_1["id"]).values(x_max=0.7, updated_at=now)
    )
    # Saved again as it was
    site.world.execute(
        update(detections).where(detections.c.id == box_2["id"]).values(updated_at=now)
    )
    site.world.execute(delete(detections).where(detections.c.id == box_3["id"]))
    assert await since(site) == (0, 2, 2, 0)
    site.world.insert(image_tags, image_id=fourth["id"], label_id=site.van["id"])
    site.add("new")
    assert await since(site) == (1, 3, 1, 0)

    # Without its file an image does not get into a version
    lost, _ = site.add("lost")
    (site.share / site.world.row(shared_images, lost["shared_image_id"])["file_path"]).unlink()
    assert await since(site) == (1, 3, 1, 0)

    site.world.execute(delete(images).where(images.c.id == second["id"]))
    assert await since(site) == (1, 3, 0, 1)
    site.world.execute(update(tasks).where(tasks.c.id == site.task["id"]).values(split="val"))
    assert await since(site) == (1, 3, 0, 1)


async def test_a_label_changed_in_a_review_counts_as_changed(approved):
    """The review does not note when."""
    site = approved
    outline_ = site.world.polygon(site.boxes[0][0], site.car)
    await freeze(site)
    assert await since(site) == (0, 0, 4, 0)
    site.world.execute(
        update(segmentations)
        .where(segmentations.c.id == outline_["id"])
        .values(label_id=site.van["id"], qc_original_label_id=site.car["id"])
    )
    assert await since(site) == (0, 1, 3, 0)


async def test_a_version_with_a_part_of_the_labels_is_compared_in_full(approved):
    site = approved
    site.world.box(site.boxes[0][0], site.van)
    await freeze(site, label_ids=[str(site.car["id"])])
    assert await since(site) == (0, 1, 3, 0)


async def test_shapes_drawn_twice_on_approved_images(approved):
    site = approved
    assert (await site.get("/versions"))["drawn_twice"] is None
    assert site.queue == []
    site.world.box(site.boxes[0][0], site.car)
    other = site.image(site.other)
    for _ in range(2):
        site.world.box(other, site.car)
    await site.get()
    assert (await site.get("/versions"))["drawn_twice"] is None
    await look_at(site.engine, site.project["id"])
    assert (await site.get("/versions"))["drawn_twice"] == 1
    assert len((await site.get("/look/twice"))["job_image_ids"]) == 2
    approved_ones = (await site.get("/look/twice?approved=true"))["job_image_ids"]
    assert approved_ones == [str(site.boxes[0][0]["id"])]
    site.world.execute(
        delete(detections).where(
            detections.c.id.in_(
                select(look_findings.c.object_id).where(
                    look_findings.c.project_id == site.project["id"]
                )
            )
        )
    )
    assert (await site.get("/versions"))["drawn_twice"] == 0
