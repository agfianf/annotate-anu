"""What a model suggests is no label until a person accepts it."""

import io
import json
import uuid
import zipfile

import pytest
from PIL import Image
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.models.annotation import detections, segmentations
from app.models.data_management import project_images, shared_images
from app.models.export import exports
from app.models.image import images
from app.models.job import jobs
from app.models.prediction import prediction_runs, predictions
from app.models.project import labels
from app.models.qc import qc_sessions
from app.services.roi_crop import roi_crop_service
from app.tasks.export import _generate_export_with_engine
from tests.router_support import SQUARE, World, http_client, recorded_statements

RUN = {"model_id": "sam3", "model_name": "SAM3", "settings": {"prompt": "car", "threshold": 0.3}}


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


class Job:
    """One job with pictures, seen by its annotator."""

    def __init__(self, client, db_engine, pictures=1):
        self.client, self.world = client, World(db_engine)
        self.team = self.world.team()
        self.user = self.team["annotator"]
        self.job = self.world.job(self.world.task(self.team["project"]))
        self.label = self.world.label(self.team["project"])
        self.other_label = self.world.label(self.team["project"])
        self.images = [self.picture(i) for i in range(pictures)]

    def picture(self, number) -> dict:
        name = f"{uuid.uuid4().hex}.jpg"
        shared = self.world.insert(
            shared_images, file_path=name, filename=name, width=100, height=80
        )
        project_id = self.team["project"]["id"]
        self.world.insert(project_images, project_id=project_id, shared_image_id=shared["id"])
        return self.world.image(self.job, sequence_number=number, shared_image_id=shared["id"])

    async def call(self, method, path, body=None, user=None):
        answer = await self.client.request(
            method, f"/api/v1{path}", json=body, headers=(user or self.user)["headers"]
        )
        assert answer.is_success, answer.text
        return answer.json()["data"]

    def box(self, at=0.1, confidence=0.9, label=None, size=0.1) -> dict:
        return {
            "label_id": str((label or self.label)["id"]),
            "x_min": at,
            "y_min": at,
            "x_max": at + size,
            "y_max": at + size,
            "confidence": confidence,
        }

    async def suggest(self, items, image=None, run=None, **call) -> dict:
        body = {"run": {"id": str(uuid.uuid4()), **RUN, **(run or {})}, "items": items}
        return await self.call(
            "POST", f"/images/{(image or self.images[0])['id']}/predictions", body, **call
        )

    async def sync(self, image=None, **changes):
        body = {"images": {str((image or self.images[0])["id"]): changes}}
        return await self.call("POST", f"/jobs/{self.job['id']}/annotations/sync", body)

    async def shown(self, image=None) -> dict:
        return await self.call("GET", f"/images/{(image or self.images[0])['id']}/annotations")

    def state(self, prediction) -> str:
        return self.world.row(predictions, uuid.UUID(prediction["id"]))["state"]

    def accepted(self, prediction, **changes) -> dict:
        """The label the web app sends when somebody accepts a suggestion."""
        kept = ("label_id", "x_min", "y_min", "x_max", "y_max", "confidence")
        shape = {key: prediction[key] for key in kept}
        if prediction["polygon"]:
            shape = {
                "label_id": prediction["label_id"],
                "polygon": prediction["polygon"],
                "confidence": prediction["confidence"],
            }
        return {
            **shape,
            "source": f"model:{prediction['model_id']}",
            "prediction_id": prediction["id"],
            "attributes": {"frontendId": f"f-{prediction['id'][:6]}"},
            **changes,
        }


