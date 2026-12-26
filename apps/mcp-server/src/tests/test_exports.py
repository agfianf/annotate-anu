import httpx
import pytest

from annotateanu_mcp.config import Settings
from annotateanu_mcp.server import create_server
from annotateanu_mcp.tools import exports

from .conftest import body, text

CAR = "11111111-1111-1111-1111-111111111111"
BUS = "22222222-2222-2222-2222-222222222222"
EXPORT = "33333333-3333-3333-3333-333333333333"
ZIP = b"PK" + bytes(5000)


def preview(**changes):
    return {
        "image_count": 10,
        "annotation_counts": {"detection": 20},
        "class_counts": {"Car": 20, "Bus": 0},
        "split_counts": {"train": 8, "val": 2, "test": 0, "none": 0},
        "warnings": [],
        **changes,
    }


def export(status="completed", **changes):
    done = status == "completed"
    return {
        "id": EXPORT,
        "name": "../../evil",
        "export_mode": "detection",
        "output_format": "yolo_detect",
        "include_images": True,
        "status": status,
        "summary": {
            "image_count": 10,
            "annotation_count": 20,
            "class_counts": {"Car": 20},
            "split_counts": {"train": 8, "val": 2},
        }
        if done
        else None,
        "artifact_size_bytes": len(ZIP) if done else None,
        "message": None,
        "error_message": "The disk is full" if status == "failed" else None,
        "created_by_user": {"full_name": "Ana"},
        "created_at": "2026-01-01T10:00:00Z",
        **changes,
    }


@pytest.fixture
def project(fake, monkeypatch):
    fake.on(
        "GET",
        "/projects/1/labels",
        [
            {"id": CAR, "name": "Car", "color": "#000000"},
            {"id": BUS, "name": "Bus", "color": "#000000"},
        ],
    )
    fake.on("GET", "/projects/1/explore", {"images": [], "total": 0})
    fake.on("POST", "/projects/1/exports/preview", preview())
    fake.on("POST", "/projects/1/exports", export("pending"))
    fake.on("GET", f"/projects/1/exports/{EXPORT}", export())
    fake.on(
        "GET",
        f"/projects/1/exports/{EXPORT}/download",
        lambda _: httpx.Response(
            200,
            content=ZIP,
            headers={"content-disposition": 'attachment; filename="../../evil.zip"'},
        ),
    )
    return fake


@pytest.mark.parametrize(
    ("name", "mode", "output", "options"),
    [
        ("coco_boxes", "detection", "coco_json", {"include_bbox_from_segmentation": True}),
        ("yolo_boxes", "detection", "yolo_detect", {"include_bbox_from_segmentation": True}),
        (
            "coco_outlines",
            "segmentation",
            "coco_json",
            {"convert_bbox_to_segmentation": False, "include_bbox_alongside_segmentation": True},
        ),
        (
            "yolo_outlines",
            "segmentation",
            "yolo_seg",
            {"convert_bbox_to_segmentation": False, "include_bbox_alongside_segmentation": False},
        ),
        ("classification_csv", "classification", "manifest_csv", {}),
    ],
)
async def test_the_format_decides_what_kind_of_label_is_written(
    connect, project, name, mode, output, options
):
    async with connect() as client:
        await client.call_tool("preview_export", {"project_id": 1, "format": name})
    sent = body(project.sent("POST", ".*/preview")[0])
    assert (sent["export_mode"], sent["output_format"]) == (mode, output)
    assert sent["mode_options"] == options


async def test_labels_choose_shapes_and_the_filter_chooses_images(connect, project):
    async with connect() as client:
        await client.call_tool(
            "preview_export",
            {
                "project_id": 1,
                "format": "coco_boxes",
                "labels": ["car"],
                "convert_shapes": False,
                "filter": {"labels": ["Bus"]},
            },
        )
    sent = body(project.sent("POST", ".*/preview")[0])
    assert sent["mode_options"] == {"label_filter": [CAR], "include_bbox_from_segmentation": False}
    assert sent["filter_snapshot"] == {"labels": [BUS]}


async def test_labels_that_classification_would_ignore_are_refused(connect, project):
    async with connect() as client:
        result = await client.call_tool(
            "create_export", {"project_id": 1, "format": "classification_csv", "labels": ["Car"]}
        )
    assert result.is_error and "Leave them out" in text(result)
    assert not project.sent("POST", ".*")


async def test_a_format_that_loses_the_classes_is_not_offered(connect, project):
    async with connect() as client:
        result = await client.call_tool(
            "create_export", {"project_id": 1, "format": "image_folder"}
        )
    assert result.is_error and "classification_csv" in text(result)
    assert not project.sent("POST", ".*")


async def test_the_preview_says_what_would_go_wrong(connect, project):
    project.on(
        "GET",
        "/projects/1/explore",
        lambda request: {
            "images": [],
            "total": 3 if request.url.params.get("has_suggestions") == "true" else 10,
        },
    )
    project.on(
        "POST",
        ".*/preview",
        preview(
            split_counts={"train": 4, "val": 0, "test": 0, "none": 0},
            warnings=["2 outlines left out"],
        ),
    )
    async with connect() as client:
        result = await client.call_tool("preview_export", {"project_id": 1, "format": "yolo_boxes"})
    found = result.structured_content
    assert found["annotations"] == 20 and found["labels"] == {"Car": 20}
    said = " ".join(found["warnings"])
    for part in (
        "2 outlines left out",
        "nobody has decided about: 3",
        "split val",
        "without a split go to train",
        "include_images=true",
    ):
        assert part in said


