"""Frozen versions of a dataset: what goes in, that it stays, how two differ, and what is handed out."""

import hashlib
import io
import json
import time
import uuid
import zipfile
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from PIL import Image
from sqlalchemy import delete, func, update
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.models.annotation import detections, image_tags, segmentations
from app.models.data_management import project_images, shared_images
from app.models.dataset_version import dataset_version_images, dataset_versions
from app.models.export import exports
from app.models.image import images
from app.models.job import jobs
from app.models.prediction import prediction_runs, predictions
from app.models.project import labels, project_members
from app.models.storage import storage_connections
from app.models.task import tasks
from app.repositories.dataset_version import DatasetVersionRepository
from app.services import dataset_version_files, dataset_version_worker
from app.services.dataset_version_worker import BusyError, work
from app.services.label_changes import count_kinds, label_changes
from app.services.storage_s3 import S3Service, encrypt_secret
from app.tasks.dataset_version import work_on_version
from app.tasks.export import _generate_export_with_engine, generate_export_task
from tests.router_support import World, app


class Street:
    """A project with an approved job of three pictures: a car and a van on the first, a car on the second, nothing on the third."""

    def __init__(self, client, db_engine, engine, share):
        self.client, self.world, self.engine, self.share = client, World(db_engine), engine, share
        self.team = self.world.team()
        self.project = self.team["project"]
        self.url = f"/api/v1/projects/{self.project['id']}/versions"
        self.car = self.world.label(self.project, "Car", color="#0000ff")
        self.van = self.world.label(self.project, "Van", color="#ff0000")
        self.task = self.world.task(self.project, name="Batch 1", split="train")
        self.job = self.approved(self.task)
        self.shared = [self.picture(f"cam/{n}.png", n) for n in range(3)]
        self.images = [self.put(self.job, shared) for shared in self.shared]
        self.first = self.world.polygon(self.images[0], self.car)
        self.world.box(self.images[0], self.van)
        self.world.polygon(self.images[1], self.car)

    def approved(self, task, days_ago=1, **extra):
        at = datetime.now(timezone.utc) - timedelta(days=days_ago)
        return self.world.job(task, status="approved", is_approved=True, approved_at=at, **extra)

    def picture(self, path, shade=0, in_pool=True) -> dict:
        path = f"p{self.project['id']}/{path}"
        file = self.share / path
        file.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (100, 80), (shade, 0, 0)).save(file)
        shared = self.world.insert(
            shared_images, file_path=path, filename=file.name, width=100, height=80
        )
        if in_pool:
            self.world.insert(
                project_images, project_id=self.project["id"], shared_image_id=shared["id"]
            )
        return shared

    def put(self, job, shared) -> dict:
        number = self.world.count(images, images.c.job_id == job["id"])
        return self.world.image(
            job,
            sequence_number=number,
            shared_image_id=shared["id"],
            s3_key=shared["file_path"],
            filename=shared["filename"],
        )

    async def ask(self, method, path="", body=None, user="maintainer", **more):
        headers = self.team[user]["headers"]
        return await self.client.request(
            method, f"{self.url}{path}", json=body, headers=headers, **more
        )

    async def call(self, *args, **kwargs):
        response = await self.ask(*args, **kwargs)
        assert response.is_success, response.text
        return response.json()["data"]

    async def freeze(self, **body) -> dict:
        version = await self.call("POST", "", body)
        while await work(self.engine, uuid.UUID(version["id"])):
            pass
        return await self.call("GET", f"/{version['id']}")

    async def preview(self, **body) -> dict:
        return await self.call("POST", "/preview", body)

    def row(self, version) -> dict:
        return self.world.row(dataset_versions, uuid.UUID(version["id"]))

    def content(self, version) -> list[dict]:
        rows = self.world.rows(
            dataset_version_images,
            dataset_version_images.c.version_id == uuid.UUID(version["id"]),
        )
        return sorted(rows, key=lambda row: row["position"])

    def names(self, version) -> list[str]:
        return [row["file_path"].split("/", 1)[1] for row in self.content(version)]

    async def download(self, version, user="maintainer", **body) -> dict:
        """Ask for the files, let the worker make them, and return the state."""
        found = await self.call("POST", f"/{version['id']}/downloads", body, user=user)
        if found["status"] == "pending":
            await _generate_export_with_engine(self.engine, found["id"])
        return await self.call("GET", f"/{version['id']}/downloads/{found['id']}")

    async def archive(self, version, **body) -> zipfile.ZipFile:
        found = await self.download(version, **body)
        assert found["status"] == "completed", found
        return zipfile.ZipFile(io.BytesIO(await self.fetch(found)))

    async def fetch(self, download, user="viewer") -> bytes:
        response = await self.client.get(
            f"/api/v1/projects/{self.project['id']}/exports/{download['id']}/download",
            headers=self.team[user]["headers"],
        )
        assert response.is_success, response.text
        return response.content


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


