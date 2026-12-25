import io
import json
import re

import httpx
import pytest
from mcp.types import ElicitResult, ImageContent
from PIL import Image

from annotateanu_mcp import tools
from annotateanu_mcp.tools import suggestions

from .conftest import body, png, text

CAR, BUS = (f"{n}1111111-1111-1111-1111-111111111111" for n in (1, 2))
LABELS = [
    {"id": CAR, "name": "Car", "color": "#2563EB"},
    {"id": BUS, "name": "Bus", "color": "#F59E0B"},
]


def image_id(n: int) -> str:
    return f"aaaaaaaa-0000-0000-0000-{n:012d}"


def pool_id(n: int) -> str:
    return f"bbbbbbbb-0000-0000-0000-{n:012d}"


def row(n: int, is_annotated: bool = False) -> dict:
    return {
        "id": image_id(n),
        "job_id": 7,
        "shared_image_id": pool_id(n),
        "filename": f"{n}.png",
        "s3_key": f"street/{n}.png",
        "width": 400,
        "height": 300,
        "is_annotated": is_annotated,
    }


JOB = {"id": 7, "project_id": 1, "status": "pending", "labels": LABELS, "allowed_model_ids": None}


def answer(*boxes: tuple, **more) -> dict:
    """Of a model: corners in pixels, and a score."""
    return {
        "boxes": [list(box[:4]) for box in boxes],
        "scores": [box[4] for box in boxes],
        "masks": [],
        **more,
    }


def form(request: httpx.Request) -> dict[str, str]:
    """The plain fields of a multipart form."""
    parts = re.findall(
        rb'name="(\w+)"\r\n(?:Content-[^\r]*\r\n)*\r\n(.*?)\r\n--', request.content, re.S
    )
    return {name.decode(): value.decode() for name, value in parts if name != b"image"}


def picture_in(request: httpx.Request) -> Image.Image:
    head = request.headers["content-type"].partition("boundary=")[2].encode()
    part = next(p for p in request.content.split(b"--" + head) if b'name="image"' in p)
    return Image.open(io.BytesIO(part.partition(b"\r\n\r\n")[2]))


@pytest.fixture(autouse=True)
def offered(monkeypatch):
    if suggestions.toolset not in tools.TOOLSETS:
        monkeypatch.setattr("annotateanu_mcp.server.TOOLSETS", [suggestions.toolset])


@pytest.fixture
def job(fake):
    """A job with five images, the second of which has labels already."""
    rows = [row(n, is_annotated=n == 2) for n in range(1, 6)]
    fake.on("GET", "/jobs/7", JOB)
    fake.on("GET", "/projects/1", {"user_role": "annotator", "allowed_model_ids": None})
    fake.on("GET", "/jobs/7/images", lambda _: {"images": rows, "total": len(rows)})
    fake.on("GET", "/images/[^/]+", lambda r: next(x for x in rows if x["id"] in str(r.url)))
    fake.on("GET", "/jobs/7/images/[^/]+/file", png())
    fake.on("POST", "/sam3/inference/text", answer((40, 30, 200, 150, 0.9)))

    def store(request):
        items = body(request)["items"]
        return {"predictions": items, "known": 0, "rejected_before": 0}

    fake.on("POST", "/images/[^/]+/predictions", store)
    return fake


STORE = "/images/[^/]+/predictions"


async def call(connect, tool: str, arguments: dict, **options):
    async with connect(**options) as client:
        return await client.call_tool(tool, arguments)


# --- One image ---


async def test_looking_stores_nothing_and_shows_a_picture(connect, mode, job):
    result = await call(
        connect, "find_objects", {"image_id": image_id(1), "prompts": ["car"]}, client_mode=mode
    )
    found = result.structured_content
    assert isinstance(result.content[0], ImageContent)
    assert found["saved"] is False and found["new"] is None
    assert found["objects"] == [
        {"number": 1, "label": "Car", "percent": 90, "box": [0.1, 0.1, 0.5, 0.5]}
    ]
    assert not job.sent("POST", STORE)


