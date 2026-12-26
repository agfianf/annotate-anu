import re
from pathlib import Path

import pytest
from mcp.client import advertise
from mcp.server.apps import APP_MIME_TYPE, EXTENSION_ID

from annotateanu_mcp import server
from annotateanu_mcp.tools import review_app

from .conftest import body, png, text

JOB = 7
LABEL = {
    "id": "11111111-1111-1111-1111-111111111111",
    "project_id": 1,
    "name": "<b>Car</b>",
    "color": "#2563EB",
}
FIRST, SECOND = (f"aaaaaaaa-0000-0000-0000-00000000000{n}" for n in (1, 2))
BOX, OUTLINE, LATER = (f"bbbbbbbb-0000-0000-0000-00000000000{n}" for n in (1, 2, 3))
SHOWS_PAGES = [advertise(EXTENSION_ID, {"mimeTypes": [APP_MIME_TYPE]})]


def row(image_id, name):
    return {
        "id": image_id,
        "job_id": JOB,
        "shared_image_id": None,
        "filename": name,
        "s3_key": name,
        "width": 400,
        "height": 300,
    }


def suggestion(prediction_id, polygon=None, confidence=0.29):
    return {
        "id": prediction_id,
        "run_id": "cccccccc-0000-0000-0000-000000000001",
        "label_id": LABEL["id"],
        "x_min": 0.1,
        "y_min": 0.1,
        "x_max": 0.5,
        "y_max": 0.5,
        "polygon": polygon,
        "confidence": confidence,
        "model_id": "sam3",
        "model_name": "SAM3",
    }


@pytest.fixture(autouse=True)
def only_this_toolset(monkeypatch):
    monkeypatch.setattr(server, "TOOLSETS", [review_app.toolset])


@pytest.fixture
def job(fake):
    images = [row("aaaaaaaa-0000-0000-0000-000000000009", "done.jpg")]
    images += [row(FIRST, "first.jpg"), row(SECOND, "second.jpg")]
    fake.on("GET", "/jobs/7", {"id": JOB, "project_id": 1, "labels": [LABEL]})
    fake.on("GET", "/jobs/7/images", {"images": images, "total": 3})
    fake.on("GET", "/jobs/7/predictions", {"open": 3, "images": {SECOND: 1, FIRST: 2}})
    fake.on("GET", "/jobs/7/images/[^/]+/file", png())
    for one in images:
        fake.on("GET", f"/images/{one['id']}", one)
    outline = [[x / 1000, (x * 7 % 1000) / 1000] for x in range(1000)]
    fake.on(
        "GET",
        f"/images/{FIRST}/annotations",
        {
            "detections": [],
            "segmentations": [],
            "predictions": [suggestion(BOX), suggestion(OUTLINE, outline, None)],
        },
    )
    fake.on("POST", "/jobs/7/annotations/sync", {"total_operations": 1})
    fake.on("POST", "/jobs/7/predictions/reopen", lambda request: {"ids": body(request)["ids"][:1]})
    return fake


async def opened(client):
    """What the page is handed, which the model does not see."""
    result = await client.call_tool("open_review", {"job_id": JOB})
    return result.meta[review_app.META]


async def test_without_a_page_the_agent_gets_a_picture_and_no_ticket(connect, mode, job):
    async with connect(client_mode=mode) as client:
        result = await client.call_tool("open_review", {"job_id": JOB})
    assert [block.type for block in result.content] == ["image", "text"]
    # In the order of the job, not of the counts, and past images without suggestions
    assert result.structured_content["filename"] == "first.jpg"
    assert result.structured_content["suggestions"][0]["percent"] == 29
    assert "decide_suggestions" in result.structured_content["next_step"]
    assert review_app.META not in (result.meta or {})


async def test_the_page_gets_a_ticket_and_the_model_does_not(connect, mode, job):
    async with connect(client_mode=mode, client_extensions=SHOWS_PAGES) as client:
        result = await client.call_tool("open_review", {"job_id": JOB})
    meta = result.meta[review_app.META]
    assert meta["queue"] == [FIRST, SECOND] and meta["can_decide"] is True
    assert meta["ticket"] not in text(result) + str(result.structured_content)


async def test_the_model_is_not_offered_the_tools_of_the_page(connect, job):
    async with connect() as client:
        tools = {tool.name: tool.meta["ui"] for tool in (await client.list_tools()).tools}
    assert "visibility" not in tools.pop("open_review")
    assert {name: ui["visibility"] for name, ui in tools.items()} == {
        "review_page_image": ["app"],
        "review_page_decide": ["app"],
    }


