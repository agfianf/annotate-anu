import base64
import io
from uuid import UUID

import pytest
from mcp.types import ElicitResult, ImageContent
from PIL import Image

from .conftest import agreed, body, png, text

CAR = {"id": str(UUID(int=1)), "name": "Car", "color": "#0000FF"}
BUS = {"id": str(UUID(int=2)), "name": "Bus", "color": "#FF0000"}
POOL, IN_JOB, LOOSE = (str(UUID(int=number)) for number in (11, 12, 13))
SQUARE = [[0.5, 0.5], [0.8, 0.5], [0.8, 0.9], [0.5, 0.9]]


def seen(row: dict) -> dict:
    """A shape as searching lists it."""
    label = CAR if row["label_id"] == CAR["id"] else BUS
    return {**row, "label_name": label["name"], "label_color": label["color"]}


def box(number: int, label: dict, corners: tuple, day: int = 1, **more) -> dict:
    place = dict(zip(("x_min", "y_min", "x_max", "y_max"), corners, strict=True))
    return {
        "id": str(UUID(int=number)),
        "label_id": label["id"],
        "confidence": None,
        "source": "manual",
        "created_at": f"2026-12-0{day}T00:00:00Z",
        **place,
        **more,
    }


def outline(number: int, label: dict, points: list, day: int = 1, **more) -> dict:
    row = box(number, label, (0, 0, 0, 0), day, format="polygon", polygon=points, **more)
    return {name: value for name, value in row.items() if name[1:] not in ("_min", "_max")}


def picture(result) -> Image.Image:
    blocks = [block for block in result.content if isinstance(block, ImageContent)]
    assert len(blocks) == 1, text(result)
    return Image.open(io.BytesIO(base64.b64decode(blocks[0].data))).convert("RGB")


def is_near(found: tuple[int, int, int], wanted: tuple[int, int, int]) -> bool:
    """JPEG changes colors a little."""
    return all(abs(a - b) < 70 for a, b in zip(found, wanted, strict=True))


def has_line(shown: Image.Image, x: float, y: float, color: tuple[int, int, int]) -> bool:
    """Whether a line of this color runs from top to bottom through a place, give or take the width of the line."""
    at, row = round(x * shown.width), round(y * shown.height)
    columns = range(max(at - 3, 0), min(at + 4, shown.width))
    return any(is_near(shown.getpixel((column, row)), color) for column in columns)


def pool_row(image_id: str, name: str, summary: dict | None = None, tags: tuple = ()) -> dict:
    return {
        "id": image_id,
        "filename": name,
        "file_path": f"photos/{name}",
        "width": 400,
        "height": 300,
        "tags": [{"name": tag} for tag in tags],
        "annotation_summary": {"detection_count": 0, "segmentation_count": 0, **(summary or {})},
    }


@pytest.fixture
def project(fake):
    """One image with labels, in job 7 as well as in the pool, and one that is in no job."""
    there = {
        "tags": [{"label_id": BUS["id"]}],
        "detections": [
            box(22, BUS, (0.5, 0.1, 0.9, 0.4), day=3),
            box(21, CAR, (0.1, 0.1, 0.33333, 0.4), day=1, confidence=0.8765, source="model:sam3"),
        ],
        "segmentations": [outline(23, CAR, SQUARE, day=2)],
        "keypoints": [],
        "predictions": [
            box(31, CAR, (0.1, 0.6, 0.3, 0.9), run_id="r", model_name="SAM3", polygon=None)
        ],
    }
    rows = {
        POOL: pool_row(
            POOL,
            "street.jpg",
            {
                "detection_count": 2,
                "segmentation_count": 1,
                "bboxes": [
                    *map(seen, there["detections"]),
                    seen(box(23, CAR, (0.5, 0.5, 0.8, 0.9))),
                ],
                "polygons": [{**seen(there["segmentations"][0]), "points": SQUARE}],
                "suggestions": {
                    "count": 1,
                    "bboxes": [seen(there["predictions"][0])],
                    "polygons": [],
                    "truncated": False,
                },
            },
            ("night",),
        ),
        LOOSE: pool_row(LOOSE, "a #1.jpg"),
    }

    def explore(request):
        wanted = request.url.params.get_list("image_uids") or [LOOSE, POOL]
        found = [rows[image_id] for image_id in (LOOSE, POOL) if image_id in wanted]
        return {"images": found, "total": len(found)}

    in_job = {"job_id": 7, "shared_image_id": POOL, "filename": "street.jpg"}
    in_job |= {"id": IN_JOB, "s3_key": "photos/street.jpg", "width": 400, "height": 300}
    fake.on("GET", "/projects/1/explore", explore)
    fake.on("GET", "/projects/1/labels", [CAR, BUS])
    fake.on("GET", "/jobs/7", {"id": 7, "project_id": 1})
    fake.on("GET", "/jobs/7/images", {"images": [in_job], "total": 1})
    fake.on("GET", f"/jobs/7/images/{IN_JOB}/file", png())
    fake.on("GET", f"/images/{IN_JOB}", in_job)
    fake.on("GET", f"/images/{IN_JOB}/annotations", there)
    fake.on(
        "GET",
        f"/shared-images/{POOL}/jobs",
        [{"job_id": 7, "project_id": 1, "task_name": "First", "job_is_archived": False}],
    )
    fake.on("GET", f"/shared-images/{LOOSE}/jobs", [])
    fake.on("GET", f"/shared-images/{LOOSE}", rows[LOOSE])
    fake.on("GET", "/share/original/.*", png())
    fake.on("GET", "/share/thumbnail/.*", png())
    fake.there, fake.rows = there, rows
    return fake