async def test_two_prompts_for_one_label_are_one_run_without_doubles(connect, job):
    def sam3(request):
        sure = {"van": 0.6, "car": 0.8, "coach": 0.7}[form(request)["text_prompt"]]
        return answer((40, 30, 200, 150, sure), (300, 200, 390, 290, 0.5))

    job.on("POST", "/sam3/inference/text", sam3)
    prompts = {"van": "Car", "car": "car", "coach": "Bus"}
    result = await call(
        connect, "find_objects", {"image_id": image_id(1), "prompts": prompts, "save": True}
    )
    (request,) = job.sent("POST", STORE)
    sent = body(request)
    # The same place may still be both a car and a bus
    assert [(i["label_id"], i["confidence"]) for i in sent["items"]] == [
        (CAR, 0.8),
        (BUS, 0.7),
        (CAR, 0.5),
        (BUS, 0.5),
    ]
    assert sent["run"]["model_id"] == "sam3" and sent["run"]["model_name"] == "SAM3 (Built-in)"
    assert sent["run"]["settings"]["prompt"] == "van, car, coach"
    assert result.structured_content["new"] == 4


async def test_words_without_a_label_can_be_tried_but_not_saved(connect, job):
    arguments = {"image_id": image_id(1), "prompts": ["number plate"]}
    tried = await call(connect, "find_objects", arguments)
    assert tried.structured_content["by_label"] == {"number plate": 1}
    refused = await call(connect, "find_objects", {**arguments, "save": True})
    assert refused.is_error and "Bus, Car" in text(refused)
    assert not job.sent("POST", STORE)


async def test_nothing_found_is_an_answer_and_not_stored(connect, job):
    job.on("POST", "/sam3/inference/text", answer())
    result = await call(
        connect, "find_objects", {"image_id": image_id(1), "prompts": ["Car"], "save": True}
    )
    assert not result.is_error and result.structured_content["found"] == 0
    assert not job.sent("POST", STORE)


async def test_examples_go_out_in_pixels_with_what_they_mean(connect, job):
    job.on("POST", "/sam3/inference/bbox", answer((0, 0, 40, 30, 0.9)))
    corners = {"x_min": 0.1, "y_min": 0.1, "x_max": 0.5, "y_max": 0.5}
    examples = [corners, {**corners, "is_like": False}]
    await call(connect, "find_objects", {"image_id": image_id(1), "examples": examples})
    (request,) = job.sent("POST", "/sam3/inference/bbox")
    assert json.loads(form(request)["bounding_boxes"]) == [
        [40, 30, 200, 150, 1],
        [40, 30, 200, 150, 0],
    ]
    only_unlike = {"image_id": image_id(1), "examples": examples[1:]}
    assert (await call(connect, "find_objects", only_unlike)).is_error


@pytest.mark.parametrize("arguments", [{}, {"prompts": ["Car"], "examples": [{}]}])
async def test_prompts_or_examples_but_not_both(connect, job, arguments):
    result = await call(connect, "find_objects", {"image_id": image_id(1), **arguments})
    assert result.is_error


async def test_a_box_outlines_its_content_and_nothing_like_it(connect, job):
    elsewhere, there = (300, 200, 390, 290, 0.95), (45, 35, 195, 150, 0.6)
    job.on("POST", "/sam3/inference/bbox", answer(elsewhere, there))
    box = {"x_min": 0.1, "y_min": 0.1, "x_max": 0.5, "y_max": 0.5}
    arguments = {"image_id": image_id(1), "box": box, "label": "Bus"}
    result = await call(connect, "outline_object", arguments)
    assert [one["percent"] for one in result.structured_content["objects"]] == [60]
    job.on("POST", "/sam3/inference/bbox", answer(elsewhere))
    assert (await call(connect, "outline_object", arguments)).structured_content["found"] == 0


async def test_points_say_what_belongs_to_the_object(connect, job):
    job.on("POST", "/sam3/inference/point", answer((40, 30, 200, 150, 0.8)))
    points = [{"x": 0.5, "y": 0.5}, {"x": 0.25, "y": 0.1, "is_on_object": False}]
    arguments = {"image_id": image_id(1), "points": points, "label": "Car", "save": True}
    await call(connect, "outline_object", arguments)
    fields = form(job.sent("POST", "/sam3/inference/point")[0])
    assert json.loads(fields["points"]) == [[200, 150], [100, 30]]
    assert json.loads(fields["point_labels"]) == [1, 0]
    assert len(job.sent("POST", STORE)) == 1


