"""Dataset versions: frozen images and labels."""

import httpx
import pytest

from annotateanu_mcp.config import Settings
from annotateanu_mcp.server import create_server
from annotateanu_mcp.tools import versions

from .conftest import body, text

CAR, BUS = (f"{n}1111111-1111-1111-1111-111111111111" for n in (1, 2))
IMAGE, OTHER, BUILT = (f"aaaaaaaa-0000-0000-0000-00000000000{n}" for n in (1, 2, 3))
PATH = "/projects/1/versions"
ZIP = b"PK" + bytes(5000)


def id_of(number: int) -> str:
    return f"eeeeeeee-0000-0000-0000-{number:012}"


def version(number: int, state: str = "frozen", **changes) -> dict:
    return {
        "id": id_of(number),
        "number": number,
        "state": state,
        "error": "The share is away" if state == "failed" else None,
        "note": "For the night model",
        "which": "approved",
        "label_filter": None,
        "duplicates": "last",
        "images": 10,
        "labels": [
            {"id": CAR, "name": "Car", "color": "#000000", "count": 20},
            {"id": BUS, "name": "Bus", "color": None, "count": 0},
        ],
        "label_count": 20,
        "kinds": {"box": 15, "outline": 4, "tag": 1},
        "splits": {"train": 8, "val": 2},
        "size_bytes": 3_000_000,
        "checksum": "abc",
        "changes": {"number": number - 1, "new": 3, "changed": 2, "gone": 1, "same": 5}
        if number > 1
        else None,
        "missing": {"count": 1, "files": ["a/lost.jpg"]},
        "files_done": 4,
        "files_total": 10,
        "is_checking": False,
        "files_checked_at": None,
        "file_problems": {"count": 0, "files": []},
        "download_count": 2,
        "last_downloaded_at": None,
        "created_by": "Ana",
        "created_at": "2026-12-26T10:00:00Z",
        "frozen_at": None if state == "freezing" else "2026-12-26T10:01:00Z",
        **changes,
    }


def preview(**changes) -> dict:
    nobody = {"images": 0, "jobs": 0, "tasks": [], "task_count": 0}
    return {
        "number": 6,
        "is_freezing": False,
        "choices": {"approved": 10, "completed": 12, "all": 30},
        "images": 10,
        "labels": [{"id": CAR, "name": "Car", "color": None, "count": 20}],
        "splits": {"train": 8, "val": 2},
        "duplicates": 0,
        "unapproved": {"images": 2, "jobs": 1, "tasks": ["May"], "task_count": 1},
        "unfinished": nobody,
        "in_no_task": 7,
        "suggestions": 0,
        "missing": {"count": 0, "files": []},
        "previous_number": 5,
        "previous_labels": [],
        **changes,
    }


def difference(number: int | None = 5, **counts) -> dict:
    return {
        "number": number,
        "counts": {"new": 1, "changed": 0, "gone": 0, "same": 9, **counts},
        "pictures": [],
    }


def shape(label: str) -> dict:
    return {"label": label, "kind": "box", "box": [0, 0, 1, 1], "polygon": None}


