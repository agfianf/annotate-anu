"""Taking points out of many polygons at once, and putting them back."""

import math
import uuid

import pytest
from sqlalchemy import update

from app.models.annotation import segmentations
from app.models.history import annotation_events
from app.models.image import images
from app.models.job import jobs
from app.services import polygon_simplify
from app.services.polygon_simplify import fewer_points
from tests.router_support import SQUARE, World, http_client


def circle(points=200, radius=0.2, middle=(0.5, 0.5)) -> list:
    turns = (i * 2 * math.pi / points for i in range(points))
    return [[middle[0] + radius * math.cos(t), middle[1] + radius * math.sin(t)] for t in turns]


def distance(p, a, b) -> float:
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = dx * dx + dy * dy
    t = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length)) if length else 0
    return math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)


# ----------------------------------------------------------------------
# One outline
# ----------------------------------------------------------------------
def test_the_outline_keeps_some_of_its_own_points_and_stays_where_it_was():
    before = circle()
    after = fewer_points(before, 1000, 500, 0.005)
    assert 8 < len(after) < 60
    assert all(point in before for point in after)
    # In pixels, where the picture is twice as wide as it is high
    pixels = [(x * 1000, y * 500) for x, y in after]
    allowed = 0.005 * math.hypot(400, 200)
    for x, y in before:
        gaps = [
            distance((x * 1000, y * 500), *edge) for edge in zip(pixels, [*pixels[1:], pixels[0]])
        ]
        assert min(gaps) <= 1.5 * allowed


@pytest.mark.parametrize(
    "polygon",
    [
        pytest.param(SQUARE, id="corners-only"),
        pytest.param(SQUARE[:3], id="three-points"),
        pytest.param([[0.5, 0.5]] * 6, id="one-place"),
        # 2 pixels wide and 200 long, so that its width is less than the tolerance
        pytest.param(
            [[0.1, 0.1], [0.3, 0.1], [0.3, 0.102], [0.2, 0.1018], [0.1, 0.102]], id="thin"
        ),
    ],
)
def test_an_outline_that_would_lose_its_shape_stays(polygon):
    assert fewer_points(polygon, 1000, 1000, 0.01) is None


# ----------------------------------------------------------------------
# Many
# ----------------------------------------------------------------------
@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


class Places(World):
    """Two tasks: `first` has job 1 with two images and job 2, `second` has job 3, which is approved. Each image has one round polygon."""

    def __init__(self, engine):
        super().__init__(engine)
        self.people = self.team()
        self.project_row = self.people["project"]
        self.name = self.label(self.project_row)
        self.first, self.second = self.task(self.project_row), self.task(self.project_row)
        self.job_1 = self.job(self.first)
        self.job_2 = self.job(self.first, sequence_number=1)
        self.job_3 = self.job(self.second, status="approved")
        self.pictures = [
            self.image(job, sequence_number=i, width=1000, height=1000)
            for i, job in enumerate((self.job_1, self.job_1, self.job_2, self.job_3))
        ]
        self.rounds = [self.polygon(image, self.name, polygon=circle()) for image in self.pictures]

    def points(self) -> list[int]:
        return [len(self.row(segmentations, row["id"])["polygon"]) for row in self.rounds]

    def changed(self) -> list[bool]:
        return [points < 200 for points in self.points()]

    async def ask(self, client, path="", who="annotator", status=200, **body) -> dict:
        answer = await client.post(
            f"/api/v1/projects/{self.project_row['id']}/polygons/simplify{path}",
            json=body,
            headers=self.people[who]["headers"],
        )
        assert answer.status_code == status, answer.text
        return answer.json()["data"]

    async def preview(self, client, **options) -> dict:
        return await self.ask(client, "/preview", **({"tolerances": [0.002, 0.01]} | options))

    async def simplify(self, client, **options) -> dict:
        """All parts of one run."""
        run = {"run_id": str(uuid.uuid4()), "tolerance": 0.005} | options
        total, after = (
            {"run_id": run["run_id"], "parts": 0, "polygons": 0, "points": 0, "image_ids": []},
            None,
        )
        while True:
            part = await self.ask(client, **run, after=after)
            total["parts"] += 1
            total["points"] += part["points_before"] - part["points_after"]
            total["polygons"] += part["polygons"]
            total["image_ids"] += part["image_ids"]
            if (after := part["next"]) is None:
                return total


@pytest.fixture
def world(db_engine):
    return Places(db_engine)