async def test_what_the_agent_saw_is_stored_under_its_own_name(connect, job):
    items = [
        {"label": "car", "box": {"x_min": 0.1, "y_min": 0.1, "x_max": 0.2, "y_max": 0.2}},
        {"label": "Bus", "polygon": [[0.5, 0.5], [0.9, 0.5], [0.9, 0.9]], "confidence": 0.6},
    ]
    result = await call(
        connect,
        "suggest_annotations",
        {"image_id": image_id(1), "items": items, "model_name": "SAM3"},
    )
    sent = body(job.sent("POST", STORE)[0])
    # It cannot pass for the real SAM3
    assert sent["run"]["model_id"] == "agent-sam3"
    assert {item["label_id"]: item["confidence"] for item in sent["items"]} == {CAR: None, BUS: 0.6}
    assert isinstance(result.content[0], ImageContent)


async def test_pixels_instead_of_shares_are_refused(connect, job):
    box = {"x_min": 40, "y_min": 30, "x_max": 200, "y_max": 150}
    arguments = {
        "image_id": image_id(1),
        "items": [{"label": "Car", "box": box}],
        "model_name": "X",
    }
    assert (await call(connect, "suggest_annotations", arguments)).is_error
    assert not job.sent("POST", STORE)


# --- Pictures for a model ---


def jpeg(image: Image.Image, orientation: int = 1) -> bytes:
    exif = Image.Exif()
    exif[suggestions.ORIENTATION] = orientation
    buffer = io.BytesIO()
    image.save(buffer, "JPEG", quality=95, exif=exif)
    return buffer.getvalue()


def test_a_plain_picture_is_sent_as_it_is():
    data = png(400, 300)
    sent = suggestions.for_model(data)
    assert sent.data is data and (sent.width, sent.height, sent.mime) == (400, 300, "image/png")


async def test_a_photo_stored_on_its_side_is_sent_upright(connect, job):
    # Upright it is 300 wide and 400 high, with a red top. Orientation 6 means: turn it clockwise to look at it
    upright = Image.new("RGB", (300, 400), "blue")
    upright.paste("red", (0, 0, 300, 100))
    stored = jpeg(upright.rotate(90, expand=True), orientation=6)
    assert Image.open(io.BytesIO(stored)).size == (400, 300)
    job.on("GET", "/jobs/7/images/[^/]+/file", stored)
    job.on("POST", "/sam3/inference/text", answer((0, 0, 300, 100, 0.9)))
    result = await call(connect, "find_objects", {"image_id": image_id(1), "prompts": ["Car"]})

    seen = picture_in(job.sent("POST", "/sam3/inference/text")[0])
    assert seen.size == (300, 400) and seen.getexif().get(suggestions.ORIENTATION, 1) == 1
    red, _, blue = seen.convert("RGB").getpixel((150, 50))
    assert red > 200 and blue < 60
    assert result.structured_content["objects"][0]["box"] == [0, 0, 1, 0.25]


async def test_positions_on_a_picture_that_was_made_smaller(connect, job):
    job.on("GET", "/jobs/7/images/[^/]+/file", png(8192, 2048))
    job.on("POST", "/sam3/inference/text", answer((1024, 256, 2048, 512, 0.9)))
    result = await call(connect, "find_objects", {"image_id": image_id(1), "prompts": ["Car"]})
    assert picture_in(job.sent("POST", "/sam3/inference/text")[0]).size == (4096, 1024)
    assert result.structured_content["objects"][0]["box"] == [0.25, 0.25, 0.5, 0.5]


# --- Many images ---

LABEL_JOB = {"job_id": 7, "prompts": ["Car"]}