@pytest.fixture
def project(fake):
    """Versions 5 (being made), 4, 2 and 1 (failed). Number 3 was deleted."""
    rows = [version(5, "freezing"), version(4), version(2), version(1, "failed")]
    fake.rows = rows

    def listed(request: httpx.Request) -> dict:
        query = request.url.params
        start = int(query["offset"])
        newest = next((row["number"] for row in fake.rows if row["state"] == "frozen"), None)
        return {
            "versions": fake.rows[start : start + int(query["limit"])],
            "total": len(fake.rows),
            "newest": newest,
            "people": [],
        }

    fake.on(
        "GET",
        "/projects/1/labels",
        [{"id": CAR, "name": "Car", "color": "#"}, {"id": BUS, "name": "Bus", "color": "#"}],
    )
    fake.on("GET", PATH, listed)
    fake.on("POST", f"{PATH}/preview", preview())
    fake.on("POST", f"{PATH}/preview/changes", difference())
    fake.on("POST", PATH, version(6, "freezing"))
    fake.on("GET", f"{PATH}/{id_of(6)}", version(6))
    fake.on(
        "GET",
        f"{PATH}/{id_of(4)}/compare",
        {
            "before": {},
            "after": {},
            "counts": {"new": 3, "changed": 2, "gone": 1, "same": 5},
            "labels": [{"id": CAR, "name": "Car", "color": None, "before": 18, "after": 20}],
            "kinds": {"relabelled": 2, "added": 1, "split": 1},
        },
    )
    fake.on(
        "GET",
        f"{PATH}/{id_of(4)}/compare/images",
        {"images": [{"id": IMAGE, "filename": "a.jpg", "changes": 5}], "total": 2},
    )
    changes = [
        *[{"kind": "relabelled", "before": shape(CAR), "after": shape(BUS)}] * 2,
        {"kind": "added", "before": None, "after": shape(CAR)},
        {"kind": "removed", "before": shape(OTHER), "after": None},
        {"kind": "split", "before": None, "after": None},
        {"kind": "file", "before": None, "after": None},
    ]
    fake.on(
        "GET",
        f"{PATH}/{id_of(4)}/compare/images/{IMAGE}",
        {"before": {"split": "train"}, "after": {"split": "val"}, "changes": changes},
    )
    built = {"id": BUILT, "status": "completed", "error": None, "size_bytes": len(ZIP), "key": None}
    fake.built = built
    fake.on("POST", f"{PATH}/{id_of(4)}/downloads", {**built, "status": "pending"})
    fake.on("GET", f"{PATH}/{id_of(4)}/downloads/{BUILT}", lambda _: fake.built)
    fake.on("GET", f"/projects/1/exports/{BUILT}/download", ZIP)
    return fake


ONE = {"project_id": 1}


# --- Looking ---


async def test_versions_come_in_pages(connect, mode, project):
    async with connect(client_mode=mode) as client:
        result = await client.call_tool("list_dataset_versions", {**ONE, "page": 2, "limit": 2})
    seen = result.structured_content
    assert [row["version"] for row in seen["versions"]] == [2, 1]
    assert (seen["total"], seen["newest"], seen["next_page"]) == (4, 4, None)
    assert seen["versions"][0]["splits"] == {"train": 8, "val": 2, "test": 0, "none": 0}
    assert seen["versions"][0]["since_previous"]["compared_with"] == 1
    assert seen["versions"][1]["since_previous"] is None


async def test_the_newest_version_is_the_newest_frozen_one(connect, mode, project):
    async with connect(client_mode=mode) as client:
        result = await client.call_tool("get_dataset_version", ONE)
    seen = result.structured_content
    assert seen["version"] == 4 and seen["labels"] == {"Car": 20, "Bus": 0}
    assert seen["kinds"] == {"boxes": 15, "outlines": 4, "whole_images": 1}
    assert seen["files_missing"] == ["a/lost.jpg"] and seen["files_missing_count"] == 1
    assert seen["progress"] is None and "download_dataset_version and version=4" in seen["next"]
    assert seen["link"].endswith(f"?tab=versions&version={id_of(4)}")


async def test_a_version_that_is_being_made_says_how_far_it_is(connect, project):
    async with connect() as client:
        made = (
            await client.call_tool("get_dataset_version", {**ONE, "version": 5})
        ).structured_content
        failed = (
            await client.call_tool("get_dataset_version", {**ONE, "version": 1})
        ).structured_content
    assert (
        made["progress"] == "4 of 10 image files read"
        and "version=5 in half a minute" in made["next"]
    )
    assert (failed["state"], failed["error"]) == ("failed", "The share is away")


async def test_an_old_version_is_found_behind_the_first_page(connect, project):
    project.rows = [version(number) for number in range(150, 0, -1)]
    async with connect() as client:
        result = await client.call_tool("get_dataset_version", {**ONE, "version": 7})
    assert result.structured_content["version"] == 7
    assert [one.url.params["offset"] for one in project.sent("GET", PATH)] == ["0", "100"]


