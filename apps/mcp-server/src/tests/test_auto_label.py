"""Runs over many images on the server."""

import pytest
from mcp.types import ElicitResult

from .conftest import agreed, body, text

CAR, BUS, RUN = (f"{n}1111111-1111-1111-1111-111111111111" for n in (1, 2, 3))
IMAGE = "aaaaaaaa-0000-0000-0000-000000000001"
PATH = "/projects/1/auto-label"


def run(**changes) -> dict:
    return {
        "id": RUN,
        "name": "car",
        "model_id": "sam3",
        "model_name": "SAM3",
        "status": "done",
        "error": None,
        "ahead": None,
        "images": {"total": 40, "done": 38, "failed": 2},
        "seconds_left": None,
        "suggested": 90,
        "known": 4,
        "percent": 35,
        "names": [{"name": "van", "label_id": CAR}],
        "which": "unlabelled",
        "task_count": 0,
        "created_by": "Ana",
        "stopped_by": None,
        "created_at": "2026-12-25T10:00:00Z",
        "started_at": None,
        "finished_at": None,
        **changes,
    }


@pytest.fixture
def project(fake):
    labels = [{"id": CAR, "name": "Car", "color": "#2563EB"}]
    fake.on("GET", "/projects/1/labels", [*labels, {"id": BUS, "name": "Bus", "color": "#F59E0B"}])
    detector = {"id": "abc", "name": "Traffic", "is_active": True}
    fake.on("GET", "/models", {"models": [detector]})
    fake.now = run()
    fake.open = 30
    counts = {"count": 40, "in_no_task": 5, "in_approved_jobs": 3}
    sample = {"id": IMAGE, "filename": "a.jpg", "width": 4, "height": 3, "thumbnail_url": None}
    fake.on("POST", f"{PATH}/selection", {**counts, "samples": [sample]})
    fake.on("POST", f"{PATH}/runs", lambda _: run(status="waiting", ahead=2))
    fake.on("GET", f"{PATH}/runs/{RUN}", lambda _: fake.now)
    fake.on(
        "GET",
        f"{PATH}/runs/{RUN}/details",
        lambda _: {
            "accepted": 50,
            "corrected": 6,
            "rejected": 4,
            "open": fake.open,
            "right": 55,
            "labels": [
                {
                    "label_id": CAR,
                    "name": "Car",
                    "color": "#",
                    "suggested": 90,
                    "decided": 60,
                    "right": 55,
                }
            ],
            "jobs": [
                {
                    "job_id": 7,
                    "sequence_number": 0,
                    "task_name": "May",
                    "open": 30,
                    "image_id": IMAGE,
                }
            ],
            "job_count": 1,
            "failures": [{"filename": "b.jpg", "error": "The file is missing"}],
            "choice": {"which": "unlabelled"},
        },
    )
    fake.on("POST", f"{PATH}/runs/{RUN}/stop", run(status="stopped"))
    fake.on("POST", f"{PATH}/runs/{RUN}/continue", run(status="waiting"))
    fake.on("DELETE", f"{PATH}/runs/{RUN}/open", lambda _: {"removed": fake.open})
    return fake


START = {"project_id": 1, "prompts": {"van": "Car"}, "threshold": 0.29}


async def test_a_dry_run_only_counts(connect, project):
    async with connect() as client:
        result = await client.call_tool("start_auto_label_run", {**START, "dry_run": True})
    seen = result.structured_content
    assert (seen["images"], seen["left_out_in_no_task"], seen["left_out_in_approved_jobs"]) == (
        40,
        5,
        3,
    )
    assert seen["samples"] == [{"image_id": IMAGE, "filename": "a.jpg"}] and seen["run"] is None
    assert not project.sent("POST", f"{PATH}/runs")


@pytest.mark.parametrize(
    ("filter", "images"),
    [
        (None, {"which": "unlabelled"}),
        ({}, {"which": "all"}),
        ({"labels": ["Bus"]}, {"which": "chosen", "scope": {"filters": {"labels": [BUS]}}}),
    ],
)
async def test_a_run_gets_the_images_that_were_counted(connect, project, filter, images):
    async with connect() as client:
        result = await client.call_tool("start_auto_label_run", {**START, "filter": filter})
    assert body(project.sent("POST", f"{PATH}/selection")[0]) == {"images": images}
    assert body(project.sent("POST", f"{PATH}/runs")[0]) == {
        "model_id": "sam3",
        "names": [{"name": "van", "label_id": CAR}],
        "images": images,
        "percent": 29,
    }
    started = result.structured_content["run"]
    assert started["looks_for"] == {"van": "Car"} and started["runs_ahead"] == 2


