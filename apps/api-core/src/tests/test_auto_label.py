"""Models that look at many images on the server, from choosing the images to what came of them."""

import uuid
from datetime import datetime, timezone
from io import BytesIO

import httpx
import pytest
from PIL import Image
from sqlalchemy import update
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.models.annotation import detections
from app.models.auto_label import auto_label_images, auto_label_runs
from app.models.byom import registered_models
from app.models.data_management import project_images, shared_images
from app.models.image import images
from app.models.job import jobs
from app.models.prediction import prediction_runs, predictions
from app.models.project import labels, projects
from app.models.user import users
from app.schemas.inference.response import InferenceResponse, MaskPolygon
from app.services import auto_label_worker, model_finder
from app.services.auto_label_worker import work
from app.services.builtin_models import builtin_model
from app.services.inference_proxy import InferenceProxyService
from app.tasks.auto_label import work_on_auto_label
from tests.router_support import World, app


def answer(*boxes, labels=None, scores=None, masks=None) -> InferenceResponse:
    """What a model says about a picture of 100 by 80 pixels."""
    return InferenceResponse(
        num_objects=len(boxes),
        boxes=[list(box) for box in boxes],
        scores=scores or [0.9] * len(boxes),
        labels=labels,
        masks=masks or [],
        processing_time_ms=1,
    )


CAR, FAR_CAR = (10, 8, 30, 24), (60, 40, 90, 70)


class Proxy:
    """Stands in for the models. `says` maps a name to the answer or the error for it."""

    sam3_url = "http://sam3.test"

    def __init__(self, **says):
        self.says, self.asked, self.authorization = says, [], None
        self.before = None

    async def _reply(self, name):
        self.asked.append(name)
        if self.before:
            self.before(len(self.asked))
        reply = self.says.get(name, answer())
        if isinstance(reply, Exception):
            raise reply
        return reply

    async def text_prompt(self, _model, _content, name, media_type, prompt, *rest):
        self.authorization, self.file = rest[-1], (name, media_type)
        self.drawn_as = rest[1:3]
        return await self._reply(prompt)

    async def auto_detect(self, _model, _content, _name, _type, _threshold, classes, _shown):
        self.classes = classes
        return await self._reply("everything")


def http_error(status: int) -> httpx.HTTPStatusError:
    request = httpx.Request("POST", "http://secret-host.test")
    return httpx.HTTPStatusError(
        "x", request=request, response=httpx.Response(status, request=request)
    )


class Street:
    """A project with pictures in a job, and one in no task."""

    def __init__(self, client, db_engine, engine, share, count=3):
        self.client, self.world, self.engine, self.share = client, World(db_engine), engine, share
        self.team = self.world.team()
        self.project = self.team["project"]
        self.url = f"/api/v1/projects/{self.project['id']}/auto-label"
        self.task = self.world.task(self.project)
        self.job = self.world.job(self.task)
        self.car, self.van = (
            self.world.label(self.project, "Car"),
            self.world.label(self.project, "Van"),
        )
        self.images = [self.picture(self.job, i) for i in range(count)]

    def picture(self, job, number=0) -> dict:
        name = f"{uuid.uuid4().hex}.png"
        Image.new("RGB", (100, 80)).save(self.share / name)
        shared = self.world.insert(
            shared_images, file_path=name, filename=name, width=100, height=80
        )
        self.world.insert(
            project_images, project_id=self.project["id"], shared_image_id=shared["id"]
        )
        if not job:
            return shared
        return self.world.image(
            job, sequence_number=number, shared_image_id=shared["id"], s3_key=name, filename=name
        )

    async def ask(self, method, path, body=None, user="maintainer"):
        return await self.client.request(
            method, f"{self.url}{path}", json=body, headers=self.team[user]["headers"]
        )

    async def call(self, *args, **kwargs):
        response = await self.ask(*args, **kwargs)
        assert response.is_success, response.text
        return response.json()["data"]

    def body(self, names=None, which="all", percent=50, model="sam3", **choice) -> dict:
        names = names or {"car": self.car}
        return {
            "model_id": model,
            "names": [{"name": n, "label_id": str(label["id"])} for n, label in names.items()],
            "images": {"which": which, **choice},
            "percent": percent,
        }

    async def start(self, **body) -> dict:
        return await self.call("POST", "/runs", self.body(**body))

    async def run(self, run) -> dict:
        return await self.call("GET", f"/runs/{run['id']}")

    async def details(self, run) -> dict:
        return await self.call("GET", f"/runs/{run['id']}/details")

    async def work(self, proxy, **options) -> bool:
        return await work(self.engine, proxy, **options)

    def states(self, run) -> list[str]:
        rows = self.world.rows(
            auto_label_images, auto_label_images.c.run_id == uuid.UUID(run["id"])
        )
        return [row["state"] for row in sorted(rows, key=lambda row: row["position"])]


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