async def test_only_what_people_accepted_counts_and_is_exported(
    client, db_engine, tmp_path, monkeypatch
):
    """The whole way: a model runs over ten pictures, three results are accepted, one corrected, one rejected."""
    job = Job(client, db_engine, pictures=10)
    found = []
    run = {"id": str(uuid.uuid4())}
    for image in job.images:
        found += (await job.suggest([job.box(0.1), job.box(0.5)], image, run))["predictions"]
    assert len(found) == 20
    project_id = job.team["project"]["id"]
    assert job.world.count(prediction_runs, prediction_runs.c.project_id == project_id) == 1

    explore = f"/projects/{project_id}/explore?page_size=50"
    before = await job.call("GET", f"{explore}&is_annotated=true")
    assert before["total"] == 0 and job.world.row(jobs, job.job["id"])["annotated_images"] == 0

    first, second = found[:2], found[2:4]
    await job.sync(detections={"created": [job.accepted(p) for p in first]})
    await job.sync(
        job.images[1],
        detections={"created": [job.accepted(second[0]), job.accepted(second[1], x_max=0.75)]},
    )
    await job.sync(job.images[2], predictions={"rejected": [found[4]["id"]]})

    states = [job.state(p) for p in found]
    assert states[:6] == ["accepted"] * 3 + ["corrected", "rejected", "open"]
    assert set(states[6:]) == {"open"}
    mine = detections.c.image_id.in_([image["id"] for image in job.images])
    assert job.world.count(detections, mine) == 4
    annotated = [job.world.row(images, image["id"])["is_annotated"] for image in job.images]
    assert annotated == [True, True] + [False] * 8
    assert job.world.row(jobs, job.job["id"])["annotated_images"] == 2

    assert (await job.call("GET", f"{explore}&is_annotated=true"))["total"] == 2

    # Every file a dataset can leave in holds the four labels and nothing else
    monkeypatch.setattr(settings, "EXPORT_ROOT", tmp_path)
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    try:
        for number, output_format in enumerate(("coco_json", "yolo_detect"), 1):
            row = job.world.insert(
                exports,
                project_id=project_id,
                version_number=number,
                export_mode="detection",
                output_format=output_format,
                include_images=False,
                filter_snapshot={},
                status="pending",
            )
            done = await _generate_export_with_engine(engine, str(row["id"]))
            with zipfile.ZipFile(tmp_path / done["artifact_path"]) as archive:
                if output_format == "coco_json":
                    coco = json.loads(archive.read("annotations.json"))
                    left = sorted(round(a["bbox"][0]) for a in coco["annotations"])
                    assert left == [10, 10, 50, 50] and len(coco["images"]) == 10
                else:
                    names = [n for n in archive.namelist() if n.startswith("labels/")]
                    lines = [archive.read(n).decode().split("\n") for n in names]
                    assert sum(bool(line.strip()) for file in lines for line in file) == 4
    finally:
        await engine.dispose()


async def test_a_label_changed_in_quality_counts_as_corrected(client, db_engine):
    job = Job(client, db_engine)
    outlines = [{"label_id": str(job.label["id"]), "polygon": SQUARE}, job.box(0.7)]
    outline = next(p for p in (await job.suggest(outlines))["predictions"] if p["polygon"])
    created = await job.sync(segmentations={"created": [job.accepted(outline)]})
    label_row = uuid.UUID(next(iter(created["created_ids"].values())))
    owner = job.team["owner"]
    session = job.world.insert(
        qc_sessions,
        project_id=job.team["project"]["id"],
        job_id=job.job["id"],
        name="Review",
        mode="roi",
        created_by=owner["id"],
    )
    vote = {"item_key": str(label_row), "verdict": "good"}
    path = f"/qc/sessions/{session['id']}"
    await job.call("POST", f"{path}/verdict", vote, user=owner)
    await job.call("POST", f"{path}/sync", {}, user=owner)
    assert job.state(outline) == "accepted"
    vote |= {"verdict": "bad", "corrected_label_id": str(job.other_label["id"])}
    await job.call("POST", f"{path}/verdict", vote, user=owner)
    await job.call("POST", f"{path}/sync", {}, user=owner)
    assert job.world.row(segmentations, label_row)["label_id"] == job.other_label["id"]
    assert job.state(outline) == "corrected"


