"""Sets: the job images behind filters, objects or a saved list, and their annotations across jobs."""

import uuid

import pytest
from sqlalchemy import delete, update

from app.models.data_management import project_images, shared_images
from app.models.image import images
from app.models.job import jobs
from tests.router_support import World, error, http_client, recorded_statements

#: 10 pixels wide and high on the pictures here
TINY = [[0.1, 0.1], [0.11, 0.1], [0.11, 0.11], [0.1, 0.11]]
ALL = {"scope": {"filters": {}}}


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


class Places(World):
    """One project with two tasks: `first` has the jobs 1 and 2, `second` has job 3. The pictures are a to e, and `a` is in job 1 and in job 3."""

    def __init__(self, engine):
        super().__init__(engine)
        self.people = self.team()
        self.project_row = self.people["project"]
        self.car, self.dog = self.label(self.project_row, "car"), self.label(self.project_row)
        self.first = self.task(self.project_row, name="First")
        self.second = self.task(self.project_row, name="Second")
        self.job_1 = self.job(self.first)
        self.job_2 = self.job(self.first, sequence_number=1)
        self.job_3 = self.job(self.second)
        self.pictures = {name: self.picture(name) for name in "abcde"}
        # Made in another order than the gallery has them
        self.b_1 = self.placed("b", self.job_1)
        self.a_3 = self.placed("a", self.job_3)
        self.a_1 = self.placed("a", self.job_1)
        self.c_2 = self.placed("c", self.job_2)
        self.d_3 = self.placed("d", self.job_3)

    def image(self, job, **extra) -> dict:
        place = self.count(images, images.c.job_id == job["id"])
        return super().image(job, **({"sequence_number": place} | extra))

    def picture(self, name, project=None) -> dict:
        shared = self.insert(
            shared_images,
            file_path=f"{uuid.uuid4().hex}/{name}.jpg",
            filename=f"{name}.jpg",
            width=1000,
            height=1000,
        )
        self.insert(
            project_images,
            project_id=(project or self.project_row)["id"],
            shared_image_id=shared["id"],
        )
        return shared

    def placed(self, name, job) -> dict:
        shared = self.pictures[name]
        return self.image(job, filename=shared["filename"], shared_image_id=shared["id"])

    async def resolve(self, client, body, who="annotator"):
        return await client.post(
            f"/api/v1/projects/{self.project_row['id']}/sets/resolve",
            json=body,
            headers=self.people[who]["headers"],
        )

    async def found(self, client, body, who="annotator") -> dict:
        answer = await self.resolve(client, body, who)
        assert answer.status_code == 200, answer.text
        return answer.json()["data"]

    async def explore(self, client, **params) -> dict:
        answer = await client.get(
            f"/api/v1/projects/{self.project_row['id']}/explore",
            params=params,
            headers=self.people["viewer"]["headers"],
        )
        assert answer.status_code == 200, answer.text
        return {image["id"]: image for image in answer.json()["data"]["images"]}


@pytest.fixture
def world(db_engine):
    return Places(db_engine)


def ids(rows) -> list[str]:
    return [str(row["id"]) for row in rows]


def by_filters(**filters) -> dict:
    return {"scope": {"filters": filters}}


# ----------------------------------------------------------------------
# From filters
# ----------------------------------------------------------------------
async def test_everything_in_the_order_of_the_gallery_and_then_of_the_jobs(client, world):
    world.box(world.a_1, world.car)
    world.polygon(world.a_1, world.dog)
    found = await world.found(client, ALL)
    assert ids(found["images"]) == ids([world.a_1, world.a_3, world.b_1, world.c_2, world.d_3])
    assert found["total"] == 5
    # e is in no job
    assert found["skipped"] == {"without_job": 1, "gone": 0}
    assert [image["annotation_count"] for image in found["images"]] == [2, 0, 0, 0, 0]
    assert all(image["matches"] == [] for image in found["images"])
    assert found["images"][0]["shared_image_id"] == str(world.pictures["a"]["id"])
    assert [
        (job["id"], job["task_name"], job["sequence_number"], job["status"], job["can_edit"])
        for job in found["jobs"]
    ] == [
        (world.job_1["id"], "First", 0, "pending", True),
        (world.job_2["id"], "First", 1, "pending", True),
        (world.job_3["id"], "Second", 0, "pending", True),
    ]
    assert {label["id"] for label in found["labels"]} == {
        str(world.car["id"]),
        str(world.dog["id"]),
    }