# Searching


async def test_a_search_counts_every_shape_once(connect, project):
    async with connect() as client:
        result = await client.call_tool(
            "search_images", {"project_id": 1, "filter": {"labels": ["car"]}, "limit": 1}
        )
    found = next(row for row in result.structured_content["images"] if row["id"] == POOL)
    # The box of the outline is among the boxes too
    assert found["labels"] == {"Car": 2, "Bus": 1} and found["shapes"] == 3
    assert found["open_suggestions"] == 1 and found["tags"] == ["night"]
    assert result.structured_content["total"] == 2 and result.structured_content["next_page"] == 2
    query = project.sent("GET", "/projects/1/explore")[0].url.params
    assert query["labels"] == CAR["id"] and query["include_polygons"] == "false"


# Looking at one image


@pytest.mark.parametrize("image_id", [POOL, IN_JOB])
async def test_the_list_says_what_the_numbers_are(connect, project, image_id):
    async with connect() as client:
        result = await client.call_tool("view_image", {"image_id": image_id})
    answer = result.structured_content
    assert (answer["job_id"], answer["labels"], answer["suggestions"]) == (7, 3, 1)
    assert answer["whole_image_labels"] == ["Bus"]
    # The oldest first, whatever the order of the API
    assert [(row["number"], row["label"], row["kind"]) for row in answer["shapes"]] == [
        ("1", "Car", "box"),
        ("2", "Car", "outline"),
        ("3", "Bus", "box"),
        ("S1", "Car", "box"),
    ]
    first, last = answer["shapes"][0], answer["shapes"][-1]
    assert first["box"] == [0.1, 0.1, 0.333, 0.4] and first["percent"] == 87
    assert first["source"] == "model:sam3" and last["source"] == "SAM3"
    shown = picture(result)
    # The left side of the first box, and the right side of the bus
    assert has_line(shown, 0.1, 0.25, (0, 0, 255))
    assert has_line(shown, 0.9, 0.25, (255, 0, 0))


async def test_a_region_keeps_the_numbers(connect, project):
    region = {"x_min": 0.5, "y_min": 0, "x_max": 1, "y_max": 0.45}
    async with connect() as client:
        result = await client.call_tool("view_image", {"image_id": POOL, "region": region})
    answer = result.structured_content
    assert [row["number"] for row in answer["shapes"]] == ["3"]
    assert answer["labels"] == 3 and "outside this region: 3" in answer["note"]


async def test_a_region_of_a_few_pixels_shows_what_is_around_it(connect, project):
    region = {"x_min": 0.999, "y_min": 0.999, "x_max": 1, "y_max": 1}
    async with connect() as client:
        result = await client.call_tool("view_image", {"image_id": POOL, "region": region})
    shown = result.structured_content["region"]
    assert shown["x_max"] == shown["y_max"] == 1
    assert (shown["x_max"] - shown["x_min"]) * 400 == pytest.approx(64, abs=0.1)
    assert (shown["y_max"] - shown["y_min"]) * 300 == pytest.approx(64, abs=0.1)