async def test_an_image_shows_its_open_suggestions_with_their_model(client, db_engine):
    job = Job(client, db_engine)
    outline = {"label_id": str(job.label["id"]), "polygon": SQUARE, "confidence": 0.4}
    made = (await job.suggest([job.box(0.6, 0.8), outline]))["predictions"]
    shown = await job.shown()
    assert shown["detections"] == shown["segmentations"] == []
    assert shown["predictions"] == made
    box, polygon = made
    assert (box["polygon"], box["confidence"], box["model_name"]) == (None, 0.8, "SAM3")
    assert polygon["polygon"] == SQUARE
    assert [polygon[c] for c in ("x_min", "y_min", "x_max", "y_max")] == [0.1, 0.1, 0.5, 0.5]

    await job.sync(segmentations={"created": [job.accepted(polygon)]})
    shown = await job.shown()
    assert [p["id"] for p in shown["predictions"]] == [box["id"]]
    assert [s["prediction_id"] for s in shown["segmentations"]] == [polygon["id"]]
    assert job.state(polygon) == "accepted"


async def test_running_a_model_again_adds_only_what_is_new(client, db_engine):
    job = Job(client, db_engine)
    drawn = job.world.box(job.images[0], job.label)
    known = {**job.box(), **{c: drawn[c] for c in ("x_min", "y_min", "x_max", "y_max")}}
    first = await job.suggest([known, job.box(0.1), job.box(0.8)])
    assert (len(first["predictions"]), first["known"]) == (2, 1)
    by_corner = {p["x_min"]: p for p in first["predictions"]}
    await job.sync(predictions={"rejected": [by_corner[0.8]["id"]]})

    again = await job.suggest(
        [job.box(0.1), job.box(0.8), job.box(0.8, label=job.other_label), job.box(0.3)]
    )
    assert (again["known"], again["rejected_before"], len(again["predictions"])) == (1, 1, 2)
    # Outlines of two objects can fill the same box
    label_id = str(job.label["id"])
    halves = [
        {"label_id": label_id, "polygon": SQUARE},
        {"label_id": label_id, "polygon": [SQUARE[0], SQUARE[1], SQUARE[3], SQUARE[2]][:3]},
    ]
    assert len((await job.suggest(halves[:1]))["predictions"]) == 1
    assert len((await job.suggest(halves[1:]))["predictions"]) == 1


async def test_a_corrected_suggestion_does_not_come_back(client, db_engine):
    job = Job(client, db_engine)
    found = [job.box(0.1), job.box(0.6)]
    renamed, moved = (await job.suggest(found))["predictions"]
    if renamed["x_min"] != 0.1:
        renamed, moved = moved, renamed
    other = str(job.other_label["id"])
    created = [job.accepted(renamed, label_id=other), job.accepted(moved, y_max=1)]
    answer = await job.sync(detections={"created": created})
    assert [job.state(p) for p in (renamed, moved)] == ["corrected"] * 2
    again = await job.suggest(found)
    assert (again["predictions"], again["known"], again["rejected_before"]) == ([], 2, 0)

    # Deleting the label says that the model was wrong altogether
    row_id = answer["created_ids"][f"f-{renamed['id'][:6]}"]
    await job.sync(detections={"deleted": [row_id]})
    again = await job.suggest(found)
    assert (again["predictions"], again["known"], again["rejected_before"]) == ([], 1, 1)


async def test_a_shape_past_the_edge_is_cut_and_one_outside_is_dropped(client, db_engine):
    job = Job(client, db_engine)
    over, outside = job.box(0.95), job.box(1.2)
    made = (await job.suggest([{**over, "x_min": -0.02}, outside]))["predictions"]
    assert [(p["x_min"], p["x_max"]) for p in made] == [(0, 1)]


async def test_undo_and_redo_of_a_decision(client, db_engine):
    job = Job(client, db_engine)
    one, two = (await job.suggest([job.box(0.1), job.box(0.5)]))["predictions"]
    created = await job.sync(detections={"created": [job.accepted(one)]})
    row_id = created["created_ids"][f"f-{one['id'][:6]}"]
    await job.sync(predictions={"rejected": [two["id"]]})
    assert (await job.shown())["predictions"] == []

    # Undo: the label goes and the suggestion comes back, in one save
    await job.sync(
        detections={"deleted": [row_id]}, predictions={"reopened": [one["id"], two["id"]]}
    )
    shown = await job.shown()
    assert {p["id"] for p in shown["predictions"]} == {one["id"], two["id"]}
    assert shown["detections"] == []
    row = job.world.row(predictions, uuid.UUID(one["id"]))
    assert (row["decided_by"], row["decided_at"]) == (None, None)

    # Redo, and then somebody deletes the label because it was wrong after all
    created = await job.sync(detections={"created": [job.accepted(one)]})
    assert job.state(one) == "accepted"
    row_id = next(iter(created["created_ids"].values()))
    # It cannot be open and a label at once
    await job.sync(predictions={"reopened": [one["id"]], "rejected": [one["id"]]})
    assert job.state(one) == "accepted"
    await job.sync(detections={"deleted": [row_id]})
    row = job.world.row(predictions, uuid.UUID(one["id"]))
    assert (row["state"], row["decided_by"]) == ("rejected", job.user["id"])