async def test_an_image_is_described_as_in_the_list_of_its_job(client, world):
    world.box(world.b_1, world.car)
    found = await world.found(client, by_filters(search="b.jpg"))
    listed = await client.get(
        f"/api/v1/jobs/{world.job_1['id']}/images", headers=world.people["viewer"]["headers"]
    )
    alone = next(
        row for row in listed.json()["data"]["images"] if row["id"] == str(world.b_1["id"])
    )
    assert found["images"] == [{**alone, "matches": []}]


async def test_all_that_match_apart_from_some(client, world):
    body = {"scope": {"filters": {}, "excluded_image_ids": [str(world.pictures["a"]["id"])]}}
    found = await world.found(client, body)
    assert ids(found["images"]) == ids([world.b_1, world.c_2, world.d_3])


async def test_only_the_job_images_that_hold_a_match(client, world):
    """The picture is in two jobs, and only one of them has the box."""
    car = world.box(world.a_3, world.car)
    world.box(world.a_3, world.dog)
    world.box(world.a_1, world.dog)
    found = await world.found(client, by_filters(labels=[str(world.car["id"])]))
    assert ids(found["images"]) == ids([world.a_3])
    assert found["images"][0]["matches"] == [str(car["id"])]
    assert found["images"][0]["annotation_count"] == 2
    assert [job["id"] for job in found["jobs"]] == [world.job_3["id"]]
    assert found["skipped"] == {"without_job": 0, "gone": 0}


async def test_matches_are_those_of_the_filtered_tasks_alone(client, world):
    here = world.box(world.a_1, world.car, confidence=0.25)
    there = world.box(world.a_3, world.car, confidence=0.75)
    label = [str(world.car["id"])]
    for where, place, box in (
        ({"task_ids": [world.first["id"]]}, world.a_1, here),
        ({"job_id": world.job_3["id"]}, world.a_3, there),
    ):
        found = await world.found(client, by_filters(labels=label, **where))
        assert ids(found["images"]) == ids([place])
        assert found["images"][0]["matches"] == [str(box["id"])]
        # The gallery draws both, and marks the one
        shown = (await world.explore(client, labels=label, **where))[str(world.pictures["a"]["id"])]
        summary = shown["annotation_summary"]
        assert summary["match_count"] == 1
        assert {(b["confidence"], b["is_match"]) for b in summary["bboxes"]} == {
            (0.25, box is here),
            (0.75, box is there),
        }


async def test_a_task_alone_leaves_out_the_picture_in_the_other_task(client, world):
    found = await world.found(client, by_filters(task_ids=[world.second["id"]]))
    assert ids(found["images"]) == ids([world.a_3, world.d_3])
    assert found["skipped"]["without_job"] == 0


async def test_a_size_of_polygons_is_met_by_no_box(client, world):
    world.box(world.b_1, world.car)
    small = world.polygon(world.b_1, world.car, polygon=TINY)
    world.polygon(world.b_1, world.car)
    found = await world.found(client, by_filters(polygon_size_max=20))
    assert [image["matches"] for image in found["images"]] == [[str(small["id"])]]


async def test_labels_that_have_to_be_together_are_the_matches(client, world):
    car, dog = world.box(world.b_1, world.car), world.polygon(world.b_1, world.dog)
    other = world.label(world.project_row)
    world.box(world.b_1, other)
    world.box(world.c_2, world.car)
    both = [str(world.car["id"]), str(world.dog["id"])]
    found = await world.found(client, by_filters(labels_together=both))
    assert ids(found["images"]) == ids([world.b_1])
    assert set(found["images"][0]["matches"]) == {str(car["id"]), str(dog["id"])}


async def test_a_number_of_objects_is_about_no_single_one(client, world):
    world.box(world.b_1, world.car)
    found = await world.found(client, by_filters(object_count_min=1))
    assert ids(found["images"]) == ids([world.b_1])
    assert found["images"][0]["matches"] == []
    shown = await world.explore(client, object_count_min=1)
    summary = shown[str(world.pictures["b"]["id"])]["annotation_summary"]
    assert summary["match_count"] is None
    assert summary["bboxes"][0]["is_match"] is None


async def test_more_than_the_limit(client, world):
    found = await world.found(client, {**ALL, "limit": 2})
    assert ids(found["images"]) == ids([world.a_1, world.a_3])
    assert found["total"] == 5
    assert {job["id"] for job in found["jobs"]} == {world.job_1["id"], world.job_3["id"]}


async def test_filters_that_find_nothing_give_an_empty_set(client, world):
    found = await world.found(client, by_filters(search="nothing"))
    assert (found["images"], found["jobs"], found["total"]) == ([], [], 0)