@pytest.mark.parametrize(
    ("show", "numbers"), [("labels", ["1", "2", "3"]), ("suggestions", ["S1"]), ("none", [])]
)
async def test_only_what_is_asked_for_is_drawn(connect, project, show, numbers):
    async with connect() as client:
        result = await client.call_tool("view_image", {"image_id": POOL, "show": show})
    answer = result.structured_content
    assert [row["number"] for row in answer["shapes"]] == numbers
    assert has_line(picture(result), 0.9, 0.25, (255, 0, 0)) is (show == "labels")
    # What is left out is still counted
    assert (answer["labels"], answer["suggestions"]) == (3, 1)


async def test_shapes_past_the_limit_are_drawn_and_said_to_be_missing(connect, project):
    async with connect() as client:
        result = await client.call_tool("view_image", {"image_id": POOL, "limit": 1})
    answer = result.structured_content
    assert len(answer["shapes"]) == 1 and "not listed: 3 more" in answer["note"]
    shown = picture(result)
    assert has_line(shown, 0.9, 0.25, (255, 0, 0))


async def test_stored_outlines_that_cannot_be_drawn_do_not_spoil_the_rest(connect, project):
    project.there["segmentations"] = [
        outline(23, CAR, [[0.5], *SQUARE, [0.5, 0.9, 1]]),
        outline(24, BUS, None),
    ]
    async with connect() as client:
        result = await client.call_tool("view_image", {"image_id": POOL, "show": "labels"})
    boxes = {row["id"]: row["box"] for row in result.structured_content["shapes"]}
    assert boxes[str(UUID(int=23))] == [0.5, 0.5, 0.8, 0.9]
    assert boxes[str(UUID(int=24))] is None and len(boxes) == 4


async def test_an_image_in_no_job_is_shown_without_labels(connect, project):
    async with connect() as client:
        result = await client.call_tool("view_image", {"image_id": LOOSE})
    answer = result.structured_content
    assert answer["job_id"] is None and "in no job" in answer["note"]
    assert picture(result).width > 400
    # A # in a file name does not end the address
    assert project.sent("GET", "/share/original/photos/a #1.jpg")


async def test_an_image_in_several_jobs_needs_the_job(connect, project):
    jobs = [
        {"job_id": job, "project_id": 1, "task_name": "First", "job_is_archived": job == 9}
        for job in (7, 8, 9)
    ]
    project.on("GET", f"/shared-images/{POOL}/jobs", jobs)
    async with connect() as client:
        asked = await client.call_tool("view_image", {"image_id": POOL})
        found = await client.call_tool("view_image", {"image_id": POOL, "job_id": 7})
        wrong = await client.call_tool("view_image", {"image_id": LOOSE, "job_id": 7})
    assert asked.is_error and "7 (project 1, task 'First'), 8" in text(asked)
    assert found.structured_content["job_id"] == 7
    # Not shown from the pool, because the agent expects the labels of that job
    assert wrong.is_error and "not in job 7" in text(wrong)


async def test_a_refusal_is_passed_on(connect, project):
    project.on("GET", f"/images/{IN_JOB}", "No access to this job", status=403)
    async with connect() as client:
        result = await client.call_tool("view_image", {"image_id": IN_JOB})
    assert result.is_error and "No access to this job" in text(result)
    assert not project.sent("GET", "/shared-images/.*")


async def test_a_file_that_cannot_be_shown_is_replaced_by_its_small_copy(connect, project):
    project.on("GET", f"/jobs/7/images/{IN_JOB}/file", b"raw data of a camera")
    async with connect() as client:
        copied = await client.call_tool("view_image", {"image_id": POOL})
        project.on("GET", "/share/thumbnail/.*", "Image not found", status=404)
        failed = await client.call_tool("view_image", {"image_id": POOL})
    assert "smaller copy" in copied.structured_content["note"] and picture(copied)
    assert failed.is_error and "not a picture" in text(failed)


# Looking over many