async def test_accepting_undoing_and_accepting_otherwise_in_one_save(client, db_engine):
    job = Job(client, db_engine)
    (one,) = (await job.suggest([job.box(0.1)]))["predictions"]
    created = await job.sync(detections={"created": [job.accepted(one)]})
    row_id = next(iter(created["created_ids"].values()))

    # With the wrong label, so it is undone and accepted with another one before the next save
    again = job.accepted(
        one, label_id=str(job.other_label["id"]), attributes={"frontendId": "again"}
    )
    created = await job.sync(detections={"created": [again], "deleted": [row_id]})
    (label,) = (await job.shown())["detections"]
    assert label["id"] == created["created_ids"]["again"]
    assert (label["label_id"], label["prediction_id"]) == (again["label_id"], one["id"])
    assert job.state(one) == "corrected"


async def test_changing_a_label_later_makes_it_corrected_and_keeps_its_suggestion(
    client, db_engine
):
    job = Job(client, db_engine)
    (one,) = (await job.suggest([job.box(0.1)]))["predictions"]
    sent = job.accepted(one)
    # What the browser computes from pixels is off by a rounding error
    created = await job.sync(detections={"created": [{**sent, "x_max": one["x_max"] + 1e-9}]})
    assert job.state(one) == "accepted"
    row_id = next(iter(created["created_ids"].values()))
    changed = {**sent, "id": row_id, "label_id": str(job.other_label["id"]), "prediction_id": None}
    await job.sync(detections={"updated": [changed]})
    assert job.state(one) == "corrected"
    assert str(job.world.row(detections, uuid.UUID(row_id))["prediction_id"]) == one["id"]


async def test_a_suggested_box_that_was_cut_into_a_polygon_was_corrected(client, db_engine):
    job = Job(client, db_engine)
    (one,) = (await job.suggest([job.box(0.1)]))["predictions"]
    box_id = next(
        iter((await job.sync(detections={"created": [job.accepted(one)]}))["created_ids"].values())
    )
    cut = {
        "label_id": one["label_id"],
        "polygon": SQUARE,
        "prediction_id": one["id"],
        "attributes": {"frontendId": "cut"},
    }
    # As long as the box is there, the suggestion is the box
    await job.sync(segmentations={"created": [{**cut, "attributes": {"frontendId": "second"}}]})
    assert [s["prediction_id"] for s in (await job.shown())["segmentations"]] == [None]

    made = await job.sync(detections={"deleted": [box_id]}, segmentations={"created": [cut]})
    assert job.state(one) == "corrected"
    polygon_id = made["created_ids"]["cut"]
    row = job.world.row(segmentations, uuid.UUID(polygon_id))
    assert str(row["prediction_id"]) == one["id"]

    # Undone, it is the suggested box again
    await job.sync(
        detections={"created": [job.accepted(one)]}, segmentations={"deleted": [polygon_id]}
    )
    assert job.state(one) == "accepted"


async def test_two_people_accepting_one_suggestion_make_one_label(client, db_engine):
    job = Job(client, db_engine)
    (one,) = (await job.suggest([job.box(0.1)]))["predictions"]
    a = await job.sync(detections={"created": [job.accepted(one)]})
    b = await job.sync(
        detections={"created": [job.accepted(one, attributes={"frontendId": "theirs"})]}
    )
    assert b["created_ids"]["theirs"] == next(iter(a["created_ids"].values()))
    here = detections.c.image_id == job.images[0]["id"]
    assert job.world.count(detections, here) == 1
    # Pasted copies name it too, and are labels of their own
    single = f"/images/{job.images[0]['id']}/annotations/detections"
    copy = await job.call("POST", single, job.accepted(one))
    assert copy["prediction_id"] is None and job.world.count(detections, here) == 2