# ----------------------------------------------------------------------
# From objects, and from a saved set
# ----------------------------------------------------------------------
async def test_the_images_of_chosen_objects(client, world):
    box, polygon = world.box(world.c_2, world.car), world.polygon(world.a_3, world.dog)
    second = world.box(world.c_2, world.dog)
    world.box(world.c_2, world.dog)
    stranger = World(world.engine)
    elsewhere = stranger.reviewable()
    chosen = [
        {"kind": "box", "id": str(box["id"])},
        {"kind": "box", "id": str(second["id"])},
        {"kind": "polygon", "id": str(polygon["id"])},
        # A box is no polygon, and that of another project is not there
        {"kind": "polygon", "id": str(box["id"])},
        {"kind": "polygon", "id": str(elsewhere["polygons"][0]["id"])},
    ]
    found = await world.found(client, {"object_ids": chosen})
    assert ids(found["images"]) == ids([world.a_3, world.c_2])
    assert found["images"][0]["matches"] == [str(polygon["id"])]
    assert set(found["images"][1]["matches"]) == {str(box["id"]), str(second["id"])}
    assert found["skipped"] == {"without_job": 0, "gone": 2}
    assert found["total"] == 2


async def test_a_saved_set_without_what_is_gone(client, world):
    world.box(world.a_1, world.car)
    saved = ids([world.d_3, world.a_1, world.c_2])
    world.execute(delete(images).where(images.c.id == world.c_2["id"]))
    elsewhere = World(world.engine).reviewable()["images"][0]
    found = await world.found(client, {"job_image_ids": [*saved, str(elsewhere["id"]), saved[0]]})
    assert ids(found["images"]) == ids([world.a_1, world.d_3])
    assert all(image["matches"] == [] for image in found["images"])
    assert found["skipped"] == {"without_job": 0, "gone": 2}
    assert found["total"] == 2


async def test_an_image_from_outside_the_shared_pool_can_be_in_a_saved_set(client, world):
    alone = world.image(world.job_1, filename="0.jpg")
    found = await world.found(client, {"job_image_ids": ids([alone, world.d_3])})
    assert ids(found["images"]) == ids([world.d_3, alone])


async def test_exactly_one_source(client, world):
    one = {"job_image_ids": ids([world.a_1])}
    for body in ({}, {**ALL, **one}, {"job_image_ids": []}, {**one, "limit": 2001}):
        assert (await world.resolve(client, body)).status_code == 422


# ----------------------------------------------------------------------
# Who may, and what it costs
# ----------------------------------------------------------------------
async def test_who_may_edit_an_approved_job(client, world):
    world.execute(update(jobs).where(jobs.c.id == world.job_1["id"]).values(status="approved"))
    for who, expected in (
        ("viewer", [False, False, False]),
        ("annotator", [False, True, True]),
        ("maintainer", [True, True, True]),
        ("owner", [True, True, True]),
        ("admin", [True, True, True]),
    ):
        found = await world.found(client, ALL, who)
        assert [job["can_edit"] for job in found["jobs"]] == expected, who


async def test_strangers_and_restricted_members_are_refused(client, world):
    restricted = world.user()
    world.member(world.project_row, restricted, "maintainer", allowed_job_ids=[world.job_1["id"]])
    world.people["restricted"] = restricted
    path = f"/api/v1/projects/{world.project_row['id']}"
    for who in ("outsider", "restricted"):
        assert (await world.resolve(client, ALL, who)).status_code == 403
        batch = await client.post(
            f"{path}/annotations/batch",
            json={"image_ids": ids([world.a_1])},
            headers=world.people[who]["headers"],
        )
        assert batch.status_code == 403
    assert (await client.post(f"{path}/sets/resolve", json=ALL)).status_code == 401


async def test_more_images_do_not_mean_more_statements(client, world):
    everywhere = (world.a_1, world.a_3, world.b_1, world.c_2, world.d_3)
    boxes = [world.box(image, world.car) for image in everywhere]
    label = [str(world.car["id"])]
    objects = [{"kind": "box", "id": row} for row in ids(boxes)]
    for few, many in (
        (by_filters(search="b"), ALL),
        (by_filters(search="b", labels=label), by_filters(labels=label)),
        ({"object_ids": objects[:1]}, {"object_ids": objects}),
        (
            {"job_image_ids": ids([world.a_1])},
            {"job_image_ids": ids([world.a_1, world.b_1, world.c_2, world.d_3])},
        ),
    ):
        counts = []
        for body in (few, many):
            with recorded_statements() as statements:
                assert (await world.found(client, body))["images"]
            counts.append(len(statements))
        assert counts[0] == counts[1]


