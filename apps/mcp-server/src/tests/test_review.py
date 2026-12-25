import base64
import io

import httpx
import pytest
from mcp.types import ElicitResult, ImageContent
from PIL import Image

from annotateanu_mcp import tools
from annotateanu_mcp.tools import review

from .conftest import agreed, body, png, text

SESSION = "cccccccc-0000-0000-0000-000000000001"
PATH = f"/qc/sessions/{SESSION}"
ME, OTHER = "dddddddd-0000-0000-0000-000000000001", "dddddddd-0000-0000-0000-000000000002"
BUS = {"id": "22222222-2222-2222-2222-222222222222", "name": "Bus", "color": "#F59E0B"}
IMAGE = "aaaaaaaa-0000-0000-0000-000000000001"


def item(number: int) -> str:
    return f"bbbbbbbb-0000-0000-0000-{number:012d}"


@pytest.fixture(autouse=True)
def offered(monkeypatch):
    if review.toolset not in tools.TOOLSETS:
        monkeypatch.setattr(tools, "TOOLSETS", [*tools.TOOLSETS, review.toolset])
        monkeypatch.setattr("annotateanu_mcp.server.TOOLSETS", tools.TOOLSETS)


@pytest.fixture
def session(fake):
    """A review of the crops of job 5. Change it to change what the API says."""
    row = {
        "id": SESSION,
        "name": "Check",
        "mode": "roi",
        "project_id": 1,
        "job_id": 5,
        "config": {"replicas": 1, "agreement_threshold": 0.66, "max_votes": 3},
        "stats": {
            "by_verdict": {"good": 2, "refine": 1},
            "reviewed": 3,
            "settled": 3,
            "disputed": 0,
            "avg_agreement": 1.0,
        },
        "total_items": 2,
        "total_crops": 10,
        "votes": [],
    }

    def tiles(request):
        keys = request.url.params.get_list("item_key") or [item(1), item(2)]
        known = [key for key in keys if key in (item(1), item(2))]
        return {
            "tiles": [
                {
                    "item_key": key,
                    "image_id": IMAGE,
                    "filename": "street.jpg",
                    "label_name": "Car",
                    "crop_url": f"/api/v1/qc/crop/{key}?token=se.cret",
                }
                for key in known
            ],
            "remaining": 7,
            "classes": [{"label_name": "Car", "count": 10}],
        }

    fake.on("GET", "/auth/me", {"id": ME, "username": "ana", "role": "member"})
    fake.on("GET", PATH, lambda _: row)
    fake.on("GET", f"{PATH}/manifest", lambda _: {"entries": row["votes"]})
    fake.on("GET", f"{PATH}/roi-tiles", tiles)
    fake.on("GET", "/qc/crop/.*", png(40, 20))
    fake.on("GET", "/projects/1/labels", [BUS])
    fake.on("GET", "/projects/1", lambda _: {"user_role": row.get("role", "maintainer")})
    fake.on("GET", "/jobs/5", {"id": 5, "project_id": 1, "status": "review", "labels": [BUS]})
    fake.on("POST", f"{PATH}/verdicts/bulk", lambda _: {"recorded": 1, "stats": row["stats"]})
    fake.on("POST", f"{PATH}/undo", {"consolidated": {"n_votes": 1, "verdict": "bad"}})
    fake.on(
        "POST",
        f"{PATH}/sync",
        {
            "applied": {"tagged": 3, "relabelled": 1},
            "job": {"id": 5, "status": "approved"},
            "published": None,
        },
    )
    return row


def recorded(fake) -> list[dict]:
    [request] = fake.sent("POST", f"{PATH}/verdicts/bulk")
    return body(request)["items"]