async def test_a_suggestion_of_another_image_is_not_linked(client, db_engine):
    job, other = Job(client, db_engine, pictures=2), Job(client, db_engine)
    (theirs,) = (await other.suggest([other.box(0.1)]))["predictions"]
    (elsewhere,) = (await job.suggest([job.box(0.1)], job.images[1]))["predictions"]
    for prediction in (theirs, elsewhere):
        label = job.accepted(prediction, label_id=str(job.label["id"]))
        await job.sync(
            detections={"created": [label]}, predictions={"rejected": [prediction["id"]]}
        )
        assert job.state(prediction) == "open"
    linked = detections.c.prediction_id.isnot(None)
    assert job.world.count(detections, linked, detections.c.image_id == job.images[0]["id"]) == 0


async def test_accepting_many_at_once_and_taking_it_back(client, db_engine):
    job = Job(client, db_engine, pictures=3)
    outline = {"label_id": str(job.label["id"]), "polygon": SQUARE, "confidence": 0.8}
    unsure = {**job.box(0.7), "confidence": None}
    await job.suggest([job.box(0.6, 0.29), outline], job.images[0])
    await job.suggest([job.box(0.1, 0.79), unsure], job.images[1])
    yolo = {"model_id": "yolo", "model_name": "My YOLO"}
    await job.suggest([job.box(0.3, 0.95)], job.images[2], yolo)

    path = f"/jobs/{job.job['id']}/predictions"
    summary = await job.call("GET", path, user=job.team["viewer"])
    assert summary["open"] == 5 and summary["without_confidence"] == 1
    assert sorted(summary["images"].values()) == [1, 2, 2]
    assert {i for i, n in enumerate(summary["by_percent"]) if n} == {29, 79, 80, 95}
    (of_label,) = summary["labels"]
    assert of_label["open"] == 5 and of_label["by_percent"] == summary["by_percent"]
    assert [(m["model_name"], m["open"]) for m in summary["models"]] == [
        ("SAM3", 4),
        ("My YOLO", 1),
    ]

    decided = await job.call("POST", f"{path}/decide", {"action": "accept", "min_percent": 80})
    assert len(decided["ids"]) == 2
    (polygon,) = (await job.shown(job.images[0]))["segmentations"]
    assert polygon["polygon"] == SQUARE and polygon["attributes"] == {"isAutoGenerated": True}
    assert (polygon["source"], polygon["confidence"]) == ("model:sam3", 0.8)
    row = job.world.row(segmentations, uuid.UUID(polygon["id"]))
    assert (row["bbox_x_min"], row["bbox_y_max"]) == (0.1, 0.5)
    (box,) = (await job.shown(job.images[2]))["detections"]
    assert box["source"] == "model:yolo"
    assert job.world.row(jobs, job.job["id"])["annotated_images"] == 2

    # The box was worked on since, so taking the decision back leaves it
    await job.call(
        "PATCH",
        f"/images/{job.images[2]['id']}/annotations/detections/{box['id']}",
        {"attributes": {"colour": "red"}},
    )
    back = await job.call("POST", f"{path}/reopen", {"ids": decided["ids"]})
    assert back["image_ids"] == [str(job.images[0]["id"])]
    assert job.world.row(jobs, job.job["id"])["annotated_images"] == 1
    assert (await job.call("GET", path))["open"] == 4

    rejected = await job.call("POST", f"{path}/decide", {"action": "reject", "model_id": "sam3"})
    assert len(rejected["ids"]) == 4 and (await job.call("GET", path))["open"] == 0
    assert job.world.row(jobs, job.job["id"])["annotated_images"] == 1