# ----------------------------------------------------------------------
# Annotations of images of several jobs
# ----------------------------------------------------------------------
async def batch(client, world, image_ids, who="viewer"):
    return await client.post(
        f"/api/v1/projects/{world.project_row['id']}/annotations/batch",
        json={"image_ids": image_ids},
        headers=world.people[who]["headers"],
    )


async def test_annotations_across_two_jobs(client, world):
    box, polygon = world.box(world.a_1, world.car), world.polygon(world.a_3, world.dog)
    wanted = ids([world.a_3, world.b_1, world.a_1])
    answer = await batch(client, world, wanted)
    assert answer.status_code == 200, answer.text
    rows = answer.json()["data"]
    assert [row["image_id"] for row in rows] == wanted
    assert ids(rows[0]["segmentations"]) == ids([polygon])
    assert rows[1]["detections"] == []
    assert ids(rows[2]["detections"]) == ids([box])
    of_job = await client.post(
        f"/api/v1/jobs/{world.job_1['id']}/annotations/batch",
        json={"image_ids": wanted[2:]},
        headers=world.people["viewer"]["headers"],
    )
    assert of_job.json()["data"] == rows[2:]


async def test_an_image_of_another_project_refuses_the_batch(client, world):
    elsewhere = World(world.engine).reviewable()["images"][0]
    for stranger in (elsewhere["id"], uuid.uuid4()):
        answer = await batch(client, world, [str(world.a_1["id"]), str(stranger)])
        assert answer.json() == error(404, "Image not found")
    assert (await batch(client, world, [str(uuid.uuid4()) for _ in range(101)])).status_code == 422


# ----------------------------------------------------------------------
# Matches in the gallery
# ----------------------------------------------------------------------
async def test_matches_are_not_lost_to_the_limits(client, world):
    for _ in range(8):
        world.box(world.b_1, world.dog)
        world.polygon(world.b_1, world.dog)
    for _ in range(4):
        world.box(world.b_1, world.car)
    for _ in range(3):
        world.polygon(world.b_1, world.car)
    found = await world.explore(
        client,
        labels=[str(world.car["id"])],
        max_bboxes_per_image=5,
        max_polygons_per_image=2,
    )
    summary = found[str(world.pictures["b"]["id"])]["annotation_summary"]
    assert summary["match_count"] == 7
    # Every polygon has a box too
    assert [box["is_match"] for box in summary["bboxes"]] == [True] * 7
    assert [polygon["is_match"] for polygon in summary["polygons"]] == [True] * 3
    assert summary["bboxes_truncated"] and summary["polygons_truncated"]

    found = await world.explore(
        client, labels=[str(world.car["id"])], max_bboxes_per_image=10, max_polygons_per_image=5
    )
    summary = found[str(world.pictures["b"]["id"])]["annotation_summary"]
    assert [box["is_match"] for box in summary["bboxes"]] == [True] * 7 + [False] * 3
    assert [polygon["is_match"] for polygon in summary["polygons"]] == [True] * 3 + [False] * 2


async def test_all_shapes_past_the_limit_are_not_a_part_of_them(client, world):
    for _ in range(3):
        world.box(world.b_1, world.car)
    found = await world.explore(
        client, labels=[str(world.car["id"])], max_bboxes_per_image=2, include_polygons=False
    )
    summary = found[str(world.pictures["b"]["id"])]["annotation_summary"]
    assert len(summary["bboxes"]) == 3
    assert not summary["bboxes_truncated"]


async def test_the_box_of_a_polygon_carries_its_match(client, world):
    world.polygon(world.b_1, world.car, polygon=TINY, confidence=0.25)
    world.polygon(world.b_1, world.car, confidence=0.5)
    world.box(world.b_1, world.car, confidence=0.75)
    found = await world.explore(client, polygon_size_max=20, include_polygons=False)
    summary = found[str(world.pictures["b"]["id"])]["annotation_summary"]
    assert summary["match_count"] == 1
    marked = {box["confidence"]: box["is_match"] for box in summary["bboxes"]}
    assert marked == {0.25: True, 0.5: False, 0.75: False}


async def test_without_shapes_the_matches_are_still_counted(client, world):
    world.box(world.b_1, world.car)
    found = await world.explore(
        client, box_size_min=1, include_bboxes=False, include_polygons=False
    )
    summary = found[str(world.pictures["b"]["id"])]["annotation_summary"]
    assert (summary["match_count"], summary["bboxes"]) == (1, None)


async def test_filters_about_images_ask_for_nothing_more(client, world):
    world.box(world.b_1, world.car)
    with recorded_statements() as plain:
        await world.explore(client, search="b")
    with recorded_statements() as matched:
        await world.explore(client, search="b", labels=[str(world.car["id"])])
    assert len(matched) == len(plain) + 1