async def test_a_sheet_numbers_its_images(connect, project):
    async with connect() as client:
        result = await client.call_tool("view_images", {"project_id": 1})
    rows = result.structured_content["images"]
    assert [(row["number"], row["id"]) for row in rows] == [(1, LOOSE), (2, POOL)]
    sheet = picture(result)
    assert max(sheet.size) <= 1280
    # Car and bus are drawn on the second picture, with the name of the color on top
    right = sheet.crop((sheet.width // 2, 40, sheet.width, sheet.height))
    colors = [color for _, color in right.getcolors(1 << 24)]
    assert any(is_near(color, (0, 0, 255)) for color in colors)
    assert any(is_near(color, (255, 0, 0)) for color in colors)


async def test_chosen_images_keep_their_order_and_come_by_either_id(connect, project):
    async with connect() as client:
        result = await client.call_tool(
            "view_images", {"project_id": 1, "image_ids": [IN_JOB, LOOSE, POOL]}
        )
        unknown = await client.call_tool(
            "view_images", {"project_id": 1, "image_ids": [POOL, str(UUID(int=99))]}
        )
    assert [row["id"] for row in result.structured_content["images"]] == [POOL, LOOSE]
    assert unknown.is_error and str(UUID(int=99)) in text(unknown) and POOL not in text(unknown)


async def test_pages_go_on_with_the_numbers(connect, project):
    async with connect() as client:
        result = await client.call_tool(
            "view_images", {"project_id": 1, "image_ids": [POOL, LOOSE], "columns": 1, "page": 2}
        )
    answer = result.structured_content
    assert [(row["number"], row["id"]) for row in answer["images"]] == [(2, LOOSE)]
    assert answer["total"] == 2 and answer["next_page"] is None


async def test_one_missing_picture_does_not_cost_the_others(connect, project):
    project.on("GET", "/share/thumbnail/photos/street.jpg", "Image not found", status=404)
    async with connect() as client:
        result = await client.call_tool("view_images", {"project_id": 1})
    assert not result.is_error and picture(result)


async def test_no_match_is_said_in_words(connect, project):
    project.on("GET", "/projects/1/explore", {"images": [], "total": 0})
    async with connect() as client:
        result = await client.call_tool("view_images", {"project_id": 1})
        both = await client.call_tool(
            "view_images", {"project_id": 1, "image_ids": [POOL], "filter": {}}
        )
    assert "no images" in result.structured_content["note"] and len(result.content) == 1
    assert both.is_error and "not both" in text(both)


# Tags

FREE, LIGHT, SCENE = ({"id": str(UUID(int=number))} for number in (41, 42, 43))
FREE |= {"name": "uncategorized", "display_name": "Uncategorized"}
LIGHT |= {"name": "light", "display_name": "Light"}
SCENE |= {"name": "Scene", "display_name": None}


def tag(number: int, name: str, category: dict, used: int = 0) -> dict:
    row = {"id": str(UUID(int=number)), "name": name, "category_id": category["id"]}
    return {**row, "usage_count": used}


BLURRY, DAY, NIGHT = tag(51, "blurry", FREE, 1), tag(52, "day", LIGHT, 5), tag(53, "night", LIGHT)
OTHER_NIGHT = tag(54, "Night", SCENE)


@pytest.fixture
def tagged(project):
    project.on("GET", "/projects/1/tags", [BLURRY, DAY, NIGHT])
    project.on("GET", "/projects/1/tag-categories", [FREE, LIGHT, SCENE])
    project.on(
        "POST", "/projects/1/tags", lambda request: {"category_id": FREE["id"], **body(request)}
    )
    project.on("POST", "/projects/1/tag-categories", {"id": "new"})
    project.replaced = {}
    project.previews = 0

    def preview(request):
        number = len(body(request).get("shared_image_ids", range(40)))
        # The API gives the categories in any order, and the call is planned again after a question
        project.previews += 1
        replaced = list(project.replaced.items())[:: -1 if project.previews % 2 else 1]
        return {"total_images": number, "conflicts_by_label": dict(replaced)}

    done = {"images_affected": 40, "tags_added": 9, "tags_replaced": 3}
    project.on("POST", "/projects/1/images/bulk-tag/preview", preview)
    project.on("POST", "/projects/1/images/bulk-tag", done)
    project.on("DELETE", "/projects/1/images/bulk-tag", done)
    counts = [{"id": DAY["id"], "count": 9}, {"id": NIGHT["id"], "count": 4}]
    counts.append({"id": BLURRY["id"], "count": 0})
    project.on("GET", "/projects/1/explore/sidebar", {"filtered_images": 40, "tags": counts})
    return project


async def test_tags_of_the_same_name_come_with_an_id(connect, tagged):
    tagged.on("GET", "/projects/1/tags", [BLURRY, DAY, NIGHT, OTHER_NIGHT])
    async with connect() as client:
        result = await client.call_tool("list_tags", {"project_id": 1})
    answer = result.structured_content
    assert [(row["name"], row["category"], row["images"]) for row in answer["tags"]] == [
        ("day", "Light", 5),
        ("blurry", None, 1),
        ("night", "Light", 0),
        ("Night", "Scene", 0),
    ]
    assert [row["id"] for row in answer["tags"]] == [None, None, NIGHT["id"], OTHER_NIGHT["id"]]
    assert answer["categories"] == ["Light", "Scene"]


async def test_tags_are_added_only_where_they_are_missing(connect, tagged):
    wanted = [
        {"name": "Day"},
        {"name": "night", "category": "LIGHT"},
        {"name": "night", "category": "Scene"},
        {"name": "rain", "category": "Weather"},
        {"name": "snow", "category": "weather"},
        {"name": "sharp"},
        {"name": " Sharp "},
    ]
    async with connect() as client:
        result = await client.call_tool("save_tags", {"project_id": 1, "tags": wanted})
    assert result.structured_content == {
        "created": ["night", "rain", "snow", "sharp"],
        "unchanged": ["Day", "night", "Sharp"],
        "new_categories": ["Weather"],
    }
    assert [body(request) for request in tagged.sent("POST", "/projects/1/tags")] == [
        {"name": "night", "category_id": SCENE["id"]},
        {"name": "rain", "category_id": "new"},
        {"name": "snow", "category_id": "new"},
        {"name": "sharp"},
    ]


async def ask(connect, mode, arguments: dict, agrees: bool = True):
    """Call tag_images with a user who can be asked. The agent claims an agreement that it does not have."""
    asked = []

    async def answer(context, params):
        asked.append(params.message)
        return ElicitResult(action="accept", content={"confirm": agrees})

    async with connect(client_mode=mode, client_elicitation_callback=answer) as client:
        arguments = {"project_id": 1, "confirm": "yes", **arguments}
        return await client.call_tool("tag_images", arguments), asked


async def test_a_short_list_is_tagged_without_a_question(connect, mode, tagged):
    arguments = {"tags": ["blurry", "Day"], "image_ids": [IN_JOB, LOOSE]}
    result, asked = await ask(connect, mode, arguments)
    assert not result.is_error and not asked
    # The bulk route only knows the ids of the pool
    assert body(tagged.sent("POST", "/projects/1/images/bulk-tag")[0]) == {
        "shared_image_ids": [POOL, LOOSE],
        "tag_ids": [BLURRY["id"], DAY["id"]],
    }


@pytest.mark.parametrize("agrees", [True, False])
async def test_replacing_other_tags_is_up_to_the_user(connect, mode, tagged, agrees):
    tagged.replaced = {"Light": 1, "Scene": 2}
    arguments = {"tags": ["day"], "image_ids": [POOL]}
    result, asked = await ask(connect, mode, arguments, agrees)
    assert (
        len(asked) == 1 and "1 of 'Light', 2 of 'Scene'" in asked[0] and "'day (Light)'" in asked[0]
    )
    assert result.is_error is not agrees
    assert len(tagged.sent("POST", "/projects/1/images/bulk-tag")) == agrees


@pytest.mark.parametrize("agrees", [True, False])
async def test_tagging_by_filter_is_up_to_the_user(connect, mode, tagged, agrees):
    arguments = {"tags": ["blurry"], "filter": {"labels": ["Car"], "is_annotated": True}}
    result, asked = await ask(connect, mode, arguments, agrees)
    assert len(asked) == 1 and "40 images" in asked[0]
    sent = tagged.sent("POST", "/projects/1/images/bulk-tag")
    assert len(sent) == agrees and result.is_error is not agrees
    if agrees:
        filters = {"labels": [CAR["id"]], "is_annotated": True}
        assert body(sent[0]) == {"scope": {"filters": filters}, "tag_ids": [BLURRY["id"]]}
        assert result.structured_content["replaced"] == 3


@pytest.mark.parametrize("agrees", [True, False])
async def test_removing_says_how_many_images_have_the_tag(connect, mode, tagged, agrees):
    # Both tags are of one category, which only matters for adding
    arguments = {"tags": ["day", "night"], "image_ids": [POOL], "remove": True}
    result, asked = await ask(connect, mode, arguments, agrees)
    assert len(asked) == 1 and "'day (Light)' from 9, 'night (Light)' from 4" in asked[0]
    assert len(tagged.sent("DELETE", ".*")) == agrees
    assert not tagged.sent("POST", "/projects/1/images/bulk-tag")
    if agrees:
        answer = result.structured_content
        assert (answer["removed"], answer["replaced"]) == (9, 0)


@pytest.mark.parametrize(
    ("arguments", "reason"),
    [
        ({"tags": ["day"]}, "Give either"),
        ({"tags": ["day"], "image_ids": [POOL], "filter": {}}, "Give either"),
        ({"tags": ["day", "night"], "filter": {}}, "only one tag of the category 'Light'"),
        ({"tags": ["rain"], "filter": {}}, "There is no tag 'rain'"),
        ({"tags": ["blurry"], "filter": {}, "remove": True}, "Nothing to remove"),
        ({"tags": ["day"], "image_ids": [str(UUID(int=99))]}, "Not among the images"),
    ],
)
async def test_what_cannot_be_meant_is_refused(connect, tagged, arguments, reason):
    async with connect() as client:
        result = await client.call_tool(
            "tag_images", {"project_id": 1, "confirm": "yes", **arguments}
        )
    assert result.is_error and reason in text(result)
    assert not tagged.sent("POST|DELETE", "/projects/1/images/bulk-tag")


async def test_a_client_that_cannot_ask_has_to_confirm(connect, mode, tagged):
    arguments = {"project_id": 1, "tags": ["day"], "filter": {}}
    async with connect(client_mode=mode) as client:
        refused = await client.call_tool("tag_images", arguments)
        assert refused.is_error and "Ask the user" in text(refused)
        assert not tagged.sent("POST", "/projects/1/images/bulk-tag")
        done = await agreed(client, "tag_images", arguments)
    assert not done.is_error and len(tagged.sent("POST", "/projects/1/images/bulk-tag")) == 1


async def test_only_the_labels_asked_for_are_drawn(connect, project):
    async with connect() as client:
        result = await client.call_tool("view_image", {"image_id": POOL, "labels": ["bus"]})
    found = result.structured_content
    # The numbers stay those of the whole list
    assert {shape["label"] for shape in found["shapes"]} == {"Bus"}
    assert "Shapes with other labels" in found["note"] and found["labels"] == 3


async def test_labels_in_an_archived_job_are_shown(connect, project):
    """The tool once said that such an image has no labels."""
    archived = {"job_id": 7, "project_id": 1, "task_name": "First", "job_is_archived": True}
    project.on("GET", f"/shared-images/{POOL}/jobs", [archived])
    async with connect() as client:
        result = await client.call_tool("view_image", {"image_id": POOL})
    assert result.structured_content["job_id"] == 7 and result.structured_content["labels"] == 3


async def test_a_yes_to_a_filter_does_not_cover_images_that_match_later(connect, mode, tagged):
    arguments = {"project_id": 1, "tags": ["day"], "filter": {}}
    asked = []

    async def answer(context, params):
        asked.append(params.message)
        tagged.replaced = {"Light": 7}
        return ElicitResult(action="accept", content={"confirm": True})

    async with connect(client_mode=mode, client_elicitation_callback=answer) as client:
        result = await client.call_tool("tag_images", arguments)
    done = tagged.sent("POST", "/projects/1/images/bulk-tag")
    if mode == "legacy":
        assert result.is_error and "while the user was deciding" in text(result) and not done
    else:
        assert len(asked) == 2 and "7 of 'Light'" in asked[1] and len(done) == 1


async def test_newer_apis_count_removed_tags_by_themselves(connect, mode, tagged):
    done = {"images_affected": 40, "tags_added": 0, "tags_removed": 7}
    tagged.on("DELETE", "/projects/1/images/bulk-tag", done)
    arguments = {"tags": ["day"], "image_ids": [POOL], "remove": True}
    result, _ = await ask(connect, mode, arguments, True)
    assert result.structured_content["removed"] == 7