async def test_a_new_review_without_anything_in_it_says_so(connect, fake, session):
    session |= {"total_crops": 0, "stats": {**session["stats"], "reviewed": 0, "settled": 0}}
    fake.on("POST", "/qc/sessions", {"id": SESSION})
    arguments = {"project_id": 1, "name": "Check", "mode": "single_objects", "votes_per_item": 2}
    async with connect() as client:
        result = await client.call_tool("start_review", arguments)
    sent = body(fake.sent("POST", "/qc/sessions")[0])
    assert sent["mode"] == "roi" and sent["config"]["replicas"] == 2
    assert "no outlines" in result.structured_content["note"]


async def test_crops_are_counted_as_crops(connect, fake, session):
    fake.on("GET", "/qc/sessions", [session, {**session, "mode": "instance"}])
    async with connect() as client:
        result = await client.call_tool("list_reviews", {"project_id": 1})
    assert [row["total"] for row in result.structured_content["reviews"]] == [10, 3]


async def test_crops_come_without_their_token(connect, fake, session):
    async with connect() as client:
        result = await client.call_tool("view_review_items", {"session_id": SESSION, "limit": 2})
    assert fake.sent("GET", "/qc/crop/.*")[0].url.params["token"] == "se.cret"
    assert "cret" not in text(result) and "cret" not in str(result.structured_content)
    items = result.structured_content["items"]
    assert [(row["number"], row["item"], row["labels"]) for row in items] == [
        (1, item(1), {"Car": 1}),
        (2, item(2), {"Car": 1}),
    ]
    assert isinstance(result.content[0], ImageContent)


async def test_one_missing_crop_does_not_hide_the_others(connect, fake, session):
    fake.on("GET", f"/qc/crop/{item(1)}", "Source image not found", 404)
    async with connect() as client:
        result = await client.call_tool("view_review_items", {"session_id": SESSION})
    assert not result.is_error and len(result.structured_content["items"]) == 2


async def test_whole_images_show_their_labels(connect, fake, session):
    session["mode"] = "instance"
    where = {"label_name": "Bus", "label_color": "#FF0000", "confidence": None}
    row = {
        "item_key": IMAGE,
        "image_id": IMAGE,
        "job_id": 5,
        "filename": "street.jpg",
        "s3_key": "a/street.jpg",
        "thumbnail_url": "/x",
        "shapes": [
            {"type": "bbox", "bbox": [0.2, 0.2, 0.8, 0.8], **where},
            {"type": "polygon", "polygon": None, **where},
        ],
    }
    fake.on("GET", f"{PATH}/queue", {"items": [row], "remaining": 1})
    fake.on("GET", "/share/thumbnail/a/street.jpg", png(400, 400, "#FFFFFF"))
    async with connect() as client:
        result = await client.call_tool("view_review_items", {"session_id": SESSION})
        refused = await client.call_tool(
            "view_review_items", {"session_id": SESSION, "label": "Bus"}
        )
    sheet = Image.open(io.BytesIO(base64.b64decode(result.content[0].data))).convert("RGB")
    red = sum(count for count, (r, g, b) in sheet.getcolors(1 << 24) if r > 200 and g < 80)
    assert red > 500
    assert result.structured_content["items"][0]["labels"] == {"Bus": 2}
    assert refused.is_error


async def test_a_verdict_names_its_image_and_the_label_by_id(connect, fake, session):
    verdicts = [
        {"item": item(1), "verdict": "good"},
        {
            "item": item(2),
            "verdict": "refine",
            "reason": "wrong label",
            "corrected_label": "bus",
        },
    ]
    async with connect() as client:
        result = await client.call_tool(
            "judge_items", {"session_id": SESSION, "verdicts": verdicts}
        )
    assert result.structured_content["recorded"] == 2
    first, second = recorded(fake)
    # Applying a review passes over verdicts without an image
    assert first["image_id"] == second["image_id"] == IMAGE
    assert (second["tag"], second["corrected_label_id"]) == ("Wrong label", BUS["id"])


