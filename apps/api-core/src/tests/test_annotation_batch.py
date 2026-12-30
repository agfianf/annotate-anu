"""Annotations of many images in one request, and many changes in one statement."""

import uuid

import pytest

from app.models.annotation import detections, image_tags, segmentations
from app.models.prediction import prediction_runs, predictions
from tests.router_support import SQUARE, World, error, http_client, recorded_statements

BOX = {"x_min": 0.1, "y_min": 0.1, "x_max": 0.5, "y_max": 0.5}


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture
def world(db_engine):
    world = World(db_engine)
    world.people = world.team()
    world.name = world.label(world.people["project"])
    task = world.task(world.people["project"])
    world.job_a, world.job_b = world.job(task), world.job(task, sequence_number=1)
    world.pictures = [world.image(world.job_a, sequence_number=n) for n in range(4)]
    world.elsewhere = world.image(world.job_b, sequence_number=0)
    return world


def box(world, image, **extra):
    return world.insert(
        detections, image_id=image["id"], label_id=world.name["id"], **(BOX | extra)
    )


def suggestion(world, image, **extra):
    run = world.insert(
        prediction_runs,
        id=uuid.uuid4(),
        project_id=world.people["project"]["id"],
        created_by=world.people["owner"]["id"],
        model_id="m",
        model_name="M",
    )
    return world.insert(
        predictions,
        **({"run_id": run["id"], "image_id": image["id"], "label_id": world.name["id"]} | BOX),
        **extra,
    )


async def ask(client, world, ids, who="viewer", job=None):
    return await client.post(
        f"/api/v1/jobs/{(job or world.job_a)['id']}/annotations/batch",
        json={"image_ids": [str(i) for i in ids]},
        headers=world.people[who]["headers"],
    )


async def test_a_batch_says_the_same_as_one_request_per_image(client, world):
    first, second, third, empty = world.pictures
    box(world, first)
    box(world, first, x_min=0.2)
    box(world, second)
    world.insert(segmentations, image_id=third["id"], label_id=world.name["id"], polygon=SQUARE)
    world.insert(image_tags, image_id=third["id"], label_id=world.name["id"])
    for confidence in (0.4, 0.9):
        suggestion(world, second, confidence=confidence)
    suggestion(world, second, state="rejected")

    ids = [third["id"], empty["id"], first["id"], second["id"]]
    answer = await ask(client, world, [*ids, first["id"]])
    assert answer.status_code == 200, answer.text
    found = answer.json()["data"]
    assert [row["image_id"] for row in found] == [str(i) for i in ids]
    assert [p["confidence"] for p in found[3]["predictions"]] == [0.9, 0.4]
    for row in found:
        alone = await client.get(
            f"/api/v1/images/{row['image_id']}/annotations",
            headers=world.people["viewer"]["headers"],
        )
        assert row == alone.json()["data"]


async def test_more_images_do_not_mean_more_statements(client, world):
    for picture in world.pictures:
        box(world, picture)
    counts = []
    for ids in ([world.pictures[0]["id"]], [p["id"] for p in world.pictures]):
        with recorded_statements() as statements:
            assert (await ask(client, world, ids)).status_code == 200
        counts.append(len(statements))
    assert counts[0] == counts[1]


async def test_an_image_of_another_job_or_of_nothing_refuses_the_batch(client, world):
    for stranger in (world.elsewhere["id"], uuid.uuid4()):
        answer = await ask(client, world, [world.pictures[0]["id"], stranger])
        assert answer.status_code == 404
        assert answer.json() == error(404, "Image not found")


async def test_who_may_read_a_batch(client, world):
    ids = [world.pictures[0]["id"]]
    assert (await ask(client, world, ids, "outsider")).status_code in (403, 404)
    limited = world.user()
    world.member(
        world.people["project"], limited, "maintainer", allowed_job_ids=[world.job_b["id"]]
    )
    world.people["limited"] = limited
    assert (await ask(client, world, ids, "limited")).status_code in (403, 404)
    assert (
        await ask(client, world, [world.elsewhere["id"]], "limited", world.job_b)
    ).status_code == 200
    path = f"/api/v1/jobs/{world.job_a['id']}/annotations/batch"
    assert (await client.post(path, json={"image_ids": [str(ids[0])]})).status_code == 401


@pytest.mark.parametrize("count", [0, 101])
async def test_a_batch_has_1_to_100_images(client, world, count):
    assert (await ask(client, world, [uuid.uuid4() for _ in range(count)])).status_code == 422


async def test_the_image_list_counts_boxes_and_polygons(client, world):
    first, second, *_ = world.pictures
    box(world, first)
    box(world, first)
    world.insert(segmentations, image_id=first["id"], label_id=world.name["id"], polygon=SQUARE)
    world.insert(image_tags, image_id=second["id"], label_id=world.name["id"])
    answer = await client.get(
        f"/api/v1/jobs/{world.job_a['id']}/images", headers=world.people["viewer"]["headers"]
    )
    assert [row["annotation_count"] for row in answer.json()["data"]["images"]] == [3, 0, 0, 0]