async def test_a_job_goes_on_where_it_stopped_as_the_same_run(connect, mode, job):
    async with connect(client_mode=mode) as client:
        seen = []

        async def progress(done, total, message):
            seen.append((done, total, message))

        first = await client.call_tool(
            "auto_label_job", {**LABEL_JOB, "max_images": 2}, progress_callback=progress
        )
        cursor = first.structured_content["next_cursor"]
        # Somebody labelled the image that the cursor goes on after
        rows = [row(n, is_annotated=n in (2, 3)) for n in range(1, 6)]
        job.on("GET", "/jobs/7/images", {"images": rows, "total": 5})
        second = await client.call_tool("auto_label_job", {**LABEL_JOB, "cursor": cursor})
        await client.call_tool("auto_label_job", {**LABEL_JOB, "threshold": 0.9, "cursor": cursor})
    assert first.structured_content["images_left"] == 2
    assert first.structured_content["new_by_label"] == {"Car": 2}
    assert seen == [(1, 2, "1.png: 1 Car"), (2, 2, "3.png: 1 Car")]
    assert second.structured_content["next_cursor"] is None
    requests = job.sent("POST", STORE)
    assert [r.url.path.split("/")[4][-1] for r in requests] == ["1", "3", "4", "5", "4", "5"]
    runs = [body(request)["run"]["id"] for request in requests]
    # Another question is another run, also with an old cursor
    assert len(set(runs[:4])) == 1 and len(set(runs)) == 2


async def test_one_bad_image_does_not_lose_the_rest(connect, job):
    job.on("GET", f"/jobs/7/images/{image_id(3)}/file", b"no picture")
    done = (await call(connect, "auto_label_job", LABEL_JOB)).structured_content
    assert done["images_done"] == 3 and done["images_left"] == 0
    assert [failure["filename"] for failure in done["failed"]] == ["3.png"]


async def test_it_stops_when_sam3_goes_away_and_goes_on_with_that_image(connect, job):
    answers = iter([200, 429, 200, 200, 200])

    def sam3(_):
        if (status := next(answers)) == 200:
            return answer((40, 30, 200, 150, 0.9))
        return httpx.Response(status, json={"message": "Busy"})

    job.on("POST", "/sam3/inference/text", sam3)
    async with connect() as client:
        first = (await client.call_tool("auto_label_job", LABEL_JOB)).structured_content
        assert "Busy" in first["stopped"] and first["failed"] == []
        assert first["images_done"] == 1 and first["images_left"] == 3
        again = {**LABEL_JOB, "cursor": first["next_cursor"]}
        second = (await client.call_tool("auto_label_job", again)).structured_content
    assert second["images_done"] == 3


async def test_a_model_that_fails_every_time_is_not_asked_a_hundred_times(connect, job):
    job.on("POST", "/sam3/inference/text", "Inference failed", status=500)
    done = (await call(connect, "auto_label_job", LABEL_JOB)).structured_content
    assert len(done["failed"]) == 3 and "in a row" in done["stopped"]
    assert done["images_left"] == 1


async def test_time_runs_out_between_images(connect, job, monkeypatch):
    monkeypatch.setattr(suggestions, "BUDGET", -1)
    done = (await call(connect, "auto_label_job", LABEL_JOB)).structured_content
    assert done["images_done"] == 1 and done["next_cursor"]


@pytest.mark.parametrize(
    ("change", "role", "says"),
    [
        ({"status": "approved"}, "annotator", "approved"),
        ({"allowed_model_ids": ["yolo"]}, "owner", "does not allow"),
        ({}, "viewer", "viewer"),
    ],
)
async def test_what_cannot_be_stored_is_refused_before_asking_sam3(
    connect, job, change, role, says
):
    job.on("GET", "/jobs/7", {**JOB, **change})
    job.on("GET", "/projects/1", {"user_role": role})
    result = await call(connect, "auto_label_job", LABEL_JOB)
    assert result.is_error and says in text(result)
    assert not job.sent("POST", ".*")


@pytest.mark.parametrize("change", [{"status": "approved"}, {"allowed_model_ids": []}])
async def test_maintainers_may_change_approved_jobs_and_an_empty_list_allows_all(
    connect, job, change
):
    job.on("GET", "/jobs/7", {**JOB, **change})
    job.on("GET", "/projects/1", {"user_role": "maintainer"})
    assert not (await call(connect, "auto_label_job", LABEL_JOB)).is_error


