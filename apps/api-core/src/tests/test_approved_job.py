"""What was accepted stays as it was accepted, until a maintainer returns the job."""

from datetime import datetime, timezone

import pytest

from app.dependencies.rbac import APPROVED_IS_CLOSED
from app.models.annotation import detections
from app.models.job import jobs
from tests.router_support import World, error, http_client


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


async def test_an_approved_job_is_closed_to_annotators_until_it_is_returned(client, db_engine):
    world = World(db_engine)
    owner, annotator, maintainer = world.user(), world.user(), world.user()
    project = world.project(owner)
    world.member(project, annotator, "annotator")
    world.member(project, maintainer, "maintainer")
    job = world.job(world.task(project), status="approved", is_approved=True)
    image = world.image(job, sequence_number=0)
    label = world.label(project)
    row = {"label_id": str(label["id"]), "x_min": 0.1, "y_min": 0.1, "x_max": 0.5, "y_max": 0.5}
    box = world.box(image, label)
    sync = f"/api/v1/jobs/{job['id']}/annotations/sync"
    payload = {"images": {str(image["id"]): {"detections": {"created": [row]}}}}
    single = f"/api/v1/images/{image['id']}/annotations/detections"

    async def call(method, url, user, body=None):
        return await client.request(method, url, json=body, headers=user["headers"])

    for method, url, body in [
        ("POST", sync, payload),
        ("POST", single, row),
        ("DELETE", f"{single}/{box['id']}", None),
    ]:
        answer = await call(method, url, annotator, body)
        assert answer.json() == error(409, APPROVED_IS_CLOSED), (method, url)
    assert (await call("GET", f"/api/v1/images/{image['id']}/annotations", annotator)).is_success
    assert world.count(detections, detections.c.image_id == image["id"]) == 1
    assert (await call("POST", sync, maintainer, payload)).is_success

    approve = f"/api/v1/jobs/{job['id']}/approve"
    assert (await call("POST", approve, maintainer, {"is_approved": True})).status_code == 400
    returned = await call(
        "POST", approve, maintainer, {"is_approved": False, "rejection_reason": "one is missing"}
    )
    assert returned.is_success
    assert world.row(jobs, job["id"])["is_approved"] is False
    assert (await call("POST", sync, annotator, payload)).is_success


async def test_returned_work_can_be_taken_up_and_handed_in_again(client, db_engine):
    world = World(db_engine)
    team = world.team()
    begun = datetime(2026, 1, 2, tzinfo=timezone.utc)
    job = world.job(
        world.task(team["project"]),
        status="rejected",
        assignee_id=team["annotator"]["id"],
        rejection_reason="one is missing",
        started_at=begun,
    )

    async def call(action, user="annotator", body=None):
        path = f"/api/v1/jobs/{job['id']}/{action}"
        return await client.post(path, json=body, headers=team[user]["headers"])

    assert (await call("start", "viewer")).status_code == 403
    started = await call("start")
    assert started.is_success, started.text
    # What has to be done stays readable, and the work began when it began
    assert started.json()["data"]["status"] == "in_progress"
    row = world.row(jobs, job["id"])
    assert (row["rejection_reason"], row["started_at"]) == ("one is missing", begun)
    assert (await call("complete")).json()["data"]["status"] == "completed"
    assert (await call("start")).status_code == 400
    accepted = await call("approve", "maintainer", {"is_approved": True})
    assert accepted.json()["data"]["status"] == "approved"