@pytest.fixture
def queued(monkeypatch):
    calls = []
    for task in (work_on_version, generate_export_task):
        monkeypatch.setattr(task, "apply_async", lambda kwargs=None, **_: calls.append(kwargs))
    return calls


@pytest.fixture
async def street(db_engine, engine, queued, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "SHARE_ROOT", tmp_path / "share")
    monkeypatch.setattr(settings, "EXPORT_ROOT", tmp_path / "exports")

    async def with_state(scope, receive, send):
        scope.setdefault("state", {}).update(engine=engine)
        await app(scope, receive, send)

    transport = httpx.ASGITransport(app=with_state, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield Street(client, db_engine, engine, tmp_path / "share")


# ---------------------------------------------------------------- freezing


async def test_a_version_holds_the_images_and_labels_of_approved_jobs(street):
    other = street.world.job(street.task, sequence_number=1, status="completed")
    street.put(other, street.picture("cam/unapproved.png"))
    version = await street.freeze(note="First try")

    assert (version["state"], version["number"], version["note"]) == ("frozen", 1, "First try")
    assert (version["images"], version["label_count"]) == (3, 3)
    assert {label["name"]: label["count"] for label in version["labels"]} == {"Car": 2, "Van": 1}
    assert version["kinds"] == {"outline": 2, "box": 1}
    assert version["splits"] == {"train": 3}
    assert version["changes"] is None
    assert street.names(version) == ["cam/0.png", "cam/1.png", "cam/2.png"]
    for row in street.content(version):
        content = (street.share / row["file_path"]).read_bytes()
        assert (row["sha256"], row["size_bytes"]) == (
            hashlib.sha256(content).hexdigest(),
            len(content),
        )
    assert version["size_bytes"] == sum(row["size_bytes"] for row in street.content(version))


async def test_nothing_that_happens_afterwards_changes_a_version(street):
    version = await street.freeze()
    before = street.content(version)
    archives = [
        await street.archive(version, content="outlines", format=f) for f in ("yolo", "coco")
    ]

    world = street.world
    world.execute(
        update(segmentations)
        .where(segmentations.c.id == street.first["id"])
        .values(label_id=street.van["id"], polygon=[[0, 0], [1, 0], [1, 1]])
    )
    world.execute(delete(detections).where(detections.c.image_id == street.images[0]["id"]))
    world.execute(update(tasks).where(tasks.c.id == street.task["id"]).values(split="test"))
    world.execute(update(labels).where(labels.c.id == street.car["id"]).values(name="Auto"))
    world.execute(delete(images).where(images.c.id == street.images[1]["id"]))
    world.execute(delete(shared_images).where(shared_images.c.id == street.shared[1]["id"]))

    assert street.content(version) == before
    # Made anew, not the archives from before
    world.execute(delete(exports))
    for old, form in zip(archives, ("yolo", "coco")):
        new = await street.archive(version, content="outlines", format=form)
        assert new.namelist() == old.namelist()
        assert all(new.read(name) == old.read(name) for name in old.namelist())


async def test_the_whole_archive_is_the_same_bytes_each_time(street):
    version = await street.freeze()
    body = {"content": "outlines", "format": "yolo", "with_images": True}
    first = await street.fetch(await street.download(version, **body))
    street.world.execute(delete(exports))
    assert await street.fetch(await street.download(version, **body)) == first


async def test_a_picture_in_two_jobs_goes_in_once_with_the_labels_of_the_job_approved_last(street):
    later = street.approved(
        street.world.task(street.project, name="Again", split="val"), days_ago=0
    )
    again = street.put(later, street.shared[0])
    street.world.box(again, street.van)
    street.world.box(again, street.van, x_min=0.7, x_max=0.9)
    street.world.box(again, street.van, x_min=0.0, x_max=0.1)

    assert (await street.preview())["duplicates"] == 1
    version = await street.freeze()
    assert version["images"] == 3
    first = street.content(version)[0]
    assert (first["label_count"], first["split"], first["job_id"]) == (3, "val", later["id"])

    left_out = await street.freeze(duplicates="leave_out")
    assert street.names(left_out) == ["cam/1.png", "cam/2.png"]


async def test_an_approved_job_wins_over_one_that_was_worked_on_later(street):
    working = street.world.job(street.task, sequence_number=1, status="in_progress")
    street.put(working, street.shared[0])
    version = await street.freeze(which="all")
    assert street.content(version)[0]["job_id"] == street.job["id"]


async def test_which_images_and_which_labels(street):
    done = street.world.job(street.task, sequence_number=1, status="review")
    street.put(done, street.picture("cam/done.png"))
    working = street.world.job(street.task, sequence_number=2, status="in_progress")
    street.put(working, street.picture("cam/working.png"))

    assert (await street.preview())["choices"] == {"approved": 3, "completed": 4, "all": 5}
    assert len(street.names(await street.freeze(which="completed"))) == 4
    assert len(street.names(await street.freeze(which="all"))) == 5
    scope = {"filters": {"labels": [str(street.van["id"])]}}
    chosen = await street.freeze(which="chosen", scope=scope)
    assert street.names(chosen) == ["cam/0.png"]
    everything_else = {"filters": {}, "excluded_image_ids": [str(street.shared[0]["id"])]}
    chosen = await street.freeze(which="chosen", scope=everything_else)
    assert "cam/0.png" not in street.names(chosen)

    only_vans = await street.freeze(label_ids=[str(street.van["id"])])
    assert (only_vans["images"], only_vans["label_count"], only_vans["label_filter"]) == (3, 1, 1)
    assert [label["name"] for label in only_vans["labels"]] == ["Van"]


async def test_labels_of_another_project_are_refused(street):
    other = street.world.label(street.world.team()["project"], "Foreign")
    for path in ("", "/preview", "/preview/changes"):
        response = await street.ask("POST", path, {"label_ids": [str(other["id"])]})
        assert response.status_code in (400, 404, 422), path
    assert (await street.ask("POST", "", {"which": "chosen"})).status_code == 422


async def test_the_preview_says_what_is_left_out(street):
    world = street.world
    done = world.job(world.task(street.project, name="Batch 9"), status="completed")
    street.put(done, street.picture("a.png"))
    # Also in an approved job, so it is not missing from the version
    street.put(done, street.shared[0])
    working = world.job(world.task(street.project, name="Batch 10"), status="in_progress")
    street.put(working, street.picture("b.png"))
    street.picture("in-no-task.png")
    (street.share / street.shared[2]["file_path"]).unlink()
    run = world.insert(
        prediction_runs, project_id=street.project["id"], model_id="sam3", model_name="SAM3"
    )
    for state in ("open", "open", "rejected"):
        world.insert(
            predictions,
            run_id=run["id"],
            image_id=street.images[0]["id"],
            label_id=street.car["id"],
            x_min=0,
            y_min=0,
            x_max=1,
            y_max=1,
            state=state,
        )

    world.insert(
        detections,
        image_id=street.images[2]["id"],
        label_id=street.car["id"],
        x_min=0,
        y_min=0,
        x_max=1,
        y_max=1,
    )

    preview = await street.preview()
    assert preview["images"] == 2
    assert sum(preview["splits"].values()) == 2
    # Next to the first version there is nothing, so all that goes into it is new
    first = await street.call("POST", "/preview/changes", {})
    assert first["number"] is None
    assert first["counts"] == {"new": 2, "changed": 0, "gone": 0, "same": 0}
    assert {picture["group"] for picture in first["pictures"]} == {"new"}
    assert len(first["pictures"]) == 2
    assert preview["missing"] == {"count": 1, "files": [street.shared[2]["file_path"]]}
    assert preview["suggestions"] == 2
    assert preview["in_no_task"] == 1
    assert preview["unapproved"] == {
        "images": 1,
        "jobs": 1,
        "tasks": ["Batch 9"],
        "task_count": 1,
    }
    assert preview["unfinished"]["tasks"] == ["Batch 10"]
    assert (preview["number"], preview["previous_number"]) == (1, None)
    assert (
        dataset_versions is not None
        and world.count(dataset_versions, dataset_versions.c.project_id == street.project["id"])
        == 0
    )

    version = await street.freeze()
    assert version["images"] == preview["images"]
    assert version["missing"] == preview["missing"]
    assert {label["name"]: label["count"] for label in version["labels"]} == {
        label["name"]: label["count"] for label in preview["labels"]
    }


async def test_a_version_without_images_fails_and_frees_its_number(street):
    street.world.execute(update(jobs).where(jobs.c.id == street.job["id"]).values(status="review"))
    version = await street.freeze()
    assert (version["state"], version["error"]) == (
        "failed",
        "No image matches this choice any more",
    )
    await street.call("DELETE", f"/{version['id']}")
    street.world.execute(
        update(jobs).where(jobs.c.id == street.job["id"]).values(status="approved")
    )
    assert (await street.freeze())["number"] == 1


async def test_when_every_file_is_missing_nothing_is_frozen(street):
    for shared in street.shared:
        (street.share / shared["file_path"]).unlink()
    version = await street.freeze()
    assert version["error"] == "The files of all these images are missing"


async def test_only_one_version_is_made_at_a_time_and_it_can_be_cancelled(street, engine):
    version = await street.call("POST", "", {})
    assert version["state"] == "freezing"
    assert (await street.ask("POST", "", {})).status_code == 409
    assert (await street.preview())["is_freezing"]
    await street.call("DELETE", f"/{version['id']}")
    # The worker comes too late
    assert await work(engine, uuid.UUID(version["id"])) is False
    assert (await street.call("GET"))["versions"] == []


async def test_a_worker_that_was_switched_off_goes_on_where_it_stopped(street, engine, monkeypatch):
    monkeypatch.setattr(dataset_version_worker, "FILES_AT_ONCE", 1)
    version = await street.call("POST", "", {})
    version_id = uuid.UUID(version["id"])
    assert await work(engine, version_id, seconds=0) is True
    # Its labels are copied already, so a change now is too late to get in
    street.world.execute(delete(segmentations))
    async with engine.connect() as connection:
        assert version_id in await DatasetVersionRepository.unfinished(connection)
    while await work(engine, version_id):
        pass
    done = await street.call("GET", f"/{version['id']}")
    assert (done["state"], done["label_count"], done["files_done"]) == ("frozen", 3, 3)


async def test_two_workers_do_not_work_on_one_version(street, engine):
    version = await street.call("POST", "", {})
    async with engine.connect() as connection:
        assert await DatasetVersionRepository.take_lock(connection, uuid.UUID(version["id"]))
        with pytest.raises(BusyError):
            await work(engine, uuid.UUID(version["id"]))
        assert street.row(version)["state"] == "freezing"


def test_a_version_somebody_else_works_on_is_asked_for_again(monkeypatch):
    """A worker that died can keep its lock for a moment, and nobody else would go on."""

    async def busy(*_):
        raise BusyError

    asked = []
    monkeypatch.setattr("app.tasks.dataset_version.work", busy)
    monkeypatch.setattr(work_on_version, "apply_async", lambda **how: asked.append(how))
    version_id = str(uuid.uuid4())
    work_on_version.run(version_id)
    assert [how["kwargs"] for how in asked] == [{"version_id": version_id}]
    assert asked[0]["countdown"] > 0


async def test_a_file_that_cannot_be_read_does_not_shrink_the_version(street, monkeypatch):
    monkeypatch.setattr(dataset_version_worker, "checksum_of", lambda path: None)
    version = await street.freeze()
    assert version["state"] == "failed"
    assert "could not be read" in version["error"]
    assert version["missing"]["count"] == 0


async def test_a_check_that_breaks_off_does_not_vouch_for_the_files(street, engine, monkeypatch):
    version = await street.freeze()

    def broken(*_, **__):
        raise ConnectionError

    with monkeypatch.context() as patch:
        patch.setattr(dataset_version_worker, "checksum_of", broken)
        await street.call("POST", f"/{version['id']}/check")
        assert await work(engine, uuid.UUID(version["id"])) is False
    after = await street.call("GET", f"/{version['id']}")
    assert (after["is_checking"], after["files_checked_at"]) == (False, None)

    street.world.execute(update(dataset_versions).values(files_checked_at=func.now()))
    monkeypatch.setattr(work_on_version, "apply_async", broken)
    assert (await street.ask("POST", f"/{version['id']}/check")).status_code == 503
    after = await street.call("GET", f"/{version['id']}")
    assert (after["is_checking"], after["files_checked_at"]) == (False, None)


async def test_an_unreachable_queue_is_said_at_once(street, monkeypatch):
    def broken(**_):
        raise ConnectionError

    monkeypatch.setattr(work_on_version, "apply_async", broken)
    version = await street.call("POST", "", {})
    assert version["state"] == "failed"


# ---------------------------------------------------------------- keeping


async def test_a_deleted_version_leaves_nothing_but_its_number(street):
    first = await street.freeze()
    second = await street.freeze()
    found = await street.download(second, content="boxes", format="coco")
    path = settings.EXPORT_ROOT / street.world.row(exports, uuid.UUID(found["id"]))["artifact_path"]
    assert path.is_file()
    await street.call("DELETE", f"/{second['id']}")

    assert street.content(second) == []
    assert not path.exists()
    assert (await street.ask("GET", f"/{second['id']}")).status_code == 404
    third = await street.freeze()
    assert third["number"] == 3
    assert third["changes"]["number"] == first["number"]
    assert [v["number"] for v in (await street.call("GET"))["versions"]] == [3, 1]


async def test_the_files_can_be_checked_again(street, engine):
    version = await street.freeze()
    (street.share / street.shared[0]["file_path"]).write_bytes(b"another picture")
    (street.share / street.shared[1]["file_path"]).unlink()
    assert (await street.call("POST", f"/{version['id']}/check"))["is_checking"]
    assert await work(engine, uuid.UUID(version["id"])) is False
    checked = await street.call("GET", f"/{version['id']}")
    assert not checked["is_checking"]
    assert checked["file_problems"]["count"] == 2
    assert checked["files_checked_at"] > version["files_checked_at"]
    assert checked["state"] == "frozen"


async def test_only_the_note_can_be_changed(street):
    version = await street.freeze(note="Frist")
    edited = await street.call("PATCH", f"/{version['id']}", {"note": " First "})
    assert edited == {**version, "note": "First"}


async def test_the_list_can_be_searched(street):
    await street.freeze(note="Night batches")
    second = await street.freeze(note="100% checked")
    for search, numbers in {"night": [1], "version 2": [2], "%": [2], "zebra": []}.items():
        found = await street.call("GET", f"?search={search.replace('%', '%25')}")
        assert [v["number"] for v in found["versions"]] == numbers, search
    maker = str(street.team["maintainer"]["id"])
    found = await street.call("GET", f"?person={maker}&limit=1")
    assert (found["total"], len(found["versions"]), found["newest"]) == (2, 1, 2)
    assert [person["id"] for person in found["people"]] == [maker]
    pictures = (await street.call("GET", f"/previews?ids={second['id']}"))[second["id"]]
    assert [picture["filename"] for picture in pictures] == ["0.png", "1.png"]
    shapes = pictures[0]["annotation_summary"]
    assert (shapes["detection_count"], shapes["polygons"][0]["label_color"]) == (1, "#0000ff")


async def test_who_may_do_what(street):
    version = await street.freeze()
    path = f"/{version['id']}"
    body = {"content": "outlines", "format": "yolo"}
    for user in ("viewer", "annotator"):
        assert (await street.ask("GET", path, user=user)).status_code == 200
        assert (await street.ask("POST", f"{path}/downloads", body, user=user)).status_code == 200
        for method, where, what in (
            ("POST", "", {}),
            ("POST", "/preview", {}),
            ("PATCH", path, {"note": "x"}),
            ("DELETE", path, None),
            ("POST", f"{path}/check", None),
            ("POST", f"{path}/downloads", {**body, "connection_id": str(uuid.uuid4())}),
        ):
            assert (await street.ask(method, where, what, user=user)).status_code == 403, where
    assert (await street.ask("GET", path, user="outsider")).status_code == 403
    street.world.execute(
        update(project_members)
        .where(project_members.c.user_id == street.team["viewer"]["id"])
        .values(allowed_job_ids=[street.job["id"]])
    )
    assert (await street.ask("GET", path, user="viewer")).status_code == 403
    # A version of another project is not found through this one
    other = Street(street.client, street.world.engine, street.engine, street.share)
    foreign = await other.freeze()
    assert (await street.ask("GET", f"/{foreign['id']}")).status_code == 404
    response = await street.ask("GET", f"{path}/compare?from={foreign['id']}")
    assert response.status_code == 404


# ---------------------------------------------------------------- comparing


def shape(name="1", label="car", box=(0.1, 0.1, 0.5, 0.5), kind="box", **extra) -> dict:
    found = {"id": name, "label": label, "kind": kind, "source": "manual", **extra}
    return found if kind == "tag" else {**found, "box": list(box)}


@pytest.mark.parametrize(
    "before, after, kinds",
    [
        ([shape()], [shape()], {}),
        # Another job with the same picture: other ids, the same labels
        ([shape("1"), shape("1b")], [shape("2", source="model"), shape("2b")], {}),
        ([shape()], [shape(label="van")], {"relabelled": 1}),
        ([shape()], [shape(box=(0.1, 0.1, 0.5, 0.6))], {"moved": 1}),
        ([shape()], [shape("2", box=(0.1, 0.1, 0.5, 0.6))], {"moved": 1}),
        ([shape()], [shape("2", label="van")], {"relabelled": 1}),
        ([shape()], [shape("2", box=(0.6, 0.6, 0.9, 0.9))], {"added": 1, "removed": 1}),
        ([shape()], [shape(attributes={"color": "red"})], {"details": 1}),
        ([shape(kind="tag")], [shape("2", kind="tag", label="van")], {"added": 1, "removed": 1}),
        ([shape(), shape("2")], [shape("3")], {"removed": 1}),
        ([], [shape(), shape("2")], {"added": 2}),
    ],
)
def test_what_happened_to_the_labels_of_an_image(before, after, kinds):
    assert count_kinds(label_changes(before, after)) == kinds


def test_a_crowded_image_is_compared_quickly():
    def many(prefix, shift):
        return [
            shape(f"{prefix}{n}", box=(n / 1000 + shift, 0, n / 1000 + 0.01 + shift, 0.1))
            for n in range(500)
        ]

    begun = time.monotonic()
    kinds = count_kinds(label_changes(many("a", 0), many("b", 0.0001)))
    assert kinds == {"moved": 500}
    assert time.monotonic() - begun < 3


async def test_two_versions_are_compared(street):
    first = await street.freeze()
    world = street.world
    world.execute(
        update(segmentations)
        .where(segmentations.c.id == street.first["id"])
        .values(label_id=street.van["id"])
    )
    world.box(street.images[0], street.car, x_min=0.8, x_max=0.9)
    # Accepted by somebody else, but the same label: not a change
    world.execute(
        update(segmentations)
        .where(segmentations.c.image_id == street.images[1]["id"])
        .values(source="model:x", confidence=0.4)
    )
    world.execute(delete(images).where(images.c.id == street.images[2]["id"]))
    street.put(street.job, street.picture("cam/new.png"))

    body = {"limit": 8}
    planned = await street.call("POST", "/preview/changes", body)
    counts = {"new": 1, "changed": 1, "gone": 1, "same": 1}
    assert (planned["number"], planned["counts"]) == (1, counts)
    assert [(p["filename"], p["group"], p["kinds"]) for p in planned["pictures"]] == [
        ("new.png", "new", {}),
        ("0.png", "changed", {"relabelled": 1, "added": 1}),
    ]
    gone = await street.call("POST", "/preview/changes", {"group": "gone"})
    assert [picture["filename"] for picture in gone["pictures"]] == ["2.png"]

    second = await street.freeze()
    assert second["changes"] == {"number": 1, **counts}
    path, query = f"/{second['id']}/compare", f"?from={first['id']}"
    found = await street.call("GET", path + query)
    assert found["counts"] == counts
    assert found["kinds"] == {"relabelled": 1, "added": 1}
    assert [(row["name"], row["before"], row["after"]) for row in found["labels"]] == [
        ("Car", 2, 2),
        ("Van", 1, 2),
    ]

    listed = await street.call("GET", f"{path}/images{query}&group=changed&kind=added")
    assert (listed["total"], listed["images"][0]["changes"]) == (1, 2)
    none = await street.call("GET", f"{path}/images{query}&group=changed&kind=removed")
    assert none == {"images": [], "total": 0}
    for group, name in (("new", "new.png"), ("gone", "2.png")):
        listed = await street.call("GET", f"{path}/images{query}&group={group}")
        assert [image["filename"] for image in listed["images"]] == [name]

    image = await street.call("GET", f"{path}/images/{street.shared[0]['id']}{query}")
    assert sorted(change["kind"] for change in image["changes"]) == ["added", "relabelled"]
    assert len(image["before"]["shapes"]) == len(image["after"]["shapes"]) == 1
    new = await street.call("GET", f"{path}/images/{listed['images'][0]['id']}{query}")
    assert (new["after"], new["changes"]) == (None, [])
    missing = await street.ask("GET", f"{path}/images/{uuid.uuid4()}{query}")
    assert missing.status_code == 404

    response = await street.ask("GET", f"{path}/list{query}")
    lines = response.text.splitlines()
    assert lines[0].startswith("file_path,difference,relabelled,added")
    assert [line.split(",")[1:4] for line in lines[1:]] == [
        ["changed", "1", "1"],
        ["gone", "0", "0"],
        ["new", "0", "0"],
    ]
    same = await street.ask("GET", f"/{first['id']}/compare{query}")
    assert same.status_code == 400


async def test_another_split_or_another_file_is_a_change(street):
    first = await street.freeze()
    street.world.execute(update(tasks).where(tasks.c.id == street.task["id"]).values(split="val"))
    Image.new("RGB", (100, 80), "green").save(street.share / street.shared[1]["file_path"])
    second = await street.freeze()
    found = await street.call("GET", f"/{second['id']}/compare?from={first['id']}")
    assert found["counts"]["changed"] == 3
    assert found["kinds"] == {"split": 3, "file": 1}


# ---------------------------------------------------------------- downloads


async def test_every_label_is_in_every_format(street):
    street.world.insert(image_tags, image_id=street.images[2]["id"], label_id=street.van["id"])
    street.world.insert(image_tags, image_id=street.images[2]["id"], label_id=street.car["id"])
    version = await street.freeze()

    yolo = await street.archive(version, content="outlines", format="yolo", with_images=True)
    lines = yolo.read("labels/train/0.txt").decode().splitlines()
    assert [line.split()[0] for line in sorted(lines)] == ["0", "1"]
    assert all(len(line.split()) == 9 for line in lines)
    assert "images/train/2.png" in yolo.namelist()
    assert yolo.read("labels/train/2.txt") == b""

    boxes = await street.archive(version, content="boxes", format="yolo")
    lines = boxes.read("labels/train/0.txt").decode().splitlines()
    assert sorted(lines) == [
        "0 0.300000 0.300000 0.400000 0.400000",
        "1 0.400000 0.400000 0.400000 0.400000",
    ]
    assert not any(name.startswith("images/") for name in boxes.namelist())

    coco = await street.archive(version, content="boxes", format="coco")
    content = json.loads(coco.read("annotations_train.json"))
    assert (len(content["images"]), len(content["annotations"])) == (3, 3)
    assert "contributor" not in content["info"]

    tags = await street.archive(version, content="tags", format="csv")
    prefix = f"p{street.project['id']}/cam"
    assert tags.read("manifest.csv").decode().split() == [
        "file_path,class_name,split",
        f"{prefix}/0.png,,train",
        f"{prefix}/1.png,,train",
        f"{prefix}/2.png,Car,train",
        f"{prefix}/2.png,Van,train",
    ]
    for archive in (yolo, boxes, coco, tags):
        told = b"".join(archive.read(name) for name in ("version.json", "images.csv"))
        for person in ("maintainer", "owner"):
            assert street.team[person]["email"].encode() not in told
        assert json.loads(archive.read("version.json"))["checksum"] == version["checksum"]


async def test_coco_has_one_file_for_each_split(street):
    val = street.approved(street.world.task(street.project, split="val"))
    street.world.box(street.put(val, street.picture("v.png")), street.car)
    street.put(street.approved(street.world.task(street.project)), street.picture("n.png"))
    version = await street.freeze()
    coco = await street.archive(version, content="outlines", format="coco")
    assert {
        name: len(json.loads(coco.read(name))["images"])
        for name in coco.namelist()
        if name.startswith("annotations")
    } == {"annotations_train.json": 3, "annotations_val.json": 1, "annotations.json": 1}


async def test_the_same_request_gives_the_archive_that_is_there(street, queued):
    version = await street.freeze()
    body = {"content": "outlines", "format": "yolo"}
    first = await street.call("POST", f"/{version['id']}/downloads", body)
    assert (await street.call("POST", f"/{version['id']}/downloads", body))["id"] == first["id"]
    await _generate_export_with_engine(street.engine, first["id"])
    again = await street.call("POST", f"/{version['id']}/downloads", body, user="viewer")
    assert (again["id"], again["status"]) == (first["id"], "completed")
    other = await street.call("POST", f"/{version['id']}/downloads", {**body, "with_images": True})
    assert other["id"] != first["id"]
    # Somebody tidied up the folder of the archives
    row = street.world.row(exports, uuid.UUID(first["id"]))
    (settings.EXPORT_ROOT / row["artifact_path"]).unlink()
    assert (await street.call("POST", f"/{version['id']}/downloads", body))["id"] != first["id"]


async def test_downloads_are_counted_and_not_among_the_quick_exports(street):
    version = await street.freeze()
    found = await street.download(version, content="outlines", format="yolo")
    await street.fetch(found)
    await street.fetch(found)
    version = await street.call("GET", f"/{version['id']}")
    assert version["download_count"] == 2 and version["last_downloaded_at"]
    listed = await street.client.get(
        f"/api/v1/projects/{street.project['id']}/exports",
        headers=street.team["viewer"]["headers"],
    )
    assert listed.json()["data"]["total"] == 0


async def test_a_picture_that_was_replaced_is_never_handed_out(street):
    version = await street.freeze()
    (street.share / street.shared[0]["file_path"]).write_bytes(b"another picture")
    (street.share / street.shared[1]["file_path"]).unlink()
    found = await street.download(version, content="outlines", format="yolo", with_images=True)
    assert found["status"] == "failed"
    prefix = f"p{street.project['id']}/cam"
    assert found["error"] == (
        f"Since version 1 was frozen, 1 image file was changed ({prefix}/0.png) and 1 image file is missing ({prefix}/1.png). "
        "Put the files back, or download it without the image files."
    )
    assert not list(settings.EXPORT_ROOT.rglob("*.zip")) + list(
        settings.EXPORT_ROOT.rglob("*.part")
    )
    # The labels are as good as ever
    await street.archive(version, content="outlines", format="yolo")


async def test_a_version_whose_rows_were_tampered_with_is_not_handed_out(street):
    version = await street.freeze()
    street.world.execute(
        update(dataset_version_images)
        .where(dataset_version_images.c.version_id == uuid.UUID(version["id"]))
        .values(split="test")
    )
    found = await street.download(version, content="outlines", format="yolo")
    assert found["status"] == "failed" and "not what was frozen" in found["error"]


def bucket(street, owner="maintainer", **extra) -> dict:
    return street.world.insert(
        storage_connections,
        name="Data",
        bucket="street-data",
        access_key="key",
        secret_key=encrypt_secret("secret"),
        created_by=street.team[owner]["id"],
        **extra,
    )


async def test_a_version_is_sent_to_a_bucket(street, monkeypatch):
    sent = {}
    monkeypatch.setattr(
        S3Service, "put_file", lambda self, path, key: sent.update({key: path.read_bytes()}) or key
    )
    version = await street.freeze()
    where = bucket(street)
    body = {"content": "outlines", "format": "yolo", "connection_id": str(where["id"])}
    found = await street.download(version, **body)
    assert found["status"] == "completed"
    assert list(sent) == [found["key"]]
    assert found["key"].endswith("-yolo_seg.zip")
    # Another project can have the same name
    assert f"-{street.project['id']}/v1/" in found["key"]
    # The bucket has it, so the server does not keep it
    assert street.world.row(exports, uuid.UUID(found["id"]))["artifact_path"] is None
    assert not (settings.EXPORT_ROOT / str(street.project["id"]) / found["id"]).exists()

    mine = (await street.call("GET", f"/{version['id']}/details"))["buckets"]
    assert [(copy["bucket"], copy["key"]) for copy in mine] == [("street-data", found["key"])]
    # Somebody who may not see the connection does not learn its bucket
    theirs = (await street.call("GET", f"/{version['id']}/details", user="viewer"))["buckets"]
    assert [copy["bucket"] for copy in theirs] == [None]


async def test_a_bucket_of_somebody_else_is_not_found(street, engine, monkeypatch):
    version = await street.freeze()
    body = {"content": "outlines", "format": "yolo"}
    foreign = bucket(street, owner="outsider")
    response = await street.ask(
        "POST", f"/{version['id']}/downloads", {**body, "connection_id": str(foreign["id"])}
    )
    assert response.status_code == 404

    # Access that ends between asking and sending counts too
    monkeypatch.setattr(S3Service, "put_file", lambda *_: pytest.fail("must not be sent"))
    mine = bucket(street)
    found = await street.call(
        "POST", f"/{version['id']}/downloads", {**body, "connection_id": str(mine["id"])}
    )
    street.world.execute(
        update(storage_connections)
        .where(storage_connections.c.id == mine["id"])
        .values(created_by=street.team["outsider"]["id"])
    )
    await _generate_export_with_engine(engine, found["id"])
    state = await street.call("GET", f"/{version['id']}/downloads/{found['id']}")
    assert (state["status"], state["error"]) == (
        "failed",
        "The storage connection is not there any more",
    )


async def test_a_bucket_that_refuses_tells_no_secrets(street, monkeypatch):
    def refuse(*_):
        raise RuntimeError("key AKIA at http://internal")

    monkeypatch.setattr(S3Service, "put_file", refuse)
    version = await street.freeze()
    found = await street.download(
        version, content="outlines", format="yolo", connection_id=str(bucket(street)["id"])
    )
    assert found["status"] == "failed"
    assert found["error"].startswith("The bucket did not take the file")


@pytest.mark.slow
async def test_more_images_than_a_statement_takes_parameters(street, engine, monkeypatch):
    """Postgres takes 32,767 parameters. The files are not there, only their rows."""
    from sqlalchemy import text

    count = 33_000
    with street.world.engine.begin() as conn:
        conn.execute(
            text(
                "WITH s AS (INSERT INTO shared_images (file_path, filename, width, height) SELECT :p || n || '.png', n || '.png', 100, 80 FROM generate_series(1, :n) n RETURNING id, file_path, filename), i AS (INSERT INTO images (job_id, shared_image_id, filename, s3_key, width, height, sequence_number) SELECT :job, id, filename, file_path, 100, 80, 10 + row_number() over () FROM s RETURNING id) INSERT INTO detections (image_id, label_id, x_min, y_min, x_max, y_max) SELECT id, :label, 0.1, 0.1, 0.2, 0.2 FROM i"
            ),
            {
                "p": f"big{street.project['id']}/",
                "n": count,
                "job": street.job["id"],
                "label": street.car["id"],
            },
        )
    monkeypatch.setattr(dataset_version_worker, "checksum_of", lambda path: ("0" * 64, 1))
    monkeypatch.setattr(dataset_version_worker, "FILES_AT_ONCE", 5000)
    monkeypatch.setattr("app.services.dataset_version.missing_files", lambda paths: [])
    first = await street.freeze()
    assert (first["images"], first["label_count"]) == (count + 3, count + 3)
    street.world.execute(update(detections).values(x_max=0.3))
    planned = await street.call("POST", "/preview/changes", {})
    assert planned["counts"]["changed"] == count + 1
    second = await street.freeze()
    found = await street.call("GET", f"/{second['id']}/compare?from={first['id']}")
    assert found["kinds"] == {"moved": count + 1}
    monkeypatch.setattr(dataset_version_files, "to_json", lambda *_, **__: b"{}")
    await street.archive(second, content="boxes", format="coco")