# --- Models of the registry ---


def model(name: str, **more) -> dict:
    can = {"supports_text_prompt": False, "supports_auto_detect": True, "classes": None}
    return {
        "id": f"id-{name}",
        "name": name,
        "description": None,
        "endpoint_url": "http://10.0.0.9:9000",
        "api_format": "multipart",
        "is_active": True,
        "is_healthy": True,
        "capabilities": {**can, **more.pop("can", {})},
        **more,
    }


@pytest.fixture
def registry(job):
    models = [
        model("Yolo", can={"classes": ["car", "truck", "person"]}),
        model("Words", can={"supports_text_prompt": True, "supports_auto_detect": False}),
        model("Moon", endpoint_url="https://api.moondream.ai/v1"),
        model("Old", capabilities=None),
    ]
    job.on("GET", "/models", {"models": models})
    return job


async def test_models_say_what_they_can_do_here(connect, registry):
    registry.on("GET", "/projects/1", {"user_role": "owner", "allowed_model_ids": ["id-Yolo"]})
    result = await call(connect, "list_models", {"project_id": 1})
    models = {one["name"]: one for one in result.structured_content["models"]}
    assert models["Yolo"]["can"] == ["find_its_classes"] and models["Yolo"]["allowed"] is True
    assert models["Words"]["can"] == ["find_by_words"] and models["Words"]["allowed"] is False
    assert models["Moon"]["use"] is None
    assert models["Old"]["can"] == ["find_its_classes"]
    # SAM3 is not there in this test, and addresses stay inside
    assert models["SAM3 (Built-in)"]["healthy"] is False
    assert "10.0.0.9" not in text(result)


async def test_classes_become_labels_and_the_others_are_counted(connect, registry):
    boxes = [(0, 0, 40, 30, 0.9), (40, 30, 80, 60, 0.8), (80, 60, 120, 90, 0.7), (0, 0, 9, 9, 0.2)]
    names = ["CAR", "person", "truck", "car"]
    # The model did not heed the threshold for the last one
    registry.on("POST", "/inference/auto", answer(*boxes, labels=names))
    arguments = {"model": "yolo", "job_id": 7, "classes": {"truck": "Bus"}, "max_images": 1}
    result = await call(connect, "run_model", arguments)
    sent = body(registry.sent("POST", STORE)[0])
    assert [(i["label_id"], i["confidence"]) for i in sent["items"]] == [(CAR, 0.9), (BUS, 0.7)]
    assert sent["run"]["model_id"] == "id-Yolo" and sent["run"]["model_name"] == "Yolo"
    assert result.structured_content["skipped_classes"] == {"person": 1}
    assert form(registry.sent("POST", "/inference/auto")[0])["model_id"] == "id-Yolo"


async def test_names_stay_with_their_objects_when_one_has_no_shape(connect, registry):
    square = [[0, 0], [40, 0], [40, 30], [0, 30]]
    masks = [{"polygons": []}, {"polygons": [square]}]
    found = {"boxes": [], "scores": [0.9, 0.8], "masks": masks, "labels": ["truck", "car"]}
    registry.on("POST", "/inference/auto", found)
    arguments = {"model": "Yolo", "job_id": 7, "classes": {"truck": "Bus"}, "max_images": 1}
    await call(connect, "run_model", arguments)
    (item,) = body(registry.sent("POST", STORE)[0])["items"]
    assert (item["label_id"], item["confidence"]) == (CAR, 0.8)


async def test_a_class_can_be_skipped_and_unknown_ones_are_refused(connect, registry):
    registry.on("POST", "/inference/auto", answer((0, 0, 40, 30, 0.9), labels=["car"]))
    skip = {"model": "Yolo", "job_id": 7, "classes": {"car": None, "truck": "Bus"}}
    result = await call(connect, "run_model", skip)
    assert result.structured_content["new"] == 0
    wrong = await call(connect, "run_model", {**skip, "classes": {"lorry": "Bus"}})
    assert wrong.is_error and "truck" in text(wrong)