@pytest.mark.parametrize("number", [3, 9])
async def test_a_number_without_a_version(connect, project, number):
    async with connect() as client:
        result = await client.call_tool("get_dataset_version", {**ONE, "version": number})
    assert result.is_error and f"no version {number}" in text(result)


async def test_a_project_without_versions(connect, project):
    project.rows = []
    async with connect() as client:
        listed = await client.call_tool("list_dataset_versions", ONE)
        one = await client.call_tool("get_dataset_version", ONE)
    assert listed.structured_content["versions"] == []
    assert one.is_error and "no frozen version yet" in text(one)


# --- Making one ---


@pytest.mark.parametrize(
    ("given", "sent"),
    [
        ({}, {"which": "approved", "duplicates": "last"}),
        (
            {"images": "all", "leave_out_doubles": True},
            {"which": "all", "duplicates": "leave_out"},
        ),
        (
            {"filter": {"labels": ["Bus"]}, "labels": ["car"]},
            {
                "which": "chosen",
                "duplicates": "last",
                "scope": {"filters": {"labels": [BUS]}},
                "label_ids": [CAR],
            },
        ),
        ({"filter": {}}, {"which": "chosen", "duplicates": "last", "scope": {"filters": {}}}),
    ],
)
async def test_a_version_gets_what_was_previewed(connect, mode, project, given, sent):
    async with connect(client_mode=mode) as client:
        seen = await client.call_tool("preview_dataset_version", {**ONE, **given})
        made = await client.call_tool("create_dataset_version", {**ONE, **given, "note": "Night"})
    assert not seen.is_error and not made.is_error, text(seen) + text(made)
    assert [body(one) for one in project.sent("POST", f"{PATH}/preview")] == [sent, sent]
    assert body(project.sent("POST", f"{PATH}/preview/changes")[0]) == {**sent, "limit": 1}
    assert body(project.sent("POST", PATH)[0]) == {**sent, "note": "Night"}


async def test_a_filter_and_a_choice_do_not_go_together(connect, project):
    async with connect() as client:
        result = await client.call_tool(
            "create_dataset_version", {**ONE, "images": "approved", "filter": {}}
        )
    assert result.is_error and "not both" in text(result) and not project.sent("POST", ".*")


async def test_a_sound_preview_has_no_warnings(connect, mode, project):
    async with connect(client_mode=mode) as client:
        result = await client.call_tool("preview_dataset_version", ONE)
    seen = result.structured_content
    assert (seen["version"], seen["images"], seen["annotations"]) == (6, 10, 20)
    assert seen["left_out"]["not_approved"] == {"images": 2, "jobs": 1, "tasks": ["May"]}
    assert seen["left_out"]["in_no_task"] == 7
    assert seen["images_per_choice"] == {"approved": 10, "completed": 12, "all": 30}
    assert seen["since_newest"]["compared_with"] == 5 and seen["since_newest"]["new"] == 1
    assert seen["warnings"] == []


async def test_the_preview_says_what_would_go_wrong(connect, project):
    trouble = preview(
        is_freezing=True,
        suggestions=12,
        splits={"none": 10},
        missing={"count": 3, "files": ["x.jpg"]},
        # What is not left out by the choice comes without numbers
        unapproved={},
        unfinished={},
    )
    project.on("POST", f"{PATH}/preview", trouble)
    project.on("POST", f"{PATH}/preview/changes", difference(new=0))
    async with connect() as client:
        result = await client.call_tool(
            "preview_dataset_version", {**ONE, "images": "all", "labels": ["Car"]}
        )
    said = " ".join(result.structured_content["warnings"])
    for part in (
        "Another version is being made",
        "nobody has decided about: 12",
        "file is gone: 3",
        "nobody approved",
        "without the chosen labels",
        "split val",
        "without a split: 10",
        "are the same as in version 5",
        "image files were replaced",
    ):
        assert part in said


async def test_a_choice_that_comes_to_nothing_says_what_would_not(connect, project):
    project.on("POST", f"{PATH}/preview", preview(images=0, labels=[], splits={}))
    async with connect() as client:
        result = await client.call_tool("preview_dataset_version", ONE)
    [warning] = result.structured_content["warnings"]
    assert "approved 10, completed 12, all 30" in warning