@pytest.fixture
def queued(monkeypatch):
    calls = []
    monkeypatch.setattr(work_on_auto_label, "apply_async", lambda **_: calls.append(1))
    return calls


@pytest.fixture
async def street(db_engine, engine, queued, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "SHARE_ROOT", tmp_path)
    monkeypatch.setattr(auto_label_worker, "PATIENCE", (0, 0))
    # The line is one for the whole database, which the tests share
    World(db_engine).execute(
        update(auto_label_runs)
        .where(auto_label_runs.c.status.in_(("waiting", "running")))
        .values(status="stopped")
    )
    models = [Proxy()]

    async def with_state(scope, receive, send):
        scope.setdefault("state", {}).update(engine=engine, inference_proxy=models[0])
        await app(scope, receive, send)

    transport = httpx.ASGITransport(app=with_state, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        street = Street(client, db_engine, engine, tmp_path)
        street.models = models
        yield street


# ---------------------------------------------------------------- choosing images


async def test_a_choice_says_how_many_images_and_which_are_left_out(street):
    street.world.box(street.images[0], street.car)
    street.picture(None)
    approved = street.world.job(street.task, sequence_number=1, status="approved")
    street.picture(approved)

    async def count(**images):
        found = await street.call("POST", "/selection", {"images": images})
        assert len(found["samples"]) == min(found["count"], 5)
        return found["count"], found["in_no_task"], found["in_approved_jobs"]

    assert await count(which="all") == (3, 1, 1)
    assert await count(which="unlabelled") == (2, 1, 1)
    assert await count(which="tasks", task_ids=[street.task["id"]]) == (3, 0, 1)
    assert await count(which="tasks", task_ids=[street.task["id"] + 1000]) == (0, 0, 0)
    filters = {"filters": {"image_uids": [str(street.images[0]["shared_image_id"])]}}
    assert await count(which="chosen", scope=filters) == (1, 0, 0)
    everything_else = {
        "filters": {},
        "excluded_image_ids": [str(street.images[0]["shared_image_id"])],
    }
    assert await count(which="chosen", scope=everything_else) == (2, 1, 1)


async def test_other_samples_come_with_another_seed(street):
    for number in range(12):
        street.picture(street.job, 10 + number)

    async def samples(seed):
        found = await street.call("POST", "/selection", {"images": {"which": "all"}, "seed": seed})
        return [sample["id"] for sample in found["samples"]]

    assert await samples("a") == await samples("a")
    assert await samples("a") != await samples("b")


async def test_archived_tasks_and_jobs_are_left_alone(street):
    street.world.execute(update(jobs).where(jobs.c.id == street.job["id"]).values(is_archived=True))
    found = await street.call("POST", "/selection", {"images": {"which": "all"}})
    assert found["count"] == 0
    response = await street.ask("POST", "/runs", street.body())
    assert (response.status_code, response.json()["message"]) == (
        400,
        "None of these images can be labelled",
    )
    assert (await street.call("GET", "/runs"))["active"] == []


# ---------------------------------------------------------------- trying


async def test_trying_a_model_keeps_nothing(street):
    proxy = Proxy(car=answer(CAR, FAR_CAR, scores=[0.9, 0.2]), van=answer(CAR, scores=[0.4]))
    body = {
        "model_id": "sam3",
        "names": ["car", "van", "CAR"],
        "image_id": str(street.images[0]["id"]),
    }
    before = street.world.count(predictions)
    found = await _with_proxy(street, proxy, "/try", body)
    assert [(s["name"], s["confidence"], s["x_min"], s["y_max"]) for s in found["shapes"]] == [
        ("car", 0.9, 0.1, 0.3),
        ("van", 0.4, 0.1, 0.3),
    ]
    # SAM3 hears who asks
    assert proxy.asked == ["car", "van"]
    assert proxy.authorization == street.team["maintainer"]["headers"]["Authorization"]
    assert street.world.count(predictions) == before


async def _with_proxy(street, proxy, path, body, expect=None):
    """A request to a server whose models are `proxy`."""
    street.models[0] = proxy
    response = await street.ask("POST", path, body)
    if expect:
        assert response.status_code == expect, response.text
        return response.json()["message"]
    assert response.is_success, response.text
    return response.json()["data"]


async def test_trying_reports_what_went_wrong(street):
    body = {"model_id": "sam3", "names": ["car"], "image_id": str(street.images[0]["id"])}
    message = await _with_proxy(street, Proxy(car=http_error(503)), "/try", body, 502)
    assert "HTTP 503" in message and "secret-host" not in message
    (street.share / street.images[0]["s3_key"]).write_bytes(b"no picture")
    assert "not a picture" in await _with_proxy(street, Proxy(), "/try", body, 422)
    (street.share / street.images[0]["s3_key"]).unlink()
    assert "missing" in await _with_proxy(street, Proxy(), "/try", body, 422)
    # An image of another project
    other = street.world.reviewable()["images"][0]
    body["image_id"] = str(other["id"])
    await _with_proxy(street, Proxy(), "/try", body, 404)


# ---------------------------------------------------------------- a run from start to end


async def test_a_run_leaves_suggestions_and_no_labels(street, queued):
    run = await street.start(names={"car": street.car, "minivan": street.van})
    assert (run["status"], run["ahead"], run["name"]) == ("waiting", 0, "car, minivan")
    assert run["images"] == {"total": 3, "done": 0, "failed": 0} and queued == [1]

    proxy = Proxy(car=answer(CAR, FAR_CAR, scores=[0.9, 0.3]), minivan=answer(FAR_CAR))
    assert await street.work(proxy) is False
    run = await street.run(run)
    assert (run["status"], run["suggested"], run["known"]) == ("done", 6, 0)
    assert run["images"] == {"total": 3, "done": 3, "failed": 0} and run["finished_at"]
    assert proxy.authorization.startswith("Bearer ")

    shown = await street.client.get(
        f"/api/v1/images/{street.images[0]['id']}/annotations",
        headers=street.team["annotator"]["headers"],
    )
    data = shown.json()["data"]
    assert len(data["predictions"]) == 2 and data["detections"] == []
    assert street.world.count(detections, detections.c.image_id == street.images[0]["id"]) == 0


async def test_a_second_run_suggests_nothing_twice(street):
    proxy = Proxy(car=answer(CAR))
    await street.start()
    await street.work(proxy)
    again = await street.start()
    await street.work(proxy)
    again = await street.run(again)
    assert (again["suggested"], again["known"]) == (0, 3)


async def test_two_names_for_one_label_give_one_suggestion(street):
    run = await street.start(names={"car": street.car, "vehicle": street.car, "van": street.van})
    near = (10, 8, 30.5, 24)
    await street.work(Proxy(car=answer(CAR, scores=[0.7]), vehicle=answer(near), van=answer(CAR)))
    # The van is another label, so it stays beside the car
    assert (await street.run(run))["suggested"] == 6
    kept = street.world.rows(predictions, predictions.c.run_id == uuid.UUID(run["id"]))
    assert {row["confidence"] for row in kept} == {0.9}


async def test_a_run_goes_on_when_whoever_started_it_changes_their_password(street):
    starter = street.team["maintainer"]

    class Sam3(Proxy):
        """Lets in whom api-core lets in, as the real one does."""

        refused = 0

        async def text_prompt(self, *args):
            if len(self.asked) == 1 and not self.refused:
                changed = {"password_changed_at": datetime.now(timezone.utc)}
                street.world.execute(
                    update(users).where(users.c.id == starter["id"]).values(**changed)
                )
            me = await street.client.get("/api/v1/auth/me", headers={"Authorization": args[-1]})
            if me.status_code != 200:
                self.refused += 1
                raise http_error(me.status_code)
            return await super().text_prompt(*args)

    run, proxy = await street.start(), Sam3(car=answer(CAR))
    await street.work(proxy)
    assert proxy.refused == 1
    [row] = street.world.rows(auto_label_runs, auto_label_runs.c.id == uuid.UUID(run["id"]))
    assert row["status"] == "done"
    assert street.states(run) == ["done"] * 3


async def test_what_the_worker_asks_a_model_with_classes(street):
    """The classes are matched whatever their capitals, and those nobody asked for are left out."""
    run = await street.start(names={"car": street.car}, model="mock-detector")
    proxy = Proxy(everything=answer(CAR, FAR_CAR, labels=["Car", "dog"]))
    await street.work(proxy)
    assert proxy.asked == ["everything"] * 3
    assert (await street.run(run))["suggested"] == 3


async def test_outlines_are_the_largest_part_of_a_mask():
    model = builtin_model("sam3", "http://x")
    speck, body = [[0, 0], [1, 0], [1, 1]], [[10, 8], [30, 8], [30, 24], [10, 24]]
    masks = [MaskPolygon(polygons=[speck, body], area=1), MaskPolygon(polygons=[], area=0)]
    picture = Image.new("RGB", (100, 80))
    picture.save(content := BytesIO(), "PNG")
    shapes, _ = await model_finder.find_objects(
        Proxy(car=answer(CAR, FAR_CAR, masks=masks)),
        model,
        content.getvalue(),
        ["car"],
        50,
        None,
        {},
    )
    # One too small for an outline is left out, as on the annotation page
    assert [shape["polygon"][0] for shape in shapes] == [(0.1, 0.1)]


async def test_a_run_and_its_trial_draw_what_the_project_says(street):
    """The form of a run does not ask for these. A run keeps them as they were when it started."""
    settings = {"shape": "bbox", "mask_percent": 30, "tolerance": 0}

    def say(values):
        street.world.execute(
            update(projects)
            .where(projects.c.id == street.project["id"])
            .values(model_settings={"sam3": values})
        )

    outline = MaskPolygon(polygons=[[[10, 8], [30, 8], [30, 24], [10, 24]]], area=320)
    proxy = Proxy(car=answer(CAR, masks=[outline]))
    say(settings)
    trial = {"model_id": "sam3", "names": ["car"], "image_id": str(street.images[0]["id"])}
    shapes = (await _with_proxy(street, proxy, "/try", trial))["shapes"]
    assert [shape["polygon"] for shape in shapes] == [None] and proxy.drawn_as == (0.3, 0)
    proxy.drawn_as = None
    run = await street.start()
    say({"shape": "polygon"})
    await street.work(proxy)
    assert proxy.drawn_as == (0.3, 0)
    found = street.world.rows(predictions, predictions.c.label_id == street.car["id"])
    assert len(found) == 3 and not any(row["polygon"] for row in found)
    assert (await street.run(run))["suggested"] == 3

    # Nothing said: as before there were settings
    say({})
    await street.start(which="all")
    await street.work(proxy)
    assert proxy.drawn_as == (model_finder.MASK_THRESHOLD, model_finder.SIMPLIFY)


# ---------------------------------------------------------------- the line


async def test_runs_wait_for_each_other(street):
    first, second = await street.start(), await street.start(names={"van": street.van})
    assert second["ahead"] == 1
    proxy = Proxy()
    await street.work(proxy)
    assert proxy.asked == ["car"] * 3 + ["van"] * 3
    listed = await street.call("GET", "/runs")
    assert listed["active"] == [] and listed["models"] == ["SAM3"]
    assert [run["id"] for run in listed["earlier"]] == [second["id"], first["id"]]


async def test_a_slice_hands_over_and_the_next_goes_on(street, monkeypatch):
    run = await street.start()
    clock = [0.0]
    monkeypatch.setattr(auto_label_worker.time, "monotonic", lambda: clock[0])

    def tick(_):
        clock[0] += 10

    proxy = Proxy(car=answer(CAR))
    proxy.before = tick
    assert await street.work(proxy, seconds=5) is True
    assert street.states(run) == ["done", "waiting", "waiting"]
    halfway = await street.run(run)
    assert (halfway["status"], halfway["seconds_left"]) == ("running", 20)
    assert await street.work(proxy, seconds=500) is False
    assert len(proxy.asked) == 3 and (await street.run(run))["status"] == "done"


async def test_only_one_worker_works(street):
    await street.start()
    proxy, inside = Proxy(car=answer(CAR)), []

    async def second(*_):
        inside.append(await street.work(Proxy()))
        return answer(CAR)

    proxy.text_prompt = second
    await street.work(proxy)
    assert inside == [False] * 3


async def test_stop_and_continue(street):
    run = await street.start()
    proxy = Proxy(car=answer(CAR))
    stop = update(auto_label_runs).values(status="stopped")
    proxy.before = lambda n: (
        n == 2 and street.world.execute(stop.where(auto_label_runs.c.id == uuid.UUID(run["id"])))
    )
    await street.work(proxy)
    # The image it was looking at is still finished
    assert street.states(run) == ["done", "done", "waiting"]
    assert (await street.run(run))["status"] == "stopped"

    await street.call("POST", f"/runs/{run['id']}/continue", {})
    assert (await street.ask("POST", f"/runs/{run['id']}/continue", {})).status_code == 409
    await street.work(proxy)
    done = await street.run(run)
    assert (done["status"], done["suggested"], len(proxy.asked)) == ("done", 3, 3)
    assert (await street.ask("POST", f"/runs/{run['id']}/stop")).status_code == 409
    assert (await street.ask("POST", f"/runs/{run['id']}/continue", {})).status_code == 409


async def test_stopping_says_who(street):
    run = await street.start()
    stopped = await street.call("POST", f"/runs/{run['id']}/stop", user="owner")
    assert stopped["stopped_by"] == street.team["owner"]["full_name"]
    assert stopped["created_by"] == street.team["maintainer"]["full_name"]
    proxy = Proxy()
    await street.work(proxy)
    assert proxy.asked == []


async def test_a_run_that_cannot_be_queued_says_so(street, monkeypatch):
    def refuse(**_):
        raise ConnectionError("no broker")

    monkeypatch.setattr(work_on_auto_label, "apply_async", refuse)
    run = await street.start()
    assert run["status"] == "failed" and "background worker" in run["error"]


# ---------------------------------------------------------------- when things go wrong


async def test_a_broken_picture_does_not_hold_up_the_rest(street):
    run = await street.start()
    broken = street.share / street.images[1]["s3_key"]
    kept = broken.read_bytes()
    broken.write_bytes(b"no picture")
    await street.work(Proxy(car=answer(CAR)))
    done = await street.run(run)
    assert (done["status"], done["images"]) == ("done", {"total": 3, "done": 2, "failed": 1})
    failures = (await street.details(run))["failures"]
    assert failures == [
        {
            "filename": street.images[1]["filename"],
            "error": "The file is not a picture that can be read",
        }
    ]
    broken.write_bytes(kept)
    await street.call("POST", f"/runs/{run['id']}/continue", {"retry_failed": True})
    proxy = Proxy(car=answer(CAR))
    await street.work(proxy)
    assert len(proxy.asked) == 1 and (await street.run(run))["suggested"] == 3


async def test_pictures_that_are_cut_off_are_not_the_fault_of_the_model(street):
    for number in range(4):
        street.picture(street.job, 10 + number)
    run = await street.start()
    for path in street.share.glob("*.png"):
        path.write_bytes(path.read_bytes()[:-60])
    await street.work(Proxy(car=http_error(500)))
    done = await street.run(run)
    assert (done["status"], done["images"]["failed"]) == ("done", 7)
    assert "damaged" in (await street.details(run))["failures"][0]["error"]


async def test_a_model_that_is_out_fails_the_run_and_not_the_images(street):
    run = await street.start()
    request = httpx.Request("POST", "http://secret-host.test")
    proxy = Proxy(car=httpx.ConnectError("secret-host refused", request=request))
    await street.work(proxy)
    failed = await street.run(run)
    assert failed["status"] == "failed" and failed["error"].endswith("does not answer")
    assert "secret-host" not in failed["error"]
    # Asked three times, about one image
    assert len(proxy.asked) == 3 and street.states(run) == ["waiting"] * 3


async def test_a_model_that_only_makes_errors_fails_the_run(street):
    for number in range(4):
        street.picture(street.job, 10 + number)
    run = await street.start()
    proxy = Proxy(car=http_error(500))
    await street.work(proxy)
    failed = await street.run(run)
    assert (failed["status"], len(proxy.asked)) == ("failed", 5)
    assert street.states(run) == ["waiting"] * 7


async def test_one_error_of_the_model_fails_one_image(street):
    run = await street.start()
    proxy = Proxy()
    proxy.before = lambda n: proxy.says.update(car=http_error(500) if n == 2 else answer(CAR))
    await street.work(proxy)
    assert street.states(run) == ["done", "failed", "done"]
    assert (await street.run(run))["status"] == "done"


async def test_a_label_deleted_meanwhile_is_left_out(street):
    run = await street.start(names={"car": street.car, "van": street.van})
    gone = labels.delete().where(labels.c.id == street.van["id"])
    proxy = Proxy(car=answer(CAR), van=answer(FAR_CAR))
    proxy.before = lambda n: n == 2 and street.world.execute(gone)
    await street.work(proxy)
    assert (await street.run(run))["suggested"] == 3
    street.world.execute(labels.delete().where(labels.c.id == street.car["id"]))
    second = street.world.label(street.project, "Bus")
    third = await street.start(names={"bus": second})
    street.world.execute(labels.delete().where(labels.c.id == second["id"]))
    await street.work(proxy)
    assert (await street.run(third))["error"] == "None of its labels exists any more"


async def test_a_job_approved_meanwhile_is_left_alone(street):
    run = await street.start()
    street.world.execute(
        update(jobs).where(jobs.c.id == street.job["id"]).values(status="approved")
    )
    proxy = Proxy(car=answer(CAR))
    await street.work(proxy)
    assert proxy.asked == [] and street.states(run) == ["failed"] * 3


async def test_a_run_ends_with_the_rights_of_who_started_it(street):
    run = await street.start()
    street.world.execute(
        update(users).where(users.c.id == street.team["maintainer"]["id"]).values(is_active=False)
    )
    proxy = Proxy(car=answer(CAR))
    await street.work(proxy)
    failed = await street.call("GET", f"/runs/{run['id']}", user="owner")
    assert proxy.asked == [] and failed["status"] == "failed"
    # Somebody who may lets it go on in their name
    await street.call("POST", f"/runs/{run['id']}/continue", {}, user="owner")
    await street.work(proxy)
    assert (await street.call("GET", f"/runs/{run['id']}", user="owner"))["status"] == "done"


# ---------------------------------------------------------------- what is refused


async def test_only_maintainers_start_runs_and_others_do_not_see_them(street):
    run = await street.start()
    for user in ("annotator", "viewer"):
        assert (await street.ask("POST", "/runs", street.body(), user=user)).status_code == 403
        assert (await street.ask("POST", f"/runs/{run['id']}/stop", user=user)).status_code == 403
        assert (await street.ask("DELETE", f"/runs/{run['id']}/open", user=user)).status_code == 403
    for path in ("/runs", f"/runs/{run['id']}", f"/runs/{run['id']}/details"):
        assert (await street.ask("GET", path, user="outsider")).status_code in (403, 404)
        assert (await street.ask("GET", path, user="viewer")).status_code == 200


async def test_a_run_of_another_project_is_not_there(street):
    run = await street.start()
    other = street.world.project(street.team["maintainer"])
    url = f"/api/v1/projects/{other['id']}/auto-label/runs"
    headers = street.team["maintainer"]["headers"]
    for path in (f"/{run['id']}", f"/{run['id']}/details"):
        assert (await street.client.get(url + path, headers=headers)).status_code == 404
    pictures = await street.client.get(f"{url}/previews?ids={run['id']}", headers=headers)
    assert pictures.json()["data"] == {}


async def test_what_cannot_be_started(street):
    async def message(**body):
        response = await street.ask("POST", "/runs", street.body(**body))
        assert not response.is_success
        return response.status_code, response.json()["message"]

    assert await message(model="nowhere") == (400, "The model is not registered any more")
    assert (await message(model="mock-classifier"))[0] == 400
    foreign = street.world.label(street.world.project(street.team["owner"]))
    assert (await message(names={"car": foreign}))[0] == 404
    assert (await message(names={f"n{i}": street.car for i in range(51)}))[0] == 400
    assert (await message(names={"car": street.car, " CAR": street.car}))[0] == 422
    assert (await message(which="tasks"))[0] == 422
    street.world.execute(
        update(projects)
        .where(projects.c.id == street.project["id"])
        .values(allowed_model_ids=["another"])
    )
    status, text = await message()
    assert status == 400 and "limited to other models" in text


# ---------------------------------------------------------------- what came of it


async def test_details_count_what_people_decided(street):
    run = await street.start(names={"car": street.car, "van": street.van})
    await street.work(Proxy(car=answer(CAR), van=answer(FAR_CAR)))
    of_car = sorted(
        street.world.rows(predictions, predictions.c.label_id == street.car["id"]),
        key=lambda row: str(row["image_id"]),
    )
    of_van = street.world.rows(predictions, predictions.c.label_id == street.van["id"])

    def decide(row, state, label=None):
        street.world.execute(
            update(predictions).where(predictions.c.id == row["id"]).values(state=state)
        )
        if label:
            image = {"id": row["image_id"]}
            street.world.box(image, label, prediction_id=row["id"])

    decide(of_car[0], "accepted", street.car)
    decide(of_car[1], "corrected", street.car)  # another shape, so the model was right
    decide(of_car[2], "corrected", street.van)  # another label, so it was not
    decide(of_van[0], "rejected")

    found = await street.details(run)
    numbers = {key: found[key] for key in ("accepted", "corrected", "rejected", "open", "right")}
    assert numbers == {"accepted": 1, "corrected": 2, "rejected": 1, "open": 2, "right": 2}
    by_label = {
        row["name"]: (row["suggested"], row["decided"], row["right"]) for row in found["labels"]
    }
    assert by_label == {"Car": (3, 3, 2), "Van": (3, 1, 0)}
    assert [(job["job_id"], job["open"]) for job in found["jobs"]] == [(street.job["id"], 2)]
    open_ones = [row for row in of_van if row["id"] != of_van[0]["id"]]
    first = min(
        (street.world.row(images, row["image_id"]) for row in open_ones),
        key=lambda image: image["sequence_number"],
    )
    assert found["jobs"][0]["image_id"] == str(first["id"])
    assert found["choice"]["which"] == "all"

    removed = await street.call("DELETE", f"/runs/{run['id']}/open")
    assert removed == {"removed": 2}
    after = await street.details(run)
    assert (after["open"], after["right"], after["jobs"], after["job_count"]) == (0, 2, [], 0)


async def test_open_suggestions_stay_while_the_run_works(street):
    run = await street.start()
    assert (await street.ask("DELETE", f"/runs/{run['id']}/open")).status_code == 409


async def test_pictures_show_what_was_found_last(street):
    run = await street.start()
    assert len((await street.call("GET", f"/runs/previews?ids={run['id']}"))[run["id"]]) == 3
    proxy = Proxy()
    proxy.before = lambda n: proxy.says.update(car=answer(CAR) if n == 2 else answer())
    await street.work(proxy)
    shown = (await street.call("GET", f"/runs/previews?ids={run['id']}&limit=1"))[run["id"]]
    assert shown[0]["id"] == str(street.images[1]["id"])
    box = shown[0]["annotation_summary"]["bboxes"][0]
    assert (box["label_name"], box["x_min"], box["y_max"]) == ("Car", 0.1, 0.3)


async def test_the_list_is_searched_and_paged(street):
    runs = [await street.start(names={name: street.car}) for name in ("car", "red car", "50%")]
    await street.work(Proxy())

    async def names(query):
        found = await street.call("GET", f"/runs?{query}")
        return [run["name"] for run in found["earlier"]], found["total_earlier"]

    assert len(runs) == 3
    assert await names("search=CAR") == (["red car", "car"], 2)
    assert await names("search=%25") == (["50%"], 1)
    assert await names("limit=1&offset=1") == (["red car"], 3)
    assert await names("model=Nobody") == ([], 0)
    starter, other = street.team["maintainer"], street.team["owner"]
    assert (await names(f"person={starter['id']}"))[1] == 3
    assert (await names(f"person={other['id']}"))[1] == 0
    people = (await street.call("GET", "/runs"))["people"]
    assert people == [{"id": str(starter["id"]), "name": starter["full_name"]}]


async def test_a_picture_too_large_to_open_does_not_hold_up_the_rest(street, monkeypatch):
    Image.new("RGB", (400, 300)).save(street.share / street.images[0]["s3_key"])
    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 10_000)
    run = await street.start()
    await street.work(Proxy(car=answer(CAR)))
    run = await street.run(run)
    assert (run["status"], run["error"]) == ("done", None)
    assert run["images"] == {"total": 3, "done": 2, "failed": 1}
    response = await street.ask(
        "POST",
        "/try",
        {"model_id": "sam3", "names": ["car"], "image_id": str(street.images[0]["id"])},
    )
    assert response.status_code == 422, response.text