async def test_a_preview_counts_and_changes_nothing(client, world):
    world.polygon(world.pictures[0], world.name)
    found = await world.preview(client)
    assert (found["images"], found["polygons"], found["points"]) == (3, 4, 604)
    light, strong = found["levels"]
    assert (light["polygons"], strong["polygons"]) == (3, 3)
    assert 604 > light["points"] > strong["points"] > 3 * 4
    assert (found["approved_jobs"], found["may_include_approved"]) == (1, False)
    assert (found["is_estimate"], found["last_run"]) == (False, None)
    example = found["examples"][0]
    assert len(example["before"]) == 200
    assert [len(outline) for outline in example["after"]] == [
        len(fewer_points(circle(), 1000, 1000, t)) for t in (0.002, 0.01)
    ]
    assert example["width"] == pytest.approx(400)
    assert world.points() == [200] * 4


async def test_with_many_polygons_a_preview_works_out_a_part(client, world, monkeypatch):
    exact = (await world.preview(client))["levels"]
    monkeypatch.setattr(polygon_simplify, "SAMPLE", 2)
    found = await world.preview(client)
    assert found["is_estimate"]
    assert found["levels"] == exact


@pytest.mark.parametrize(
    ("scope", "expected"),
    [
        pytest.param(lambda w: {}, [True, True, True, False], id="project"),
        pytest.param(lambda w: {"task_ids": [w.first["id"]]}, [True, True, True, False], id="task"),
        pytest.param(lambda w: {"job_ids": [w.job_2["id"]]}, [False, False, True, False], id="job"),
        pytest.param(
            lambda w: {"job_image_ids": [str(w.pictures[i]["id"]) for i in (1, 2)]},
            [False, True, True, False],
            id="set",
        ),
    ],
)
async def test_only_the_polygons_of_the_scope_lose_points(client, world, scope, expected):
    done = await world.simplify(client, **scope(world))
    assert world.changed() == expected
    assert done["polygons"] == sum(expected)
    assert set(done["image_ids"]) == {
        str(image["id"]) for image, is_in in zip(world.pictures, expected) if is_in
    }


async def test_the_box_follows_the_outline_and_the_change_has_a_time(client, world):
    world.execute(update(segmentations).values(area=0.1))
    await world.simplify(client)
    row = world.row(segmentations, world.rounds[0]["id"])
    xs, ys = zip(*row["polygon"])
    box = [row[f"bbox_{corner}"] for corner in ("x_min", "y_min", "x_max", "y_max")]
    assert box == [min(xs), min(ys), max(xs), max(ys)]
    assert row["point_count"] == len(row["polygon"])
    assert row["updated_at"] > world.rounds[0]["updated_at"]
    assert row["area"] is None


async def test_a_run_goes_on_in_parts(client, world, monkeypatch):
    monkeypatch.setattr(polygon_simplify, "POLYGONS_A_PART", 1)
    done = await world.simplify(client)
    assert (done["parts"], done["polygons"]) == (3, 3)
    monkeypatch.setattr(polygon_simplify, "IMAGES_A_PART", 2)
    parts = []
    while not parts or not parts[-1]["is_done"]:
        parts.append(await world.ask(client, "/undo", run_id=done["run_id"]))
    assert [part["restored"] for part in parts] == [2, 1]
    assert world.points() == [200] * 4


async def test_a_part_that_is_sent_again_changes_nothing_more(client, world):
    """When an answer gets lost, the page sends the same request again."""
    # A triangle has no point to spare, so afterwards its image is none to look at
    corners = [[0.1, 0.1], [0.5, 0.1], [0.9, 0.1], [0.5, 0.9]]
    first = world.rounds[0]["id"]
    world.execute(update(segmentations).where(segmentations.c.id == first).values(polygon=corners))
    run = await world.simplify(client, tolerance=0.002)
    points = world.points()
    again = await world.simplify(client, tolerance=0.01, run_id=run["run_id"])
    # The page needs to know what the first one did: it shows these images, and offers to undo it
    assert {**again, "image_ids": set(again["image_ids"])} == {
        **run,
        "image_ids": set(run["image_ids"]),
    }
    assert (again["polygons"], world.points()) == (3, points)
    annotator = world.people["annotator"]
    assert world.work_of(annotator, world.job_1) == (0, 2, 0)
    assert world.work_of(annotator, world.job_2) == (0, 1, 0)
    await world.ask(client, "/undo", run_id=run["run_id"])
    assert world.points() == [4, 200, 200, 200]


async def test_approved_jobs_change_only_for_those_who_may_approve_and_ask_for_it(client, world):
    await world.simplify(client, include_approved=True)
    assert world.changed() == [True, True, True, False]
    await world.simplify(client, who="maintainer")
    assert world.changed() == [True, True, True, False]
    found = await world.preview(client, who="maintainer", include_approved=True)
    assert (found["polygons"], found["may_include_approved"]) == (4, True)
    await world.simplify(client, who="maintainer", include_approved=True)
    assert world.changed() == [True] * 4