async def test_the_first_version_is_compared_with_nothing(connect, project):
    project.on("POST", f"{PATH}/preview/changes", difference(None, new=10, same=0))
    async with connect() as client:
        result = await client.call_tool("preview_dataset_version", ONE)
    assert result.structured_content["since_newest"] is None


async def test_who_may_not_make_one_hears_why(connect, project):
    project.on("POST", f"{PATH}/preview", "This action requires at least 'maintainer' role", 403)
    async with connect() as client:
        result = await client.call_tool("preview_dataset_version", ONE)
    assert result.is_error and "maintainer" in text(result)


async def test_a_token_that_only_reads_is_named_as_the_reason(connect, project):
    project.on("POST", PATH, "This access token can only read", 403)
    async with connect() as client:
        result = await client.call_tool("create_dataset_version", ONE)
    assert result.is_error and "Its owner made it so" in text(result)


async def test_a_version_that_is_soon_done_comes_back_frozen(connect, mode, project, quick_clock):
    answers = iter([version(6, "freezing"), version(6)])
    project.on("GET", f"{PATH}/{id_of(6)}", lambda _: next(answers))
    project.on("POST", f"{PATH}/preview", preview(suggestions=2))
    steps = []

    async def show(done, total, message):
        steps.append((done, message))

    async with connect(client_mode=mode) as client:
        result = await client.call_tool("create_dataset_version", ONE, progress_callback=show)
    seen = result.structured_content
    assert (seen["version"], seen["state"], seen["images"]) == (6, "frozen", 10)
    assert "nobody has decided about: 2" in seen["warnings"][0]
    assert len(steps) == 2 and steps == sorted(set(steps)) and "4 of 10" in steps[0][1]


async def test_a_version_that_takes_long_is_handed_over(connect, project, monkeypatch):
    monkeypatch.setattr(versions, "WAIT", 0.2)
    project.on("GET", f"{PATH}/{id_of(6)}", version(6, "freezing"))
    async with connect() as client:
        result = await client.call_tool("create_dataset_version", ONE)
    seen = result.structured_content
    assert seen["state"] == "freezing" and "get_dataset_version with version=6" in seen["next"]


async def test_a_preview_with_a_filter_does_not_claim_to_have_counted(connect, mode, project):
    """api-core answers 0 for images in no task when there is a filter, whatever their number is."""
    project.on("POST", f"{PATH}/preview", preview(in_no_task=0, unapproved={}, unfinished={}))
    async with connect(client_mode=mode) as client:
        result = await client.call_tool("preview_dataset_version", {**ONE, "filter": {}})
    seen = result.structured_content
    assert seen["left_out"]["in_no_task"] is None
    assert any("in no task are left out" in warning for warning in seen["warnings"])


def _is_away(request: httpx.Request):
    raise httpx.ConnectError("away", request=request)


@pytest.mark.parametrize("trouble", ["no answer", 502])
async def test_a_version_is_not_lost_when_the_server_is_away_for_a_moment(
    connect, project, trouble
):
    answer = (_is_away,) if trouble == "no answer" else ("Bad gateway", trouble)
    project.on("GET", f"{PATH}/{id_of(6)}", *answer)
    async with connect() as client:
        result = await client.call_tool("create_dataset_version", ONE)
    assert not result.is_error, text(result)
    seen = result.structured_content
    assert (seen["version"], seen["state"]) == (6, "freezing") and "version=6" in seen["next"]


async def test_a_version_that_somebody_stops_is_not_still_being_made(connect, project):
    project.on("GET", f"{PATH}/{id_of(6)}", "Version not found", 404)
    async with connect() as client:
        result = await client.call_tool("create_dataset_version", ONE)
    assert result.is_error and "Version not found" in text(result)