async def test_a_model_without_names_needs_a_label(connect, registry):
    registry.on("POST", "/inference/auto", answer((0, 0, 40, 30, 0.9)))
    arguments = {"model": "Old", "job_id": 7, "image_ids": [pool_id(2)]}
    unnamed = await call(connect, "run_model", arguments)
    assert "Give label" in unnamed.structured_content["failed"][0]["reason"]
    # Chosen by its id in the pool, and although it has labels already
    named = await call(connect, "run_model", {**arguments, "label": "Bus"})
    assert named.structured_content["new_by_label"] == {"Bus": 1}


async def test_a_model_is_asked_in_the_way_it_understands(connect, registry):
    registry.on("POST", "/inference/text", answer((0, 0, 40, 30, 0.9), labels=["a red lorry"]))
    words = {"model": "Words", "job_id": 7, "max_images": 1}
    assert "prompts" in text(await call(connect, "run_model", words))
    result = await call(connect, "run_model", {**words, "prompts": {"lorry": "Bus"}})
    assert result.structured_content["new_by_label"] == {"Bus": 1}
    for name, tool in (("sam3", "auto_label_job"), ("Moon", "web app")):
        refused = await call(connect, "run_model", {"model": name, "job_id": 7})
        assert refused.is_error and tool in text(refused)


# --- Looking and deciding ---


def percents(**counts: int) -> list[int]:
    return [counts.get(f"p{at}", 0) for at in range(101)]


SUMMARY = {
    "open": 21,
    "images": {image_id(1): 15, image_id(3): 6},
    "by_percent": percents(p100=2, p90=3, p89=4, p50=10),
    "without_confidence": 2,
    "labels": [
        {"label_id": CAR, "open": 17, "by_percent": percents(p100=2, p90=3, p50=10)},
        {"label_id": BUS, "open": 4, "by_percent": percents(p89=4)},
    ],
    "models": [
        {"model_id": "sam3", "model_name": "SAM3 (Built-in)", "open": 20},
        {"model_id": "agent-x", "model_name": "X", "open": 1},
    ],
}
IDS = [f"cccccccc-0000-0000-0000-{n:012d}" for n in range(9)]


@pytest.fixture
def waiting(job):
    job.on("GET", "/jobs/7/predictions", SUMMARY)
    job.on("GET", "/jobs/7/predictions/examples", {"images": 2, "above": [], "below": []})
    job.on("POST", "/jobs/7/predictions/decide", {"ids": IDS, "image_ids": [image_id(1)]})
    job.on("POST", "/jobs/7/predictions/reopen", {"ids": IDS[:8], "image_ids": [image_id(1)]})
    return job


async def test_the_counts_come_in_steps_of_ten(connect, waiting):
    result = await call(connect, "get_suggestions", {"job_id": 7, "most": 1})
    counts = result.structured_content
    assert counts["by_percent"] == {"90-100": 5, "80-89": 4, "50-59": 10}
    assert counts["labels"][0]["label"] == "Car"
    assert counts["images"] == 2
    assert counts["images_with_most"] == [
        {"image_id": image_id(1), "filename": "1.png", "open": 15}
    ]


async def test_the_nearest_suggestions_on_both_sides_are_shown(connect, waiting):
    outline = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9]]

    def example(n, confidence):
        return {"id": IDS[n], "label_id": CAR, "confidence": confidence, "outline": outline}

    # The API gives those nearest to the line first
    near = {"images": 1, "above": [example(0, 0.9), example(1, 1)], "below": [example(2, 0.5)]}
    waiting.on("GET", "/jobs/7/predictions/examples", near)
    waiting.on("GET", "/jobs/7/predictions/[^/]+/crop", png(200, 200))
    waiting.on("GET", "/images/[^/]+/annotations", {"predictions": []})
    waiting.on("GET", f"/images/{image_id(3)}/annotations", {"predictions": [{"id": IDS[0]}]})
    result = await call(
        connect, "view_suggestions", {"job_id": 7, "min_percent": 80, "labels": ["car"]}
    )
    seen = result.structured_content
    assert [type(block).__name__ for block in result.content] == ["ImageContent"] * 2 + [
        "TextContent"
    ]
    assert [one["percent"] for one in seen["above"] + seen["under"]] == [100, 90, 50]
    assert [one["filename"] for one in seen["above"]] == [None, "3.png"]
    assert seen["above"][1]["id"] == IDS[0] and seen["above"][1]["image_id"] == image_id(3)
    assert (seen["at_or_above"], seen["below"], seen["without_confidence"]) == (5, 10, 2)
    asked = waiting.sent("GET", "/jobs/7/predictions/examples")[0].url.params
    assert asked["label_id"] == CAR and asked["min_percent"] == "80"


