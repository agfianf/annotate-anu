"""Imports from CVAT that are started in the app: the server is a small one in memory that speaks CVAT's REST API."""

import asyncio
import base64
import json
import re
from io import BytesIO
from uuid import UUID

import httpx
import pytest
import pytest_asyncio
from PIL import Image
from sqlalchemy import event, select, text
from sqlalchemy.engine import URL
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import Pool

from app.integrations.cvat_api import CvatApi, CvatError, server_address, together
from app.models.activity import annotation_work, project_activity
from app.models.annotation import detections, image_tags, segmentations
from app.models.cvat_import import cvat_import_projects, cvat_imports
from app.models.image import images
from app.models.job import jobs
from app.models.project import projects
from app.repositories.cvat_import_run import WORK_LOCK
from app.services import cvat_import_run, cvat_import_worker
from app.tasks.cvat_import import work_on_cvat_imports
from tests.router_support import World, http_client

SIGN_IN = {
    "address": "http://cvat.example.com:8080/projects?page=1",
    "username": "ann",
    "password": "s3cret-word",
}
BASE = "/api/v1/cvat-imports"
DOWNLOADS = "cvat-downloads/cvat.example.com_8080"


def picture(width: int = 200, height: int = 100, turned: int | None = None) -> bytes:
    out, exif = BytesIO(), Image.Exif()
    if turned:
        exif[0x0112] = turned
    Image.new("RGB", (width, height), "red").save(out, "JPEG", exif=exif)
    return out.getvalue()


def person(number: int, name: str) -> dict:
    return {"id": number, "username": name}