async def test_an_image_deleted_while_the_model_looks_does_not_end_the_run(street):
    run = await street.start()
    proxy = Proxy(car=answer(CAR))

    def delete(asked):
        if asked == 1:
            street.world.execute(images.delete().where(images.c.id == street.images[0]["id"]))

    proxy.before = delete
    await street.work(proxy)
    run = await street.run(run)
    assert (run["status"], run["error"]) == ("done", None)
    assert run["images"] == {"total": 2, "done": 2, "failed": 0}


async def test_a_model_is_told_what_kind_of_picture_it_gets(street):
    proxy = Proxy(car=answer(CAR))
    await street.start()
    await street.work(proxy)
    assert proxy.file == ("image.png", "image/png")


# --- a model that follows the standard ----------------------------------------------------------


@pytest.fixture
async def standard(street):
    """One that is registered, with a server behind it that gives the prepared entries in turn and the last one for ever."""
    entries = []

    def reply(_request):
        entry = entries.pop(0) if len(entries) > 1 else entries[0]
        return httpx.Response(200, json={"results": [entry]})

    info = {"name": "cars", "kind": "objects", "labels": ["Car", "Fruit"]}
    model = street.world.insert(
        registered_models,
        name=f"Cars {uuid.uuid4().hex[:8]}",
        endpoint_url="http://model.test",
        capabilities={"supports_auto_detect": True, "supports_class_filter": True},
        endpoint_config={
            "api_format": "standard",
            "info": info | {"version": "7", "weights_sha256": "abc"},
        },
    )
    proxy = InferenceProxyService("http://sam3.test")
    proxy._client = httpx.AsyncClient(transport=httpx.MockTransport(reply))
    yield str(model["id"]), entries, proxy
    await proxy.aclose()