async def test_examples_around_a_confidence(client, db_engine, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "SHARE_ROOT", tmp_path)
    monkeypatch.setattr(roi_crop_service, "cache_dir", tmp_path / "crops")
    monkeypatch.setattr(roi_crop_service, "_cache_dir_ready", False)
    job = Job(client, db_engine, pictures=2)
    for image in job.images:
        path = tmp_path / image["s3_key"]
        path.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (image["width"], image["height"]), "red").save(path)
    items = [job.box(i / 10, 0.7 + i / 50, size=0.05) for i in range(10)]
    await job.suggest(items, job.images[0])
    await job.suggest([job.box(0.95, 0.9, job.other_label, size=0.05)], job.images[1])
    await job.suggest([{**job.box(0.5), "confidence": None}], job.images[1])

    path = f"/jobs/{job.job['id']}/predictions"
    found = await job.call("GET", f"{path}/examples?min_percent=80", user=job.team["viewer"])
    assert found["images"] == 2
    assert [round(x["confidence"], 2) for x in found["above"]] == [0.8, 0.82, 0.84, 0.86, 0.88, 0.9]
    assert [round(x["confidence"], 2) for x in found["below"]] == [0.78, 0.76, 0.74, 0.72, 0.7]
    only = f"{path}/examples?min_percent=80&label_id={job.other_label['id']}"
    (corner,) = (await job.call("GET", only))["above"]
    # At the edge the crop is moved instead of cut, so the object is not in its middle
    assert corner["outline"][2] == [pytest.approx(1), pytest.approx(1)]

    crop = f"/api/v1{path}/{corner['id']}/crop"
    answer = await client.get(crop, headers=job.team["viewer"]["headers"])
    assert answer.status_code == 200 and answer.headers["cache-control"].startswith("private")
    width, height = Image.open(io.BytesIO(answer.content)).size
    assert abs(width - height) <= 1
    assert (await client.get(crop)).status_code in (401, 403)
    outsider = job.world.user()
    assert (await client.get(crop, headers=outsider["headers"])).status_code == 403
    elsewhere = Job(client, db_engine)
    other = f"/api/v1/jobs/{elsewhere.job['id']}/predictions/{corner['id']}/crop"
    assert (await client.get(other, headers=elsewhere.user["headers"])).status_code == 404
    (tmp_path / job.images[1]["s3_key"]).unlink()
    roi_crop_service.cache_dir = tmp_path / "empty"
    roi_crop_service._cache_dir_ready = False
    assert (await client.get(crop, headers=job.user["headers"])).status_code == 404


async def test_who_may_do_what(client, db_engine):
    job, other = Job(client, db_engine), Job(client, db_engine)
    image, path = job.images[0]["id"], f"/api/v1/jobs/{job.job['id']}/predictions"
    run = {"id": str(uuid.uuid4()), **RUN}
    body = {"run": run, "items": [job.box()]}

    async def status(method, url, user, body=None):
        headers = job.team[user]["headers"]
        return (await client.request(method, url, json=body, headers=headers)).status_code

    suggest = f"/api/v1/images/{image}/predictions"
    for user, reads, writes in [("viewer", 200, 403), ("outsider", 403, 403)]:
        assert await status("GET", path, user) == reads
        assert await status("POST", suggest, user, body) == writes
        assert await status("POST", f"{path}/decide", user, {"action": "accept"}) == writes
        reopen = {"ids": [str(uuid.uuid4())]}
        assert await status("POST", f"{path}/reopen", user, reopen) == writes
    assert (await client.get(path)).status_code == 401

    assert await status("POST", suggest, "annotator", body) == 200
    # A run belongs to who started it, and a label to its project
    assert await status("POST", suggest, "maintainer", body) == 409
    foreign = {"run": {**run, "id": str(uuid.uuid4())}, "items": [other.box()]}
    assert await status("POST", suggest, "annotator", foreign) == 404
    # Suggestions of another job are out of reach
    (theirs,) = (await other.suggest([other.box()]))["predictions"]
    await other.sync(predictions={"rejected": [theirs["id"]]})
    assert await status("POST", f"{path}/reopen", "annotator", {"ids": [theirs["id"]]}) == 200
    assert other.state(theirs) == "rejected"

    job.world.execute(
        jobs.update().where(jobs.c.id == job.job["id"]).values(status="approved", is_approved=True)
    )
    assert await status("POST", f"{path}/decide", "annotator", {"action": "accept"}) == 409
    assert await status("POST", suggest, "annotator", {**body, "items": [job.box(0.5)]}) == 409