class Cvat:
    """Project 5 with two tasks: one of two jobs, and one whose picture has the same name as one of the other."""

    def __init__(self):
        self.asked: list[str] = []
        self.pictures = {
            (11, 0): picture(),
            (11, 1): picture(turned=6),
            (11, 2): picture(),
            (12, 0): picture(300, 300),
        }
        self.names = {11: ["a/one.jpg", "a/two.jpg", "a/three.jpg"], 12: ["a/one.jpg"]}
        self.is_down = False
        labels = [
            {
                "id": 1,
                "name": "fruit",
                "color": "#ff0000",
                "attributes": [
                    {
                        "id": 7,
                        "name": "ripeness",
                        "input_type": "select",
                        "values": ["NA", "ripe"],
                        "default_value": "NA",
                    },
                    {
                        "id": 8,
                        "name": "note",
                        "input_type": "text",
                        "values": [""],
                        "default_value": "",
                    },
                ],
            }
        ]
        dates = {"created_date": "2026-01-02T03:04:05Z", "updated_date": "2026-01-03T03:04:05Z"}
        self.projects = [{"id": 5, "name": "Fruit", "bug_tracker": "", "labels": labels, **dates}]

        def task(number: int, name: str, size: int, segments: list) -> dict:
            return {
                "id": number,
                "name": name,
                "project_id": 5,
                "size": size,
                "data": number + 100,
                "mode": "annotation",
                "dimension": "2d",
                "subset": "Train",
                "assignee": None,
                "labels": labels,
                **dates,
                "segments": [
                    {
                        "start_frame": start,
                        "stop_frame": stop,
                        "jobs": [{"id": job, "status": status, "assignee": worker}],
                    }
                    for start, stop, job, status, worker in segments
                ],
            }

        self.tasks = [
            task(
                11,
                "first",
                3,
                [
                    (0, 1, 21, "annotation", person(3, "bob")),
                    (2, 2, 22, "completed", person(4, "nobody-here")),
                ],
            ),
            task(12, "second", 1, [(0, 0, 23, "annotation", None)]),
        ]
        values = [{"spec_id": 7, "value": "ripe"}, {"spec_id": 8, "value": ""}]
        self.annotations = {
            21: {
                "shapes": [
                    self.shape(31, 0, [20, 10, 60, 30], attributes=values),
                    self.shape(32, 1, [20, 10, 60, 30]),
                    self.shape(33, 1, [1, 1, 5, 5], kind="polyline"),
                ],
                "tags": [],
                "tracks": [{"id": 41, "frame": 0}],
            },
            22: {
                "shapes": [self.shape(34, 2, [0, 0, 100, 0, 100, 50], kind="polygon")],
                "tags": [
                    {"id": 51, "frame": 2, "label_id": 1, "source": "manual", "attributes": []}
                ],
                "tracks": [],
            },
            23: {"shapes": [], "tags": [], "tracks": []},
        }

    @staticmethod
    def shape(number: int, frame: int, points: list, kind="rectangle", attributes=()) -> dict:
        return {
            "id": number,
            "frame": frame,
            "label_id": 1,
            "type": kind,
            "points": points,
            "occluded": False,
            "z_order": 0,
            "group": 0,
            "source": "manual",
            "attributes": list(attributes),
        }

    def fetched(self) -> int:
        return sum("type=frame" in path for path in self.asked)

    def answer(self, request: httpx.Request) -> httpx.Response:
        assert request.method == "GET"
        self.asked.append(str(request.url))
        if self.is_down:
            raise httpx.ConnectError("refused")
        word = base64.b64encode(b"ann:s3cret-word").decode()
        if request.headers["authorization"] != f"Basic {word}":
            return httpx.Response(401, json={"detail": "Invalid username/password."})
        path = request.url.path.removeprefix("/api/v1")
        if path == "/users/self":
            return httpx.Response(200, json=person(9, "ann"))
        if path == "/users/3":
            return httpx.Response(200, json={**person(3, "bob"), "email": "bob@example.com"})
        if path in ("/projects", "/tasks"):
            found = self.projects if path == "/projects" else self.tasks
            page = int(request.url.params["page"])
            following = "more" if page < len(found) else None
            return httpx.Response(
                200, json={"next": following, "results": found[page - 1 : page] if found else []}
            )
        if re.fullmatch(r"/projects/(\d+)", path):
            return httpx.Response(200, json=self.projects[0])
        if found := re.fullmatch(r"/tasks/(\d+)/data/meta", path):
            sizes = {
                key: Image.open(BytesIO(content)).size for key, content in self.pictures.items()
            }
            number = int(found[1])
            return httpx.Response(
                200,
                json={
                    "frames": [
                        dict(
                            zip(("width", "height"), sizes.get((number, frame), (200, 100))),
                            name=name,
                        )
                        for frame, name in enumerate(self.names[number])
                    ]
                },
            )
        if found := re.fullmatch(r"/tasks/(\d+)/data", path):
            content = self.pictures.get((int(found[1]), int(request.url.params["number"])))
            if content is None:
                return httpx.Response(404, json="No such file or directory /home/django/share/x")
            return httpx.Response(200, content=content)
        if found := re.fullmatch(r"/jobs/(\d+)/annotations", path):
            return httpx.Response(200, json=self.annotations[int(found[1])])
        return httpx.Response(404, json={"detail": "Not found."})


@pytest.fixture(autouse=True)
def quick(monkeypatch):
    async def at_once(*_):
        pass

    monkeypatch.setattr("app.integrations.cvat_api.asyncio.sleep", at_once)
    monkeypatch.setattr(work_on_cvat_imports, "apply_async", lambda **_: None)


@pytest.fixture
def cvat(monkeypatch) -> Cvat:
    server = Cvat()
    monkeypatch.setattr(
        cvat_import_run,
        "CvatApi",
        lambda *sign_in: CvatApi(*sign_in, httpx.MockTransport(server.answer)),
    )
    return server


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


@pytest.fixture(scope="module")
def admin(world):
    return world.user("admin")


@pytest.fixture(scope="module", autouse=True)
def bob(world):
    return world.user(email="bob@example.com")