FOUND = {"objects": [{"label": "Car", "score": 0.9, "box": list(CAR)}]}


async def test_a_run_with_a_model_that_follows_the_standard(street, standard):
    model, entries, proxy = standard
    entries[:] = [FOUND, {"error": "too dark"}, {"objects": []}]
    run = await street.start(model=model)
    row = street.world.row(prediction_runs, uuid.UUID(run["id"]))
    assert row["settings"]["model"] == {"version": "7", "weights_sha256": "abc"}
    await street.work(proxy)
    done = await street.run(run)
    assert (done["status"], done["suggested"]) == ("done", 1)
    assert street.states(run) == ["done", "failed", "done"]
    assert "too dark" in (await street.details(run))["failures"][0]["error"]


async def test_pictures_that_a_model_refuses_do_not_end_the_run(street, standard):
    model, entries, proxy = standard
    for i in range(3, 7):
        street.picture(street.job, i)
    entries[:] = [{"error": "too dark"}]
    run = await street.start(model=model)
    await street.work(proxy)
    assert (await street.run(run))["status"] == "done"
    assert street.states(run) == ["failed"] * 7


async def test_answers_that_do_not_follow_the_standard_end_the_run(street, standard):
    model, entries, proxy = standard
    for i in range(3, 7):
        street.picture(street.job, i)
    entries[:] = [{"objects": [FOUND["objects"][0] | {"label": "Bus"}]}]
    run = await street.start(model=model)
    await street.work(proxy)
    ended = await street.run(run)
    assert ended["status"] == "failed" and "the label 'Bus' is not in its list" in ended["error"]
    assert street.states(run) == ["waiting"] * 7