async def test_suggestions_go_with_their_label_and_labels_stay_without_their_run(client, db_engine):
    job = Job(client, db_engine)
    kept, open_one, relabelled = (
        await job.suggest([job.box(0.1), job.box(0.4), job.box(0.7, label=job.other_label)])
    )["predictions"]
    if kept["x_min"] != 0.1:
        kept, open_one = open_one, kept
    by_label = {p["label_id"]: p for p in (kept, open_one, relabelled)}
    other = by_label[str(job.other_label["id"])]
    mine = next(p for p in (kept, open_one, relabelled) if p["id"] != other["id"])
    await job.sync(detections={"created": [job.accepted(mine)]})
    world = job.world
    world.execute(labels.delete().where(labels.c.id == job.other_label["id"]))
    assert world.row(predictions, uuid.UUID(other["id"])) is None
    world.execute(prediction_runs.delete().where(prediction_runs.c.id == uuid.UUID(mine["run_id"])))
    (row,) = world.rows(detections, detections.c.image_id == job.images[0]["id"])
    assert row["prediction_id"] is None
    # The browser still names it, and its label is stored all the same
    await job.sync(detections={"created": [job.accepted(mine, x_min=0.05)]})
    assert world.count(detections, detections.c.image_id == job.images[0]["id"]) == 2


async def test_a_big_decision_takes_few_statements(client, db_engine):
    job = Job(client, db_engine, pictures=4)
    for image in job.images:
        grid = [
            {
                **job.box(),
                "x_min": x / 25,
                "x_max": (x + 1) / 25,
                "y_min": y / 20,
                "y_max": (y + 1) / 20,
            }
            for x in range(25)
            for y in range(20)
        ]
        assert len((await job.suggest(grid, image))["predictions"]) == 500
    with recorded_statements() as statements:
        body = {"action": "accept"}
        decided = await job.call("POST", f"/jobs/{job.job['id']}/predictions/decide", body)
    assert len(decided["ids"]) == 2000
    assert len(statements) <= 20
    assert job.world.count(detections, detections.c.prediction_id.isnot(None)) >= 2000


async def test_a_decision_on_tens_of_thousands_can_be_taken_back(client, db_engine):
    job = Job(client, db_engine)
    (one,) = (await job.suggest([job.box(0.1)]))["predictions"]
    await job.call("POST", f"/jobs/{job.job['id']}/predictions/decide", {"action": "accept"})
    # More than a statement can have parameters
    ids = [one["id"], *(str(uuid.uuid4()) for _ in range(69_999))]
    opened = await job.call("POST", f"/jobs/{job.job['id']}/predictions/reopen", {"ids": ids})
    assert opened["ids"] == [one["id"]]
    assert (await job.shown())["detections"] == []


async def test_an_old_undo_leaves_what_somebody_else_decided_since(client, db_engine):
    job = Job(client, db_engine)
    one, two = (await job.suggest([job.box(0.1), job.box(0.5)]))["predictions"]
    path = f"/jobs/{job.job['id']}/predictions"
    decided = await job.call("POST", f"{path}/decide", {"action": "accept"})
    row_id = next(
        str(row["id"])
        for row in job.world.rows(detections)
        if str(row["prediction_id"]) == one["id"]
    )

    # A colleague deletes one of the labels, thinks better of it and accepts it by hand
    sync = f"/jobs/{job.job['id']}/annotations/sync"
    image = str(job.images[0]["id"])
    colleague = job.team["maintainer"]
    for change in ({"deleted": [row_id]}, {"created": [job.accepted(one)]}):
        await job.call("POST", sync, {"images": {image: {"detections": change}}}, user=colleague)

    undone = await job.call("POST", f"{path}/reopen", {"ids": decided["ids"]})
    assert undone["ids"] == [two["id"]]
    assert job.world.work_of(job.user, job.job) == (2, 0, 1)
    assert job.world.work_of(colleague, job.job) == (1, 0, 1)
    assert (job.state(one), job.state(two)) == ("accepted", "open")
    (label,) = (await job.shown())["detections"]
    assert label["prediction_id"] == one["id"]