@pytest.fixture
async def api(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest_asyncio.fixture
async def engine(db_engine):
    url: URL = db_engine.url.set(drivername="postgresql+asyncpg")
    engine = create_async_engine(url)
    async with engine.begin() as connection:
        await connection.execute(text("TRUNCATE projects, shared_images, cvat_imports CASCADE"))
    yield engine
    await engine.dispose()


async def rows(engine, statement) -> list[dict]:
    async with engine.connect() as connection:
        return [dict(row) for row in (await connection.execute(statement)).mappings()]


async def start(api, admin, **more) -> dict:
    payload = {**SIGN_IN, "projects": [{"id": 5, "name": "Fruit"}], **more}
    response = await api.post(BASE, json=payload, headers=admin["headers"])
    assert response.json()["status_code"] == 201, response.text
    return response.json()["data"]


async def finish(api, admin, engine, cvat, share, import_id: str, seconds: float = 60) -> dict:
    for _ in range(20):
        if not await cvat_import_worker.work(
            engine, seconds, share, httpx.MockTransport(cvat.answer)
        ):
            break
    response = await api.get(f"{BASE}/{import_id}", headers=admin["headers"])
    return response.json()["data"]


async def test_the_list_shows_what_is_on_the_server(api, admin, engine, cvat):
    response = await api.post(f"{BASE}/projects", json=SIGN_IN, headers=admin["headers"])
    data = response.json()["data"]
    assert data["address"] == "http://cvat.example.com:8080"
    (project,) = data["projects"]
    assert (project["name"], project["tasks"], project["images"]) == ("Fruit", 2, 4)
    assert project["project_id"] is None


async def test_a_check_stores_nothing(api, admin, engine, cvat, tmp_path):
    started = await start(api, admin)
    assert (started["is_check"], started["status"]) == (True, "waiting")
    data = await finish(api, admin, engine, cvat, tmp_path, started["id"])
    assert (data["status"], data["error"], data["states"]) == ("done", None, {"checked": 1})
    report = data["projects"][0]["report"]
    assert report["counts"]["boxes"] == 2
    assert report["download"]["files"] == 4 and report["download"]["bytes"] > 1000
    assert report["missing"] == {"count": 0, "files": []}
    assert report["unknown_people"] == ["nobody-here"]
    assert {(row["kind"], row["count"]) for row in report["left_out"]} == {
        ("polyline", 1),
        ("track", 1),
    }
    assert await rows(engine, select(projects)) == []
    assert not any(tmp_path.iterdir())


async def test_an_import_brings_pictures_and_labels(api, admin, bob, engine, cvat, tmp_path):
    started = await start(api, admin, is_check=False)
    (kept,) = await rows(engine, select(cvat_imports))
    assert kept["secret"] and "s3cret-word" not in kept["secret"]

    data = await finish(api, admin, engine, cvat, tmp_path, started["id"])
    assert (data["status"], data["states"]) == ("done", {"imported": 1})
    assert "secret" not in data and "s3cret" not in json.dumps(data)
    (kept,) = await rows(engine, select(cvat_imports))
    assert kept["secret"] is None and kept["finished_at"]

    (project,) = await rows(engine, select(projects))
    assert (project["slug"], project["owner_id"]) == ("cvat-5-fruit", admin["id"])
    assert data["projects"][0]["project_id"] == project["id"]
    assert (tmp_path / DOWNLOADS / "111/raw/a/one.jpg").read_bytes() == cvat.pictures[11, 0]
    assert (tmp_path / DOWNLOADS / "112/raw/a/one.jpg").read_bytes() == cvat.pictures[12, 0]
    assert not list(tmp_path.rglob("*.part"))

    found = {row["s3_key"]: row for row in await rows(engine, select(images))}
    turned = found[f"{DOWNLOADS}/111/raw/a/two.jpg"]
    assert (turned["width"], turned["height"]) == (100, 200)
    boxes = {row["image_id"]: row for row in await rows(engine, select(detections))}
    straight = boxes[found[f"{DOWNLOADS}/111/raw/a/one.jpg"]["id"]]
    assert straight["attributes"] == {"ripeness": "ripe"}
    assert (straight["x_min"], straight["y_min"]) == (0.1, 0.1)
    # The picture lies on its side in CVAT, so its box turns with it. Nobody has set its attribute
    assert boxes[turned["id"]]["attributes"] == {"ripeness": "NA"}
    assert [boxes[turned["id"]][side] for side in ("x_min", "y_min", "x_max", "y_max")] == (
        pytest.approx([0.7, 0.1, 0.9, 0.3])
    )
    assert len(await rows(engine, select(segmentations))) == 1
    assert len(await rows(engine, select(image_tags))) == 1
    work = {row["status"]: row["assignee_id"] for row in await rows(engine, select(jobs))}
    assert work == {"in_progress": bob["id"], "completed": None, "pending": None}
    (entry,) = await rows(engine, select(project_activity))
    assert (entry["entity_type"], entry["action"]) == ("import", "completed")
    assert (entry["entity_name"], entry["actor_id"]) == (project["name"], admin["id"])
    assert entry["new_data"] == {"count": len(found), "jobs": 3}
    assert await rows(engine, select(annotation_work)) == []

    again = await start(api, admin, is_check=False)
    data = await finish(api, admin, engine, cvat, tmp_path, again["id"])
    assert (data["states"], data["projects"][0]["project_id"]) == ({"here": 1}, project["id"])


async def test_a_picture_that_is_here_is_not_fetched_again(
    api, admin, engine, cvat, tmp_path, monkeypatch
):
    monkeypatch.setattr(cvat_import_worker, "PICTURES", 1)
    started = await start(api, admin, is_check=False)
    lent = []
    monkeypatch.setattr(cvat_import_worker.time, "monotonic", lambda: len(lent))
    save = cvat_import_worker._save

    def slow(*args):
        lent.append(1)
        save(*args)

    monkeypatch.setattr(cvat_import_worker, "_save", slow)
    # Each slice has the time for two pictures, and the next one goes on where it ended
    data = await finish(api, admin, engine, cvat, tmp_path, started["id"], seconds=1)
    assert data["states"] == {"imported": 1}
    assert cvat.fetched() == 4


async def test_stopping_keeps_what_is_there(api, admin, engine, cvat, tmp_path, monkeypatch):
    monkeypatch.setattr(cvat_import_worker, "PICTURES", 1)
    started = await start(api, admin, is_check=False)
    stop = f"{BASE}/{started['id']}/stop"
    fetch = cvat_import_worker._Work._picture

    async def then_stop(self, key, place):
        found = await fetch(self, key, place)
        await api.post(stop, headers=admin["headers"])
        return found

    monkeypatch.setattr(cvat_import_worker._Work, "_picture", then_stop)
    data = await finish(api, admin, engine, cvat, tmp_path, started["id"])
    assert (data["status"], data["states"]) == ("stopped", {"stopped": 1})
    assert await rows(engine, select(projects)) == []
    assert (await rows(engine, select(cvat_imports)))[0]["secret"] is None
    assert cvat.fetched() == 1

    monkeypatch.setattr(cvat_import_worker._Work, "_picture", fetch)
    again = await start(api, admin, is_check=False)
    data = await finish(api, admin, engine, cvat, tmp_path, again["id"])
    assert (data["states"], cvat.fetched()) == ({"imported": 1}, 4)


async def test_lost_pictures_need_a_yes(api, admin, engine, cvat, tmp_path):
    del cvat.pictures[11, 2]
    checked = await start(api, admin)
    data = await finish(api, admin, engine, cvat, tmp_path, checked["id"])
    assert data["projects"][0]["report"]["missing"] == {"count": 1, "files": ["a/three.jpg"]}

    refused = await start(api, admin, is_check=False)
    data = await finish(api, admin, engine, cvat, tmp_path, refused["id"])
    assert (data["status"], data["states"]) == ("done", {"failed": 1})
    assert "1 of 4 pictures" in data["projects"][0]["message"]

    allowed = await start(api, admin, is_check=False, allow_missing_files=True)
    data = await finish(api, admin, engine, cvat, tmp_path, allowed["id"])
    assert data["states"] == {"imported": 1}


@pytest.mark.parametrize(
    "name", ["../../../../escaped.jpg", "a/../../../../base/one.jpg", "a/page.html"]
)
async def test_a_name_that_leads_elsewhere_is_not_written(api, admin, engine, cvat, tmp_path, name):
    share = tmp_path / "share"
    share.mkdir()
    cvat.names[12] = [name]
    started = await start(api, admin, is_check=False, allow_missing_files=True)
    await finish(api, admin, engine, cvat, share, started["id"])
    written = [path for path in tmp_path.rglob("*") if path.is_file()]
    assert len(written) == 3 and all(path.parent.match("raw/a") for path in written)


async def test_what_is_no_picture_is_not_kept(api, admin, engine, cvat, tmp_path):
    cvat.pictures[12, 0] = picture()
    started = await start(api, admin, is_check=False)
    answer = cvat.answer

    def a_page(request):
        found = answer(request)
        return (
            httpx.Response(200, text="<html>") if "/tasks/12/data?" in str(request.url) else found
        )

    cvat.answer = a_page
    data = await finish(api, admin, engine, cvat, tmp_path, started["id"])
    assert data["states"] == {"failed": 1}
    assert not (tmp_path / DOWNLOADS / "112").exists()


async def test_the_mounted_share_is_used_only_when_it_is_the_one_of_cvat(
    api, admin, engine, cvat, tmp_path
):
    mounted = tmp_path / "cvat-share/a"
    mounted.mkdir(parents=True)
    for frame, name in enumerate(("one", "two", "three")):
        (mounted / f"{name}.jpg").write_bytes(cvat.pictures[11, frame])
    started = await start(api, admin, is_check=False)
    data = await finish(api, admin, engine, cvat, tmp_path, started["id"])
    assert data["states"] == {"imported": 1}
    keys = {row["s3_key"] for row in await rows(engine, select(images))}
    assert keys == {
        "cvat-share/a/one.jpg",
        "cvat-share/a/two.jpg",
        "cvat-share/a/three.jpg",
        f"{DOWNLOADS}/112/raw/a/one.jpg",
    }


async def test_only_what_the_mounted_folder_lacks_is_downloaded(api, admin, engine, cvat, tmp_path):
    (tmp_path / "cvat-share/a").mkdir(parents=True)
    (tmp_path / "cvat-share/a/two.jpg").write_bytes(cvat.pictures[11, 1])
    (tmp_path / "cvat-data/112/raw/a").mkdir(parents=True)
    (tmp_path / "cvat-data/112/raw/a/one.jpg").write_bytes(cvat.pictures[12, 0])
    checked = await start(api, admin)
    data = await finish(api, admin, engine, cvat, tmp_path, checked["id"])
    assert data["projects"][0]["report"]["download"]["files"] == 2

    started = await start(api, admin, is_check=False)
    data = await finish(api, admin, engine, cvat, tmp_path, started["id"])
    assert data["states"] == {"imported": 1}
    assert {row["s3_key"] for row in await rows(engine, select(images))} == {
        f"{DOWNLOADS}/111/raw/a/one.jpg",
        "cvat-share/a/two.jpg",
        f"{DOWNLOADS}/111/raw/a/three.jpg",
        "cvat-data/112/raw/a/one.jpg",
    }


async def test_two_servers_with_the_same_numbers(api, admin, engine, cvat, tmp_path):
    """Every CVAT counts from 1, and the second one has other pictures under the same names."""
    started = await start(api, admin, is_check=False)
    await finish(api, admin, engine, cvat, tmp_path, started["id"])
    other = {**SIGN_IN, "address": "http://other.example.com"}
    cvat.projects[0]["created_date"] = "2025-06-07T08:09:10.123456Z"
    cvat.pictures[11, 0] = picture(200, 100, turned=3)

    response = await api.post(f"{BASE}/projects", json=other, headers=admin["headers"])
    assert response.json()["data"]["projects"][0]["project_id"] is None
    started = await start(api, admin, is_check=False, address=other["address"])
    data = await finish(api, admin, engine, cvat, tmp_path, started["id"])
    assert data["states"] == {"imported": 1}
    assert {row["slug"] for row in await rows(engine, select(projects))} == {
        "cvat-5-fruit",
        "cvat-5-fruit-2",
    }
    theirs = tmp_path / "cvat-downloads/other.example.com/111/raw/a/one.jpg"
    assert theirs.read_bytes() == cvat.pictures[11, 0]

    response = await api.post(f"{BASE}/projects", json=other, headers=admin["headers"])
    assert response.json()["data"]["projects"][0]["project_id"] == data["projects"][0]["project_id"]


async def test_tasks_without_a_project_are_told_apart_by_the_server(
    api, admin, engine, cvat, tmp_path
):
    for task in cvat.tasks:
        task["project_id"] = None
    rest = [{"id": 0, "name": "CVAT tasks without a project"}]
    started = await start(api, admin, is_check=False, projects=rest)
    data = await finish(api, admin, engine, cvat, tmp_path, started["id"])
    assert data["states"] == {"imported": 1}
    for address, is_here in ((SIGN_IN["address"], True), ("http://other.example.com", False)):
        response = await api.post(
            f"{BASE}/projects", json={**SIGN_IN, "address": address}, headers=admin["headers"]
        )
        found = {one["id"]: one["project_id"] for one in response.json()["data"]["projects"]}
        assert (found[0] is not None) == is_here


async def test_lost_pictures_are_asked_for_once(api, admin, engine, cvat, tmp_path, monkeypatch):
    """Also when reading the project alone takes a whole slice of time, so that each has one picture."""
    monkeypatch.setattr(cvat_import_worker, "PICTURES", 1)
    monkeypatch.setattr(cvat_import_worker.time, "monotonic", lambda: len(cvat.asked))
    cvat.pictures.clear()
    started = await start(api, admin, is_check=False, allow_missing_files=True)
    slices = 0
    while await cvat_import_worker.work(engine, 0.5, tmp_path, httpx.MockTransport(cvat.answer)):
        slices += 1
        assert slices < 10
        response = await api.get(f"{BASE}/{started['id']}", headers=admin["headers"])
        report = response.json()["data"]["projects"][0]["report"]
        assert report is None or report["missing"]["count"] == 4
    assert cvat.fetched() == 4
    data = await finish(api, admin, engine, cvat, tmp_path, started["id"])
    assert data["states"] == {"imported": 1}


async def test_an_outage_is_no_hidden_email(api, admin, engine, cvat, tmp_path):
    answer = cvat.answer

    def restarting(request):
        found = answer(request)
        return httpx.Response(502) if "/users/3" in str(request.url) else found

    cvat.answer = restarting
    started = await start(api, admin, is_check=False)
    data = await finish(api, admin, engine, cvat, tmp_path, started["id"])
    assert data["states"] == {"failed": 1}
    assert data["projects"][0]["message"] == "CVAT answered with an error (502)"
    assert await rows(engine, select(projects)) == []


async def test_what_is_left_of_failed_work_is_given_up():
    ended = []

    async def slow(number: int) -> None:
        try:
            await asyncio.Event().wait()
        finally:
            ended.append(number)

    async def broken() -> None:
        await asyncio.sleep(0)
        raise CvatError("no")

    with pytest.raises(CvatError):
        await together([slow(1), broken(), slow(2)])
    assert ended == [1, 2]


async def test_a_long_name_does_not_stop_the_others(api, admin, engine, cvat):
    long = {"id": 6, "name": "x" * 256}
    started = await start(api, admin, projects=[{"id": 5, "name": "Fruit"}, long])
    assert [len(project["name"]) for project in started["projects"]] == [5, 255]


async def test_no_connection_waits_for_cvat(api, admin, engine, cvat):
    answer, out, seen = cvat.answer, [], []

    def look(request):
        seen.append(len(out))
        return answer(request)

    def taken(connection, *_):
        out.append(connection)

    def given_back(connection, *_):
        if connection in out:
            out.remove(connection)

    cvat.answer = look
    event.listen(Pool, "checkout", taken)
    event.listen(Pool, "checkin", given_back)
    try:
        await api.post(f"{BASE}/projects", json=SIGN_IN, headers=admin["headers"])
        await start(api, admin)
    finally:
        event.remove(Pool, "checkout", taken)
        event.remove(Pool, "checkin", given_back)
    assert seen and not any(seen)


async def test_the_planner_knows_the_new_rows(api, admin, engine, cvat, tmp_path, monkeypatch):
    seen = []

    async def analyze(_, *tables):
        seen.append({table.name for table in tables})

    monkeypatch.setattr(cvat_import_worker, "analyze", analyze)
    checked = await start(api, admin)
    await finish(api, admin, engine, cvat, tmp_path, checked["id"])
    assert seen == []
    started = await start(api, admin, is_check=False)
    await finish(api, admin, engine, cvat, tmp_path, started["id"])
    (tables,) = seen
    assert {"images", "detections", "segmentations"} <= tables


async def test_a_full_disk_ends_the_project(api, admin, engine, cvat, tmp_path, monkeypatch):
    monkeypatch.setattr(cvat_import_worker, "SPARE_BYTES", 2**70)
    started = await start(api, admin, is_check=False)
    data = await finish(api, admin, engine, cvat, tmp_path, started["id"])
    assert data["states"] == {"failed": 1}
    assert "less than 5 GB" in data["projects"][0]["message"]


async def test_cvat_going_away_ends_the_import(api, admin, engine, cvat, tmp_path):
    started = await start(api, admin, is_check=False)
    cvat.is_down = True
    data = await finish(api, admin, engine, cvat, tmp_path, started["id"])
    assert (data["status"], data["states"]) == ("failed", {"stopped": 1})
    assert data["error"].startswith("No answer from http://cvat.example.com:8080")


async def test_who_is_no_admin_any_more_imports_nothing(api, world, engine, cvat, tmp_path):
    someone = world.user("admin")
    started = await start(api, someone, is_check=False)
    async with engine.begin() as connection:
        await connection.execute(
            text("UPDATE users SET role = 'member' WHERE id = :id"), {"id": someone["id"]}
        )
    another = world.user("admin")
    data = await finish(api, another, engine, cvat, tmp_path, started["id"])
    assert (data["status"], data["error"]) == ("failed", "Whoever started it is no admin any more")
    assert cvat.fetched() == 0


async def test_only_one_works_at_a_time(engine):
    async with engine.connect() as connection:
        await connection.execute(text(f"SELECT pg_advisory_lock({WORK_LOCK})"))
        with pytest.raises(cvat_import_worker.BusyError):
            await cvat_import_worker.work(engine)


async def test_a_queue_that_is_down_is_told(api, admin, engine, cvat, monkeypatch):
    def broken(**_):
        raise ConnectionError

    monkeypatch.setattr(work_on_cvat_imports, "apply_async", broken)
    started = await start(api, admin)
    assert (started["status"], started["error"]) == (
        "failed",
        "The background workers cannot be reached",
    )
    assert (await rows(engine, select(cvat_imports)))[0]["secret"] is None


async def test_a_wrong_sign_in_is_told(api, admin, engine, cvat):
    wrong = {**SIGN_IN, "password": "other"}
    for path, payload in (
        (f"{BASE}/projects", wrong),
        (BASE, {**wrong, "projects": [{"id": 5, "name": "Fruit"}]}),
    ):
        response = await api.post(path, json=payload, headers=admin["headers"])
        assert response.status_code == 400
        assert response.json()["message"] == "CVAT does not accept this username and password"
        assert "other" not in response.text
    assert await rows(engine, select(cvat_import_projects)) == []


async def test_only_admins(api, world, engine, cvat):
    member = world.user("member")
    for method, path, payload in (
        ("post", "/projects", SIGN_IN),
        ("post", "", {**SIGN_IN, "projects": [{"id": 5, "name": "Fruit"}]}),
        ("get", "", None),
        ("get", f"/{UUID(int=1)}", None),
        ("post", f"/{UUID(int=1)}/stop", None),
    ):
        response = await api.request(method, BASE + path, json=payload, headers=member["headers"])
        assert response.status_code == 403, path
    assert cvat.asked == []


@pytest.mark.parametrize(
    ("typed", "address"),
    [
        ("cvat.example.com:8080", "http://cvat.example.com:8080"),
        (" https://cvat.example.com/tasks/3/jobs/4?x=1 ", "https://cvat.example.com"),
        ("http://ann:word@cvat.example.com/", "http://cvat.example.com"),
        ("http://[::1]:8080/", "http://[::1]:8080"),
        ("ftp://cvat.example.com", None),
        ("file:///etc/passwd", None),
        ("http://", None),
        ("http://cvat:port/", None),
        ("http://[abc", None),
        ("http://cvat\u200b.example.com", None),
    ],
)
def test_addresses(typed, address):
    if address:
        assert server_address(typed) == address
    else:
        with pytest.raises(CvatError):
            server_address(typed)