@pytest.mark.parametrize("ticket", ["", "7", "7.9999999999.abc", "7.9999999999.é", "a.b.c"])
async def test_a_model_that_sees_them_anyway_cannot_decide(connect, mode, job, ticket):
    """Hiding a tool is up to the host. One that does not do it must not let the model skip the question to the user."""
    async with connect(client_mode=mode) as client:
        result = await client.call_tool(
            "review_page_decide", {"ticket": ticket, "image_id": FIRST, "accept": [BOX]}
        )
    assert result.is_error and "decide_suggestions" in text(result)
    assert not job.sent("POST", ".*")


async def test_a_ticket_is_for_one_job_and_one_day(connect, job, monkeypatch):
    async with connect(client_extensions=SHOWS_PAGES) as client:
        ticket = (await opened(client))["ticket"]
        other = await client.call_tool(
            "review_page_decide",
            {"ticket": ticket.replace("7.", "8.", 1), "image_id": FIRST, "accept": [BOX]},
        )
        monkeypatch.setattr(review_app.time, "time", lambda: 9e9)
        late = await client.call_tool(
            "review_page_decide", {"ticket": ticket, "image_id": FIRST, "accept": [BOX]}
        )
    assert other.is_error and late.is_error and "too old" in text(late)
    assert not job.sent("POST", ".*")


async def test_accepting_names_the_suggestion_and_sends_what_the_server_has(connect, job):
    async with connect(client_extensions=SHOWS_PAGES) as client:
        ticket = (await opened(client))["ticket"]
        result = await client.call_tool(
            "review_page_decide",
            {"ticket": ticket, "image_id": FIRST, "accept": [OUTLINE, LATER], "reject": [BOX]},
        )
    assert result.structured_content == {
        "accepted": [OUTLINE],
        "rejected": [BOX],
        "reopened": [],
        # Decided by somebody else since the page was loaded
        "skipped": [LATER],
    }
    (request,) = job.sent("POST", "/jobs/7/annotations/sync")
    changes = body(request)["images"][FIRST]
    assert changes["predictions"] == {"rejected": [BOX]} and "detections" not in changes
    (label,) = changes["segmentations"]["created"]
    assert label["prediction_id"] == OUTLINE and label["source"] == "model:sam3"
    # All corners, although the page was shown fewer
    assert len(label["polygon"]) == 1000


async def test_taking_back_says_what_stays_decided(connect, job):
    async with connect(client_extensions=SHOWS_PAGES) as client:
        ticket = (await opened(client))["ticket"]
        result = await client.call_tool(
            "review_page_decide", {"ticket": ticket, "image_id": FIRST, "reopen": [BOX, OUTLINE]}
        )
    assert result.structured_content["reopened"] == [BOX]
    assert result.structured_content["skipped"] == [OUTLINE]
    assert not job.sent("POST", "/jobs/7/annotations/sync")


async def test_the_page_gets_a_clean_picture_and_light_outlines(connect, job):
    async with connect(client_extensions=SHOWS_PAGES) as client:
        ticket = (await opened(client))["ticket"]
        result = await client.call_tool("review_page_image", {"ticket": ticket, "image_id": FIRST})
    shown = result.structured_content["suggestions"]
    assert [one["number"] for one in shown] == [1, 2]
    assert len(shown[0]["points"]) == 4 and len(shown[1]["points"]) <= review_app.CORNERS
    assert result.content[0].type == "image"


async def test_reading_only_leaves_the_page_to_look_at(connect, job):
    async with connect(read_only=True, client_extensions=SHOWS_PAGES) as client:
        assert (await opened(client))["can_decide"] is False
        names = [tool.name for tool in (await client.list_tools()).tools]
    assert names == ["open_review", "review_page_image"]


async def test_a_job_without_suggestions_says_how_to_get_some(connect, job):
    job.on("GET", "/jobs/7/predictions", {"open": 0, "images": {}})
    async with connect() as client:
        result = await client.call_tool("open_review", {"job_id": JOB})
    assert result.is_error and "auto_label_job" in text(result)


def test_the_page_loads_nothing_and_writes_no_markup():
    page = (Path(review_app.__file__).parents[1] / "apps" / "review.html").read_text()
    assert not re.search(r"innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(", page)
    assert not re.search(r"\b(src|href)=[\"']|@import|url\(|fetch\(|XMLHttpRequest", page)
    assert set(re.findall(r"https?://[^'\"\s]+", page)) == {"http://www.w3.org/2000/svg"}


@pytest.mark.parametrize(
    ("options", "said", "not_said"),
    [
        ({"read_only": True, "client_extensions": SHOWS_PAGES}, "only reads", "ask them to tell"),
        ({"toolsets": "review_app"}, "at the link", "decide_suggestions"),
    ],
)
async def test_the_next_step_can_be_taken(connect, job, options, said, not_said):
    async with connect(**options) as client:
        result = await client.call_tool("open_review", {"job_id": JOB})
    step = result.structured_content["next_step"]
    assert said in step and not_said not in step