async def test_a_sound_export_has_no_warnings(connect, project):
    async with connect() as client:
        result = await client.call_tool(
            "preview_export", {"project_id": 1, "format": "yolo_boxes", "include_images": True}
        )
    assert result.structured_content["warnings"] == []


async def test_nothing_is_created_for_no_images(connect, project):
    project.on("POST", ".*/preview", preview(image_count=0))
    async with connect() as client:
        result = await client.call_tool("create_export", {"project_id": 1, "format": "coco_boxes"})
    assert result.is_error and "No image matches" in text(result)
    assert not project.sent("POST", "/projects/1/exports")


async def test_an_export_that_is_soon_done_comes_back_done(connect, mode, project, quick_clock):
    answers = iter([export("processing"), export()])
    project.on("GET", f"/projects/1/exports/{EXPORT}", lambda _: next(answers))
    steps = []

    async def show(done, total, message):
        steps.append(done)

    async with connect(client_mode=mode) as client:
        result = await client.call_tool(
            "create_export", {"project_id": 1, "format": "yolo_boxes"}, progress_callback=show
        )
    found = result.structured_content
    assert (found["status"], found["images"], found["labels"]) == ("completed", 10, {"Car": 20})
    assert "tab=history" in found["link"]
    assert len(steps) == 2 and steps == sorted(set(steps))


async def test_an_export_that_takes_long_is_handed_over(connect, project, monkeypatch):
    monkeypatch.setattr(exports, "WAIT", 0.2)
    project.on("GET", f"/projects/1/exports/{EXPORT}", export("processing"))
    async with connect() as client:
        result = await client.call_tool("create_export", {"project_id": 1, "format": "yolo_boxes"})
    found = result.structured_content
    assert found["id"] == EXPORT and found["images"] is None and "get_export" in found["next"]


async def test_a_queue_that_is_away_fails_at_once(connect, project):
    project.on("POST", "/projects/1/exports", export("failed"))
    async with connect() as client:
        result = await client.call_tool("create_export", {"project_id": 1, "format": "yolo_boxes"})
    assert result.is_error and "The disk is full" in text(result)
    assert not project.sent("GET", f"/projects/1/exports/{EXPORT}")


async def test_only_maintainers_create_exports(connect, project):
    project.on("POST", "/projects/1/exports", "Insufficient permissions", status=403)
    async with connect() as client:
        result = await client.call_tool("create_export", {"project_id": 1, "format": "yolo_boxes"})
    assert result.is_error and "Only maintainers" in text(result)


async def test_a_download_stays_in_the_folder_and_replaces_nothing(connect, project, tmp_path):
    folder = tmp_path / "exports"
    folder.mkdir()
    taken = folder / "project-1-yolo_boxes-33333333.zip"
    taken.write_text("mine")
    async with connect(download_dir=folder) as client:
        for _ in range(2):
            result = await client.call_tool(
                "download_export", {"project_id": 1, "export_id": EXPORT}
            )
    assert taken.read_text() == "mine"
    names = [f"project-1-yolo_boxes-33333333{end}.zip" for end in ("", "-2", "-3")]
    assert sorted(file.name for file in folder.iterdir()) == sorted(names)
    assert result.structured_content["path"] == str(folder / names[2])
    assert (folder / names[2]).read_bytes() == ZIP
    assert {file.name for file in tmp_path.iterdir()} <= {"exports", "credentials.json"}


async def test_half_a_download_leaves_nothing(connect, project, tmp_path):
    project.on("GET", f"/projects/1/exports/{EXPORT}", export(artifact_size_bytes=len(ZIP) + 1))
    folder = tmp_path / "exports"
    async with connect(download_dir=folder) as client:
        result = await client.call_tool("download_export", {"project_id": 1, "export_id": EXPORT})
    assert result.is_error and "nothing was saved" in text(result)
    assert list(folder.iterdir()) == []


async def test_a_download_needs_a_finished_export_and_a_folder(connect, project, tmp_path):
    call = ("download_export", {"project_id": 1, "export_id": EXPORT})
    async with connect() as client:
        result = await client.call_tool(*call)
        assert result.is_error and "ANNOTATEANU_DOWNLOAD_DIR" in text(result)
    project.on("GET", f"/projects/1/exports/{EXPORT}", export("processing"))
    async with connect(download_dir=tmp_path) as client:
        result = await client.call_tool(*call)
        assert result.is_error and "processing" in text(result)
    assert not project.sent("GET", ".*/download")


async def test_who_gets_the_tools(tmp_path):
    settings = Settings(access_token="token", download_dir=tmp_path)

    async def names(server):
        return {tool.name for tool in await server.list_tools()} & {
            spec.fn.__name__ for spec in exports.toolset.specs
        }

    assert "download_export" in await names(create_server(settings))
    assert "download_export" not in await names(create_server(settings, "http"))
    reading = settings.model_copy(update={"read_only": True})
    assert await names(create_server(reading)) == {"preview_export", "get_export", "list_exports"}


async def test_exports_of_the_web_app_are_listed_too(connect, project):
    old = export(export_mode="classification", output_format="image_folder")
    project.on("GET", "/projects/1/exports", {"exports": [old, export("pending")], "total": 5})
    async with connect() as client:
        result = await client.call_tool("list_exports", {"project_id": 1, "limit": 2})
    found = result.structured_content
    assert [row["format"] for row in found["exports"]] == [
        "classification as image_folder",
        "yolo_boxes",
    ]
    assert (found["total"], found["next_page"]) == (5, 2)