async def test_earlier_verdicts_of_the_account_stay_unless_asked_for(connect, fake, session):
    session["votes"] = [
        {"item": item(1), "votes": {ME: "good"}},
        {"item": item(2), "votes": {OTHER: "good"}},
    ]
    arguments = {
        "session_id": SESSION,
        "verdicts": [{"item": item(n), "verdict": "bad"} for n in (1, 2)],
    }
    async with connect() as client:
        result = await client.call_tool("judge_items", arguments)
        assert result.structured_content["already_judged"] == [item(1)]
        assert [row["item_key"] for row in recorded(fake)] == [item(2)]
        again = {**arguments, "replace": True}
        unasked = await client.call_tool("judge_items", again)
        assert unasked.is_error and "Replace 1 verdict that your account" in text(unasked)
        await agreed(client, "judge_items", again)
    assert len(body(fake.sent("POST", f"{PATH}/verdicts/bulk")[1])["items"]) == 2


@pytest.mark.parametrize(
    ("mode", "verdict", "words"),
    [
        ("roi", {"item": item(3), "verdict": "good"}, item(3)),
        ("roi", {"item": item(1), "verdict": "good", "corrected_label": "Bus"}, "not good"),
        ("instance", {"item": IMAGE, "verdict": "bad", "corrected_label": "Bus"}, "Wrong label"),
    ],
)
async def test_verdicts_that_would_come_to_nothing_are_refused(
    connect, fake, session, mode, verdict, words
):
    session["mode"] = mode
    async with connect() as client:
        result = await client.call_tool(
            "judge_items", {"session_id": SESSION, "verdicts": [verdict]}
        )
    assert result.is_error and words in text(result)
    assert not fake.sent("POST", ".*")


async def test_only_an_own_verdict_can_be_taken_back(connect, fake, session):
    session["votes"] = [
        {"item": item(1), "votes": {ME: "good", OTHER: "bad"}},
        {"item": item(2), "votes": {OTHER: "bad"}},
    ]
    async with connect() as client:
        done = await client.call_tool("undo_verdict", {"session_id": SESSION, "item": item(1)})
        refused = await client.call_tool("undo_verdict", {"session_id": SESSION, "item": item(2)})
    assert done.structured_content == {"withdrawn": "good", "votes_left": 1, "verdict_now": "bad"}
    assert refused.is_error and len(fake.sent("POST", f"{PATH}/undo")) == 1


async def test_the_result_lists_what_needs_work(connect, fake, session):
    rows = [
        {
            "item_key": item(1),
            "verdict": "refine",
            "tag": "Wrong label",
            "filename": "street.jpg",
            "image_id": IMAGE,
            "job_id": 5,
        },
        # Deleted since it was judged
        {
            "item_key": item(9),
            "verdict": "bad",
            "tag": None,
            "filename": None,
            "image_id": None,
            "job_id": None,
        },
    ]
    fake.on(
        "GET",
        f"{PATH}/items",
        {"items": rows, "total": 2, "reasons": [{"tag": "Wrong label", "count": 1}]},
    )
    async with connect() as client:
        result = await client.call_tool("get_review", {"session_id": SESSION})
    found = result.structured_content
    [request] = fake.sent("GET", f"{PATH}/items")
    assert request.url.params.get_list("verdict") == ["refine", "bad", "disputed"]
    assert found["reasons"] == {"Wrong label": 1} and found["needs_work_total"] == 2
    assert [row["label"] for row in found["needs_work"]] == ["Car", None]


@pytest.mark.parametrize("agrees", [True, False])
async def test_the_user_decides_about_applying(connect, mode, fake, session, agrees):
    asked = []

    async def answer(context, params):
        asked.append(params.message)
        return ElicitResult(action="accept", content={"confirm": agrees})

    async with connect(client_mode=mode, client_elicitation_callback=answer) as client:
        result = await client.call_tool(
            "apply_review", {"session_id": SESSION, "job_status": "approved", "confirm": "yes"}
        )
    [question] = asked
    assert "3 of 10 objects" in question and "2 good, 1 refine" in question
    assert "from review to approved" in question
    assert result.is_error is not agrees
    sent = [body(request) for request in fake.sent("POST", f"{PATH}/sync")]
    # Never with a storage connection to publish to
    assert sent == ([{"job_status": "approved"}] if agrees else [])