def open_ones(*rows: tuple) -> dict:
    keys = ("label_id", "confidence", "model_id")
    return {"predictions": [dict(zip(keys, row, strict=True)) for row in rows]}


@pytest.mark.parametrize(
    ("conditions", "question"),
    [
        ({}, "Accept 21 suggestions on 2 images of job 7?"),
        ({"min_percent": 90}, "Accept 5 suggestions from 90% confidence up on 2 images"),
        ({"min_percent": 80, "labels": ["bus"]}, "Accept 4 suggestions of 'Bus' from 80%"),
        # Some of them have no confidence, so on how many images they are is not known
        ({"labels": ["Car"]}, "Accept 17 suggestions of 'Car' of job 7?"),
        ({"model": "x"}, "Accept 2 suggestions by the model 'X' on 1 image of"),
        (
            {"model": "SAM3", "min_percent": 50, "image_ids": [pool_id(3)]},
            "Accept 1 suggestion from 50% confidence up by the model 'SAM3 (Built-in)' on 1 image",
        ),
    ],
)
async def test_the_question_has_the_exact_numbers(connect, waiting, conditions, question):
    waiting.on("GET", f"/images/{image_id(1)}/annotations", open_ones((CAR, 0.9, "sam3")))
    waiting.on(
        "GET",
        f"/images/{image_id(3)}/annotations",
        open_ones(
            (CAR, None, "agent-x"), (BUS, 0.4, "agent-x"), (BUS, 0.5, "sam3"), (CAR, None, "sam3")
        ),
    )
    arguments = {"job_id": 7, "action": "accept", **conditions}
    result = await call(connect, "decide_suggestions", arguments)
    assert result.is_error and question in text(result)
    assert not waiting.sent("POST", ".*")


async def test_too_many_images_to_count_give_an_upper_limit(connect, waiting):
    images = {image_id(n): 1 for n in range(100)}
    waiting.on("GET", "/jobs/7/predictions", {**SUMMARY, "images": images})
    arguments = {"job_id": 7, "action": "reject", "model": "sam3", "min_percent": 80}
    result = await call(connect, "decide_suggestions", arguments)
    assert "Reject up to 9 suggestions" in text(result)
    assert not waiting.sent("GET", "/images/.*")


@pytest.mark.parametrize("agrees", [True, False])
async def test_the_user_decides_and_can_take_it_back(connect, mode, waiting, agrees):
    asked = []

    async def reply(context, params):
        asked.append(params.message)
        return ElicitResult(action="accept", content={"confirm": agrees})

    arguments = {"job_id": 7, "action": "accept", "min_percent": 90, "confirm": "yes"}
    async with connect(client_mode=mode, client_elicitation_callback=reply) as client:
        decided = await client.call_tool("decide_suggestions", arguments)
        assert len(asked) == 1 and "5 suggestions" in asked[0]
        asked.clear()
        assert decided.is_error is not agrees
        requests = waiting.sent("POST", "/jobs/7/predictions/decide")
        assert len(requests) == agrees
        if not agrees:
            return
        assert body(requests[0]) == {
            "action": "accept",
            "min_percent": 90,
            "model_id": None,
            "label_ids": None,
            "image_ids": None,
        }
        # The agent carries a short id, not thousands of them
        assert IDS[0] not in text(decided)
        undo = {"undo_id": decided.structured_content["undo_id"]}
        reopened = await client.call_tool("reopen_suggestions", undo)
        assert body(waiting.sent("POST", "/jobs/7/predictions/reopen")[0]) == {"ids": IDS}
        assert reopened.structured_content["reopened"] == 8
        assert reopened.structured_content["kept"] == 1
        assert len(asked) == 1 and "labels made from them are deleted" in asked[0]
        # A second time could undo what somebody decided anew
        assert (await client.call_tool("reopen_suggestions", undo)).is_error