@pytest.mark.parametrize(
    ("changes", "said"),
    [
        ({"is_freezing": True}, "Another version is being made"),
        ({"images": 0}, "approved 10, completed 12, all 30"),
        ({"images": 0, "missing": {"count": 4, "files": []}}, "files of all 4 images are gone"),
    ],
)
async def test_what_cannot_be_made_is_not_started(connect, project, changes, said):
    project.on("POST", f"{PATH}/preview", preview(**changes))
    async with connect() as client:
        result = await client.call_tool("create_dataset_version", ONE)
    assert result.is_error and said in text(result) and not project.sent("POST", PATH)


async def test_a_queue_that_is_away_fails_at_once(connect, project):
    project.on("POST", PATH, version(6, "failed"))
    async with connect() as client:
        result = await client.call_tool("create_dataset_version", ONE)
    assert result.is_error and "The share is away" in text(result)
    assert not project.sent("GET", f"{PATH}/{id_of(6)}")


# --- Comparing ---


async def test_the_last_two_frozen_versions_are_compared(connect, mode, project):
    async with connect(client_mode=mode) as client:
        result = await client.call_tool("compare_dataset_versions", {**ONE, "limit": 1})
    seen = result.structured_content
    assert (seen["images"]["compared_with"], seen["after"]) == (2, 4)
    assert seen["images"]["gone"] == 1
    assert seen["labels"] == [{"label": "Car", "before": 18, "after": 20}]
    assert seen["kinds_of_change"] == {"relabelled": 2, "added": 1, "split": 1}
    [image] = seen["examples"]
    assert image["image_id"] == IMAGE and image["changes"] == {
        "relabelled 'Car' to 'Bus'": 2,
        "added 'Car'": 1,
        "removed 'unknown label'": 1,
        "split train to val": 1,
        "another image file": 1,
    }
    assert (seen["total"], seen["next_page"]) == (2, 2)
    assert seen["link"].endswith(f"version={id_of(4)}&from={id_of(2)}")
    for asked in project.sent("GET", ".*/compare.*"):
        assert asked.url.params["from"] == id_of(2)


async def test_images_of_one_version_only_are_not_looked_into(connect, project):
    async with connect() as client:
        result = await client.call_tool(
            "compare_dataset_versions", {**ONE, "before": 2, "after": 4, "group": "new", "page": 2}
        )
    [image] = result.structured_content["examples"]
    assert image["annotations"] == 5 and image["changes"] is None
    [asked] = project.sent("GET", ".*/compare/images")
    assert (asked.url.params["group"], asked.url.params["offset"]) == ("new", "10")
    assert not project.sent("GET", f".*/compare/images/{IMAGE}")


@pytest.mark.parametrize(
    ("given", "said"),
    [
        ({"before": 4, "after": 4}, "the same version"),
        ({"after": 2}, "no frozen version before version 2"),
        ({"after": 5}, "still being made"),
        ({"before": 1}, "could not be made"),
        ({"before": 3}, "no version 3"),
        ({"group": "new", "kind": "added"}, "group=changed"),
    ],
)
async def test_what_cannot_be_compared(connect, project, given, said):
    async with connect() as client:
        result = await client.call_tool("compare_dataset_versions", {**ONE, **given})
    assert result.is_error and said in text(result)
    assert not project.sent("GET", ".*/compare")


# --- Downloading ---


@pytest.mark.parametrize(
    ("name", "content", "file"),
    [
        ("coco_boxes", "boxes", "coco"),
        ("coco_outlines", "outlines", "coco"),
        ("yolo_boxes", "boxes", "yolo"),
        ("yolo_outlines", "outlines", "yolo"),
        ("classification_csv", "tags", "csv"),
    ],
)
async def test_the_format_decides_what_is_asked_for(
    connect, project, tmp_path, name, content, file
):
    async with connect(download_dir=tmp_path) as client:
        await client.call_tool("download_dataset_version", {**ONE, "format": name})
    [asked] = project.sent("POST", ".*/downloads")
    assert body(asked) == {"content": content, "format": file, "with_images": False}