async def test_a_registered_model_is_found_by_name(connect, project):
    arguments = {"project_id": 1, "prompts": ["car"], "model": "traffic"}
    async with connect() as client:
        await client.call_tool("start_auto_label_run", arguments)
        wrong = await client.call_tool("start_auto_label_run", {**arguments, "model": "nobody"})
    assert body(project.sent("POST", f"{PATH}/runs")[0])["model_id"] == "abc"
    assert wrong.is_error and len(project.sent("POST", f"{PATH}/runs")) == 1


async def test_who_may_not_start_one_hears_what_works_instead(connect, project):
    project.on("POST", f"{PATH}/selection", "Requires maintainer", status=403)
    async with connect() as client:
        result = await client.call_tool("start_auto_label_run", START)
    assert result.is_error and "auto_label_job" in text(result)


async def test_no_images_no_run(connect, project):
    none = {"count": 0, "in_no_task": 5, "in_approved_jobs": 3, "samples": []}
    project.on("POST", f"{PATH}/selection", none)
    async with connect() as client:
        result = await client.call_tool("start_auto_label_run", START)
    assert result.is_error and "5 in no task, 3 in approved jobs" in text(result)
    assert not project.sent("POST", f"{PATH}/runs")


async def test_runs_come_in_pages(connect, project):
    gone = run(names=[{"name": "van", "label_id": RUN}])
    found = {"active": [run(status="running", seconds_left=60)], "earlier": [gone]}
    project.on("GET", f"{PATH}/runs", {**found, "total_earlier": 21, "models": [], "people": []})
    async with connect() as client:
        result = await client.call_tool("list_auto_label_runs", {"project_id": 1, "page": 2})
    seen = result.structured_content
    assert dict(project.sent("GET", f"{PATH}/runs")[0].url.params) == {
        "limit": "10",
        "offset": "10",
    }
    assert seen["active"][0]["seconds_left"] == 60 and seen["next_page"] == 3
    assert seen["earlier"][0]["looks_for"] == {"van": "a label that was deleted"}


async def test_a_run_says_what_people_made_of_it(connect, project):
    async with connect() as client:
        result = await client.call_tool("get_auto_label_run", {"project_id": 1, "run_id": RUN})
    seen = result.structured_content
    assert (seen["images"], seen["images_done"], seen["images_failed"]) == (40, 38, 2)
    assert seen["labels"] == [{"label": "Car", "suggested": 90, "decided": 60, "right": 55}]
    assert seen["jobs"] == [{"job_id": 7, "task": "May", "open": 30}]
    assert seen["failures"] == [{"filename": "b.jpg", "reason": "The file is missing"}]


CHANGE = {"project_id": 1, "run_id": RUN}


@pytest.mark.parametrize(
    ("status", "action", "sent"),
    [
        ("running", "stop", None),
        ("stopped", "continue", {"retry_failed": False}),
        ("done", "retry_failed", {"retry_failed": True}),
    ],
)
async def test_steering_needs_no_question(connect, project, status, action, sent):
    project.now = run(status=status)
    async with connect() as client:
        result = await client.call_tool("change_auto_label_run", {**CHANGE, "action": action})
    assert not result.is_error, text(result)
    [asked] = project.sent("POST", f"{PATH}/runs/{RUN}/(stop|continue)")
    assert (body(asked) if asked.content else None) == sent


@pytest.mark.parametrize(
    ("status", "action"),
    [
        ("done", "stop"),
        ("waiting", "continue"),
        ("running", "retry_failed"),
        ("running", "remove_open"),
    ],
)
async def test_what_cannot_be_done_is_refused_unasked(connect, project, status, action):
    project.now = run(status=status)
    async with connect() as client:
        result = await client.call_tool("change_auto_label_run", {**CHANGE, "action": action})
    assert result.is_error and "confirm=" not in text(result)
    assert not [one for one in project.requests if one.method != "GET"]


async def test_removing_suggestions_is_up_to_the_user(connect, project):
    arguments = {**CHANGE, "action": "remove_open"}
    async with connect() as client:
        refused = await client.call_tool("change_auto_label_run", arguments)
        assert "Delete the 30 open suggestions" in text(refused) and "'van'" in text(refused)
        assert not project.sent("DELETE", ".*")
        result = await agreed(client, "change_auto_label_run", arguments)
    assert result.structured_content["removed"] == 30


async def test_a_yes_does_not_cover_later_suggestions(connect, mode, project):
    asked = []

    async def answer(context, params):
        asked.append(params.message)
        project.open = 45
        return ElicitResult(action="accept", content={"confirm": True})

    async with connect(client_mode=mode, client_elicitation_callback=answer) as client:
        result = await client.call_tool(
            "change_auto_label_run", {**CHANGE, "action": "remove_open"}
        )
    if mode == "legacy":
        assert result.is_error and "while the user was deciding" in text(result)
        assert not project.sent("DELETE", ".*")
    else:
        assert len(asked) == 2 and "the 45 open" in asked[1] and project.sent("DELETE", ".*")