@pytest.mark.parametrize(
    ("status", "role", "target", "said"),
    [
        ("completed", "maintainer", "approved", "Possible are: review, in_progress"),
        ("completed", "annotator", "review", "Only maintainers"),
    ],
)
async def test_nobody_is_asked_about_a_move_that_the_api_refuses(
    connect, fake, session, status, role, target, said
):
    session["role"] = role
    fake.on("GET", "/jobs/5", {"id": 5, "project_id": 1, "status": status, "labels": [BUS]})

    async def answer(context, params):
        raise AssertionError("asked")

    async with connect(client_elicitation_callback=answer) as client:
        result = await client.call_tool(
            "apply_review", {"session_id": SESSION, "job_status": target}
        )
    assert result.is_error and said in text(result)


async def test_a_review_of_a_project_has_no_job_to_move(connect, fake, session):
    """The API would drop the status without a word."""
    session["job_id"] = None
    async with connect() as client:
        result = await client.call_tool(
            "apply_review", {"session_id": SESSION, "job_status": "approved", "confirm": "yes"}
        )
    assert result.is_error and "job_status" in text(result)
    assert not fake.sent("POST", ".*")


async def test_a_refusal_is_passed_on(connect, fake, session):
    fake.on(
        "POST",
        f"{PATH}/verdicts/bulk",
        lambda _: httpx.Response(
            403, json={"message": "This action requires at least 'annotator'"}
        ),
    )
    async with connect() as client:
        result = await client.call_tool(
            "judge_items",
            {"session_id": SESSION, "verdicts": [{"item": item(1), "verdict": "good"}]},
        )
    assert result.is_error and "annotator" in text(result)


async def test_the_outline_that_is_judged_is_drawn(connect, fake, session):
    """Whether an outline is loose cannot be seen on a bare cut-out, nor which of several objects is meant."""
    corners = [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]]
    row = {"id": IMAGE, "job_id": 5, "filename": "street.jpg", "s3_key": "street.jpg"}
    fake.on("GET", f"/images/{IMAGE}", {**row, "width": 400, "height": 300})
    shapes = {"segmentations": [{"id": item(1), "polygon": corners}], "predictions": []}
    fake.on("GET", f"/images/{IMAGE}/annotations", shapes)
    fake.on("GET", f"/jobs/5/images/{IMAGE}/file", png())
    async with connect() as client:
        result = await client.call_tool("view_review_items", {"session_id": SESSION})
    assert not result.is_error
    # The second has no outline, so it is shown as the API cuts it out
    [bare] = fake.sent("GET", "/qc/crop/.*")
    assert bare.url.path.endswith(item(2))
    [picture] = [block for block in result.content if block.type == "image"]
    sheet = Image.open(io.BytesIO(base64.b64decode(picture.data))).convert("RGB")
    colors = sheet.getcolors(sheet.width * sheet.height)
    red = sum(n for n, (r, g, b) in colors if r > 180 and g < 90 and b < 120)
    assert red > 100


async def test_a_yes_to_a_review_does_not_cover_later_verdicts(connect, mode, fake, session):
    asked = []

    async def answer(context, params):
        asked.append(params.message)
        session["stats"] = {**session["stats"], "by_verdict": {"bad": 9}, "reviewed": 9}
        return ElicitResult(action="accept", content={"confirm": True})

    async with connect(client_mode=mode, client_elicitation_callback=answer) as client:
        result = await client.call_tool("apply_review", {"session_id": SESSION})
    applied = fake.sent("POST", f"{PATH}/sync")
    if mode == "legacy":
        assert result.is_error and "while the user was deciding" in text(result) and not applied
    else:
        assert len(asked) == 2 and "9 bad" in asked[1] and len(applied) == 1