async def save(client, world, changes: dict):
    return await client.post(
        f"/api/v1/jobs/{world.job_a['id']}/annotations/sync",
        json={"images": changes},
        headers=world.people["annotator"]["headers"],
    )


def moved(world, row, **extra):
    return {"id": str(row["id"]), "label_id": str(world.name["id"]), **BOX, **extra}


async def test_many_changes_take_as_many_statements_as_one(client, world):
    image = world.pictures[0]
    made = [box(world, image, attributes={"n": n}) for n in range(30)]
    counts = []
    for rows in (made[:1], made):
        changes = [
            moved(world, row, x_max=0.6 + n / 100, attributes={"n": n, "text": "it's"})
            for n, row in enumerate(rows)
        ]
        with recorded_statements() as statements:
            answer = await save(
                client, world, {str(image["id"]): {"detections": {"updated": changes}}}
            )
        assert answer.status_code == 200, answer.text
        assert answer.json()["data"]["total_operations"] == len(rows)
        counts.append(len(statements))
    assert counts[0] == counts[1]
    stored = {
        row["id"]: row for row in world.rows(detections, detections.c.image_id == image["id"])
    }
    for n, row in enumerate(made):
        now = stored[row["id"]]
        assert now["x_max"] == pytest.approx(0.6 + n / 100)
        assert now["attributes"] == {"n": n, "text": "it's"}
        assert now["updated_at"] > row["updated_at"]


async def test_an_outline_changed_with_others_gets_its_own_box(client, world):
    image = world.pictures[0]
    made = [
        world.insert(segmentations, image_id=image["id"], label_id=world.name["id"], polygon=SQUARE)
        for _ in range(2)
    ]
    outlines = [[[0.2, 0.2], [0.3, 0.2], [0.3, 0.4]], [[0.6, 0.5], [0.9, 0.5], [0.9, 0.8]]]
    changes = [
        {"id": str(row["id"]), "label_id": str(world.name["id"]), "polygon": outline}
        for row, outline in zip(made, outlines)
    ]
    answer = await save(client, world, {str(image["id"]): {"segmentations": {"updated": changes}}})
    assert answer.status_code == 200, answer.text
    for row, outline in zip(made, outlines):
        now = world.row(segmentations, row["id"])
        assert now["polygon"] == outline
        assert (now["bbox_x_min"], now["bbox_y_max"]) == (outline[0][0], outline[2][1])


async def test_one_change_that_cannot_be_made_undoes_the_others(client, world):
    first, second, *_ = world.pictures
    mine, other = box(world, first), box(world, second)
    changes = [moved(world, row, x_max=0.9) for row in (mine, other)]
    answer = await save(client, world, {str(first["id"]): {"detections": {"updated": changes}}})
    assert answer.status_code == 404
    assert world.row(detections, mine["id"])["x_max"] == 0.5
    assert world.row(detections, other["id"])["x_max"] == 0.5


async def test_an_annotation_changed_twice_in_one_save_keeps_the_last(client, world):
    image = world.pictures[0]
    row = box(world, image)
    changes = [moved(world, row, x_max=x_max) for x_max in (0.7, 0.8)]
    answer = await save(client, world, {str(image["id"]): {"detections": {"updated": changes}}})
    assert answer.status_code == 200, answer.text
    assert world.row(detections, row["id"])["x_max"] == 0.8


async def test_labels_are_checked_once_for_all_images_of_a_save(client, world):
    changes = {
        str(picture["id"]): {"detections": {"updated": [moved(world, box(world, picture))]}}
        for picture in world.pictures
    }
    with recorded_statements() as statements:
        assert (await save(client, world, changes)).status_code == 200
    assert len([s for s in statements if "FROM labels" in s]) == 1

    foreign = world.label(world.project(world.people["owner"]))
    last = changes[str(world.pictures[-1]["id"])]["detections"]["updated"][0]
    last["label_id"] = str(foreign["id"])
    assert (await save(client, world, changes)).status_code == 404


async def test_corrected_suggestions_are_noted_with_many_changes(client, world):
    image = world.pictures[0]
    kept, changed = (
        suggestion(world, image, state="accepted"),
        suggestion(world, image, state="accepted"),
    )
    rows = [box(world, image, prediction_id=each["id"]) for each in (kept, changed)]
    changes = [moved(world, rows[0], confidence=0.5), moved(world, rows[1], x_max=0.9)]
    answer = await save(client, world, {str(image["id"]): {"detections": {"updated": changes}}})
    assert answer.status_code == 200, answer.text
    assert world.row(predictions, kept["id"])["state"] == "accepted"
    assert world.row(predictions, changed["id"])["state"] == "corrected"
    assert world.row(detections, rows[1]["id"])["prediction_id"] == changed["id"]