async def test_a_version_is_saved_and_replaces_nothing(connect, mode, project, tmp_path):
    folder = tmp_path / "versions"
    folder.mkdir()
    (folder / "project-1-version-4-yolo_boxes-images.zip").write_text("mine")
    call = {**ONE, "version": 4, "format": "yolo_boxes", "include_images": True}
    async with connect(client_mode=mode, download_dir=folder) as client:
        result = await client.call_tool("download_dataset_version", call)
    seen = result.structured_content
    saved = folder / "project-1-version-4-yolo_boxes-images-2.zip"
    assert seen["path"] == str(saved) and saved.read_bytes() == ZIP
    assert (folder / "project-1-version-4-yolo_boxes-images.zip").read_text() == "mine"
    assert len(list(folder.iterdir())) == 2
    assert seen["warnings"] == [
        "Outlines that are written as the box around them: 4",
        "Labels of whole images are not in it: 1",
    ]


async def test_a_large_file_is_fetched_with_the_next_call(
    connect, project, tmp_path, monkeypatch, quick_clock
):
    monkeypatch.setattr(versions, "WAIT", 0.2)
    project.built = {**project.built, "status": "processing", "size_bytes": None}
    call = ("download_dataset_version", {**ONE, "format": "coco_boxes"})
    async with connect(download_dir=tmp_path / "versions") as client:
        first = (await client.call_tool(*call)).structured_content
        assert first["path"] is None and "same arguments and version=4" in first["next"]
        project.built = {**project.built, "status": "completed", "size_bytes": len(ZIP)}
        monkeypatch.setattr(versions, "WAIT", 10)
        second = (await client.call_tool(*call)).structured_content
    assert second["path"] and second["next"] is None
    asked = [body(one) for one in project.sent("POST", ".*/downloads")]
    assert len(asked) == 2 and asked[0] == asked[1]


async def test_a_replaced_picture_is_the_reason_that_is_given(connect, project, tmp_path):
    project.built = {**project.built, "status": "failed", "error": "1 image file was changed"}
    async with connect(download_dir=tmp_path / "versions") as client:
        result = await client.call_tool(
            "download_dataset_version", {**ONE, "format": "yolo_boxes", "include_images": True}
        )
    assert result.is_error and "1 image file was changed" in text(result)
    assert not (tmp_path / "versions").exists()


@pytest.mark.parametrize(
    ("given", "kinds", "said"),
    [
        ({"format": "classification_csv"}, {"box": 3}, "has a label as a whole"),
        ({"format": "yolo_boxes"}, {"tag": 3}, "no boxes and no outlines"),
        ({"format": "yolo_boxes", "version": 5}, {}, "still being made"),
        ({"format": "yolo_boxes"}, {"box": 3}, "ANNOTATEANU_DOWNLOAD_DIR"),
    ],
)
async def test_nothing_is_built_that_could_not_be_used(connect, project, given, kinds, said):
    project.rows[1]["kinds"] = kinds
    async with connect() as client:
        result = await client.call_tool("download_dataset_version", {**ONE, **given})
    assert result.is_error and said in text(result) and not project.sent("POST", ".*")


# --- Who gets the tools ---


async def test_reading_needs_no_token_that_can_write(connect, project):
    """api-core lets a token that only reads use GET, and those POST routes that it marks."""
    async with connect(read_only=True) as client:
        offered = {tool.name for tool in (await client.list_tools()).tools}
        reading = {
            spec.fn.__name__ for spec in versions.toolset.specs if spec.fn.__name__ in offered
        }
        assert reading == {
            "list_dataset_versions",
            "get_dataset_version",
            "preview_dataset_version",
            "compare_dataset_versions",
        }
        for name in reading:
            result = await client.call_tool(name, ONE)
            assert not result.is_error, text(result)
    others = {one.url.path for one in project.requests if one.method != "GET"}
    assert others == {f"/api/v1{PATH}/preview", f"/api/v1{PATH}/preview/changes"}


async def test_files_are_only_saved_where_the_user_is(tmp_path):
    made = create_server(Settings(download_dir=tmp_path), "http")
    names = {tool.name for tool in await made.list_tools()}
    assert "create_dataset_version" in names and "download_dataset_version" not in names