async def test_more_suggestions_during_the_question_are_not_accepted(connect, mode, waiting):
    """A yes to a few is not a yes to those that arrived meanwhile."""
    asked = []

    async def reply(context, params):
        asked.append(params.message)
        if len(asked) == 1:
            more = {"label_id": CAR, "open": 40, "by_percent": percents(p95=40)}
            waiting.on("GET", "/jobs/7/predictions", {**SUMMARY, "labels": [more]})
        return ElicitResult(action="accept", content={"confirm": True})

    arguments = {"job_id": 7, "action": "accept", "min_percent": 90}
    options = {"client_mode": mode, "client_elicitation_callback": reply}
    result = await call(connect, "decide_suggestions", arguments, **options)
    decided = waiting.sent("POST", "/jobs/7/predictions/decide")
    if mode == "legacy":
        # Older clients are asked in the middle of the call, which then has to be made again
        assert result.is_error and "while the user was deciding" in text(result) and not decided
    else:
        assert len(asked) == 2 and asked[0] != asked[1] and len(decided) == 1


async def test_nobody_is_asked_about_nothing_or_about_a_closed_job(connect, waiting):
    async def reply(context, params):
        raise AssertionError("asked")

    arguments = {"job_id": 7, "action": "reject", "labels": ["Bus"], "min_percent": 95}
    options = {"client_elicitation_callback": reply}
    nothing = await call(connect, "decide_suggestions", arguments, **options)
    assert nothing.is_error and "No open suggestion" in text(nothing)
    waiting.on("GET", "/jobs/7", {**JOB, "status": "approved"})
    closed = await call(connect, "decide_suggestions", {"job_id": 7, "action": "reject"}, **options)
    assert closed.is_error and "approved" in text(closed)


@pytest.mark.parametrize("action", ["accept", "reject"])
async def test_single_suggestions_can_be_decided(connect, mode, waiting, action):
    rows = [
        {"id": IDS[n], "label_id": label, "confidence": 0.8, "model_id": "sam3", "run_id": "r"}
        | {"polygon": None, "x_min": 0.1, "y_min": 0.1, "x_max": 0.2, "y_max": 0.2}
        for n, label in enumerate((CAR, CAR, BUS))
    ]
    there = {"detections": [], "segmentations": [], "predictions": rows}
    waiting.on("GET", f"/images/{image_id(1)}/annotations", there)
    waiting.on("POST", "/jobs/7/annotations/sync", {"created_ids": {}})
    asked = []

    async def reply(context, params):
        asked.append(params.message)
        return ElicitResult(action="accept", content={"confirm": True})

    arguments = {"job_id": 7, "action": action, "suggestion_ids": [IDS[0], IDS[2]]}
    async with connect(client_mode=mode, client_elicitation_callback=reply) as client:
        lost = await client.call_tool("decide_suggestions", arguments)
        assert lost.is_error and "image_ids" in text(lost)
        arguments["image_ids"] = [image_id(1)]
        gone = {**arguments, "suggestion_ids": [IDS[0], IDS[8]]}
        gone = await client.call_tool("decide_suggestions", gone)
        assert gone.is_error and "Not open" in text(gone) and not asked
        decided = await client.call_tool("decide_suggestions", arguments)
    assert "2 chosen suggestions (1 'Car', 1 'Bus') on 1 image of job 7" in asked[0]
    assert decided.structured_content["suggestions"] == 2 and decided.structured_content["undo_id"]
    [request] = waiting.sent("POST", "/jobs/7/annotations/sync")
    sent = body(request)["images"][image_id(1)]
    if action == "accept":
        made = sent["detections"]["created"]
        assert [row["prediction_id"] for row in made] == [IDS[0], IDS[2]]
    else:
        assert sent == {"predictions": {"rejected": [IDS[0], IDS[2]]}}
    assert not waiting.sent("POST", "/jobs/7/predictions/decide")