async def test_undo_gives_the_points_back_except_where_somebody_changed_the_polygon(client, world):
    world.execute(update(segmentations).values(area=0.1))
    done = await world.simplify(client)
    last = (await world.preview(client))["last_run"]
    assert (last["run_id"], last["polygons"]) == (done["run_id"], 3)
    edited, relabelled, deleted = world.rounds[:3]
    sync = {
        str(edited["image_id"]): {
            "segmentations": {
                "updated": [
                    {
                        "id": str(edited["id"]),
                        "label_id": str(world.name["id"]),
                        "polygon": SQUARE,
                    }
                ]
            }
        },
        # The page sends the outline along, a hair off after its way through pixels
        str(relabelled["image_id"]): {
            "segmentations": {
                "updated": [
                    {
                        "id": str(relabelled["id"]),
                        "label_id": str(world.label(world.project_row)["id"]),
                        "polygon": [
                            [x + 1e-9, y]
                            for x, y in world.row(segmentations, relabelled["id"])["polygon"]
                        ],
                    }
                ]
            }
        },
    }
    answer = await client.post(
        f"/api/v1/jobs/{world.job_1['id']}/annotations/sync",
        json={"images": sync},
        headers=world.people["annotator"]["headers"],
    )
    assert answer.status_code == 200, answer.text
    world.execute(segmentations.delete().where(segmentations.c.id == deleted["id"]))

    undone = await world.ask(client, "/undo", run_id=done["run_id"])
    assert (undone["restored"], undone["changed_since"], undone["is_done"]) == (1, 2, True)
    assert undone["image_ids"] == [str(relabelled["image_id"])]
    row = world.row(segmentations, relabelled["id"])
    assert row["polygon"] == circle()
    assert (row["area"], row["bbox_x_max"]) == (0.1, 0.7)
    assert world.row(segmentations, edited["id"])["polygon"] == SQUARE
    assert (await world.preview(client))["last_run"] is None
    assert (
        world.count(
            annotation_events, annotation_events.c.image_id.in_([i["id"] for i in world.pictures])
        )
        == 0
    )


async def test_undo_says_what_it_leaves_because_the_job_was_approved_since(client, world):
    done = await world.simplify(client)
    world.execute(update(jobs).where(jobs.c.id == world.job_2["id"]).values(status="approved"))
    undone = await world.ask(client, "/undo", run_id=done["run_id"])
    assert (undone["restored"], undone["left_approved"], undone["is_done"]) == (2, 1, True)
    assert world.changed() == [False, False, True, False]
    world.execute(update(jobs).where(jobs.c.id == world.job_2["id"]).values(status="in_progress"))
    undone = await world.ask(client, "/undo", run_id=done["run_id"])
    assert (undone["restored"], undone["left_approved"]) == (1, 0)
    assert not any(world.changed())


async def test_nobody_undoes_the_run_of_somebody_else(client, world):
    done = await world.simplify(client)
    assert (await world.preview(client, who="maintainer"))["last_run"] is None
    undone = await world.ask(client, "/undo", who="maintainer", run_id=done["run_id"])
    assert (undone["restored"], undone["is_done"]) == (0, True)
    assert world.changed() == [True, True, True, False]


async def test_a_member_reaches_only_their_tasks_and_jobs(client, world):
    helper = world.people["helper"] = world.user()
    world.member(world.project_row, helper, allowed_job_ids=[world.job_2["id"]])
    assert (await world.preview(client, who="helper"))["polygons"] == 1
    await world.simplify(client, who="helper", job_ids=[world.job_1["id"]])
    assert not any(world.changed())
    await world.simplify(client, who="helper")
    assert world.changed() == [False, False, True, False]


async def test_who_may_not_annotate_is_refused(client, world):
    run = {"run_id": str(uuid.uuid4()), "tolerance": 0.005}
    for who in ("viewer", "outsider"):
        await world.ask(client, who=who, status=403, **run)
        await world.ask(client, "/preview", who=who, status=403, tolerances=[0.01])
        await world.ask(client, "/undo", who=who, status=403, run_id=run["run_id"])
    await world.ask(client, status=422, **run, task_ids=[1], job_ids=[1])
    await world.ask(client, status=422, **(run | {"tolerance": 0.5}))


async def test_polygons_of_another_project_are_out_of_reach(client, world):
    other = Places(world.engine)
    await world.simplify(client, job_ids=[other.job_1["id"]])
    await world.simplify(client, job_image_ids=[str(other.pictures[0]["id"])])
    assert not any(other.changed())
    assert world.count(images, images.c.job_id == other.job_1["id"]) == 2
    assert world.count(jobs, jobs.c.id == other.job_1["id"]) == 1
