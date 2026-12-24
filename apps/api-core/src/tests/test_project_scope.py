"""Two projects with the same pictures in their pools: each one sees its own work and nothing of the other's.

An annotation belongs to a job image, and several projects can have a job image of one shared picture. Every test here asks both projects the same question, so a query that finds annotations by picture alone answers at least one of them wrongly.
"""

import csv
import io
import json
import uuid
import zipfile
from types import SimpleNamespace

import pytest
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.models.annotation import image_tags
from app.models.data_management import (
    project_images,
    shared_image_tags,
    shared_images,
    tag_categories,
    tags,
)
from app.models.export import exports
from app.services.export import resolve_export_metadata
from app.tasks.export import _generate_export_with_engine
from tests.router_support import World, http_client

PICTURES = ("both", "only_a", "only_b", "untouched")

#: What each project did: the split of its task, where its shapes are, and per picture how many boxes, outlines and classifications it has. A picture that is not listed is in the pool and in no job.
WORK = {
    "a": {"split": "train", "at": 0.05, "pictures": {"both": (2, 1, 1), "only_a": (1, 0, 0)}},
    "b": {"split": "test", "at": 0.85, "pictures": {"both": (3, 2, 1), "only_b": (2, 1, 1)}},
}
SIDES = tuple(WORK)
BOXES, OUTLINES, CLASSES = range(3)


def total(side: str, *kinds: int) -> int:
    return sum(counts[kind] for counts in WORK[side]["pictures"].values() for kind in kinds)


def pictures_with(side: str, *kinds: int) -> set[str]:
    return {
        name for name, counts in WORK[side]["pictures"].items() if any(counts[k] for k in kinds)
    }


@pytest.fixture
def world(db_engine):
    return World(db_engine)


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture
def pair(world):
    """Both projects by side, each knowing the other as `other`."""
    pictures = {}
    for name in PICTURES:
        path = f"{uuid.uuid4().hex}/{name}.jpg"
        pictures[name] = world.insert(
            shared_images, file_path=path, filename=f"{name}.jpg", width=1000, height=500
        )
    sides = {side: _project(world, side, pictures) for side in SIDES}
    sides["a"].other, sides["b"].other = sides["b"], sides["a"]
    return sides


def _project(world, side, pictures) -> SimpleNamespace:
    work = WORK[side]
    owner = world.user("member")
    project = world.project(owner)
    for picture in pictures.values():
        world.insert(project_images, project_id=project["id"], shared_image_id=picture["id"])
    label = world.label(project, f"label {side}")
    task = world.task(project, split=work["split"])
    job = world.job(task)
    category = world.insert(tag_categories, project_id=project["id"], name="category")
    tag = world.insert(
        tags, project_id=project["id"], category_id=category["id"], name=f"tag {side}"
    )
    low, high = work["at"], work["at"] + 0.1
    corners = {"x_min": low, "y_min": low, "x_max": high, "y_max": high}
    for sequence, (name, (boxes, outlines, classes)) in enumerate(work["pictures"].items()):
        picture = pictures[name]
        frame = world.image(
            job,
            sequence_number=sequence,
            shared_image_id=picture["id"],
            s3_key=picture["file_path"],
        )
        for _ in range(boxes):
            world.box(frame, label, **corners)
        for _ in range(outlines):
            world.polygon(
                frame,
                label,
                polygon=[[low, low], [high, low], [high, high]],
                **{f"bbox_{key}": value for key, value in corners.items()},
            )
        for _ in range(classes):
            world.insert(image_tags, image_id=frame["id"], label_id=label["id"])
        world.insert(
            shared_image_tags,
            project_id=project["id"],
            shared_image_id=picture["id"],
            tag_id=tag["id"],
            category_id=category["id"],
        )
    return SimpleNamespace(
        side=side,
        id=project["id"],
        url=f"/api/v1/projects/{project['id']}",
        headers=owner["headers"],
        label=label,
        task=task,
        job=job,
        tag=tag,
    )


async def get(client, project, path, **params):
    response = await client.get(project.url + path, headers=project.headers, params=params)
    assert response.status_code == 200, response.text
    return response.json()["data"]


async def explored(client, project, **params) -> set[str]:
    data = await get(client, project, "/explore", **params)
    names = [image["filename"].removesuffix(".jpg") for image in data["images"]]
    assert len(names) == len(set(names)) == data["total"]
    return set(names)


# ============================================================================
# Explore
# ============================================================================
@pytest.mark.parametrize("side", SIDES)
async def test_gallery_shows_only_its_own_shapes(client, pair, side):
    data = await get(client, pair[side], "/explore")
    assert len(data["images"]) == len(PICTURES)
    for image in data["images"]:
        name = image["filename"].removesuffix(".jpg")
        boxes, outlines, _ = WORK[side]["pictures"].get(name, (0, 0, 0))
        summary = image["annotation_summary"]
        assert (summary["detection_count"], summary["segmentation_count"]) == (boxes, outlines)
        # The outline of a polygon is previewed as a box as well
        assert len(summary["bboxes"] or []) == boxes + outlines
        assert len(summary["polygons"] or []) == outlines
        drawn = (summary["bboxes"] or []) + (summary["polygons"] or [])
        assert {shape["label_name"] for shape in drawn} <= {f"label {side}"}


@pytest.mark.parametrize("side", SIDES)
@pytest.mark.parametrize("annotated", [True, False])
async def test_annotated_means_annotated_here(client, pair, side, annotated):
    mine = set(WORK[side]["pictures"])
    expected = mine if annotated else set(PICTURES) - mine
    assert await explored(client, pair[side], is_annotated=annotated) == expected


@pytest.mark.parametrize("side", SIDES)
@pytest.mark.parametrize(
    "name,kinds",
    [
        ("object_count", (BOXES, OUTLINES)),
        ("bbox_count", (BOXES,)),
        ("polygon_count", (OUTLINES,)),
    ],
)
async def test_count_filters_count_shapes_made_here(client, pair, side, name, kinds):
    count = sum(WORK[side]["pictures"]["both"][kind] for kind in kinds)
    exactly = {f"{name}_min": count, f"{name}_max": count}
    assert await explored(client, pair[side], **exactly) == {"both"}
    # The other project has shapes on some of these; for this one they are empty
    empty = set(PICTURES) - pictures_with(side, *kinds)
    assert await explored(client, pair[side], **{f"{name}_max": 0}) == empty


@pytest.mark.parametrize("side", SIDES)
@pytest.mark.parametrize(
    "field,kind,more",
    [
        ("labels", "label", {}),
        ("job_id", "job", {}),
        ("job_id", "job", {"is_annotated": True}),
        ("task_ids", "task", {}),
        ("task_ids", "task", {"is_annotated": True}),
        ("tag_ids", "tag", {}),
        ("tag_ids", "tag", {"include_match_mode": "AND"}),
    ],
)
@pytest.mark.parametrize(
    "path,count", [("/explore", "total"), ("/explore/sidebar", "filtered_images")]
)
async def test_filters_naming_something_of_the_other_project_match_nothing(
    client, pair, side, field, kind, more, path, count
):
    foreign = {field: str(getattr(pair[side].other, kind)["id"])} | more
    assert (await get(client, pair[side], path, **foreign))[count] == 0


@pytest.mark.parametrize("side", SIDES)
@pytest.mark.parametrize("mode", ["AND", "OR"])
async def test_excluding_a_tag_of_the_other_project_hides_nothing(client, pair, side, mode):
    project = pair[side]
    foreign = {"excluded_tag_ids": str(project.other.tag["id"]), "exclude_match_mode": mode}
    assert await explored(client, project, **foreign) == set(PICTURES)


@pytest.mark.parametrize("side", SIDES)
async def test_filters_naming_something_of_the_project_still_work(client, pair, side):
    project = pair[side]
    mine = set(WORK[side]["pictures"])
    for own in (
        {"labels": str(project.label["id"])},
        {"job_id": project.job["id"]},
        {"task_ids": project.task["id"], "is_annotated": True},
        {"tag_ids": str(project.tag["id"])},
    ):
        assert await explored(client, project, **own) == mine, own


@pytest.mark.parametrize("side", SIDES)
async def test_label_counts_leave_out_shapes_of_other_projects(client, world, pair, side):
    """Even a shape that another project drew with this project's own label."""
    project = pair[side]
    frame = world.image(
        project.other.job, sequence_number=9, shared_image_id=await _untouched(client, project)
    )
    world.box(frame, project.label)
    counts = {
        label["name"]: label["count"]
        for label in (await get(client, project, "/explore/sidebar"))["labels"]
    }
    assert counts == {f"label {side}": len(pictures_with(side, BOXES, OUTLINES))}


async def _untouched(client, project) -> str:
    data = await get(client, project, "/explore", search="untouched")
    return data["images"][0]["id"]


# ============================================================================
# The pool
# ============================================================================
@pytest.mark.parametrize("side", SIDES)
async def test_a_task_of_the_other_project_uses_up_no_picture(client, pair, side):
    project = pair[side]

    async def available(task) -> set[str]:
        found = await get(client, project, "/images/available", exclude_task_ids=task["id"])
        return {image["filename"].removesuffix(".jpg") for image in found}

    assert await available(project.task) == set(PICTURES) - set(WORK[side]["pictures"])
    assert await available(project.other.task) == set(PICTURES)


@pytest.mark.parametrize("side", SIDES)
async def test_pool_list_does_not_answer_for_tags_of_the_other_project(client, pair, side):
    tag = pair[side].other.tag["id"]
    assert (await get(client, pair[side], "/images", tag_ids=str(tag)))["total"] == 0


# ============================================================================
# Analytics
# ============================================================================
@pytest.mark.parametrize("side", SIDES)
@pytest.mark.parametrize("panel", ["annotation-coverage", "annotation-analysis"])
async def test_annotation_panels_count_the_projects_own_shapes(client, pair, side, panel):
    data = await get(client, pair[side], f"/analytics/{panel}")
    assert data["total_images"] == len(PICTURES)
    assert data["annotated_images"] == len(pictures_with(side, BOXES, OUTLINES))
    assert data["total_objects"] == total(side, BOXES, OUTLINES)


@pytest.mark.parametrize("side", SIDES)
@pytest.mark.parametrize("panel", ["spatial-heatmap", "annotation-analysis"])
async def test_heatmap_holds_the_projects_own_shapes(client, pair, side, panel):
    data = await get(client, pair[side], f"/analytics/{panel}")
    centre = WORK[side]["at"] + 0.05
    shapes = total(side, BOXES, OUTLINES)
    assert data["center_of_mass"]["x"] == pytest.approx(centre)
    assert sum(map(sum, data["grid_density"])) == shapes
    assert len(data["annotation_points"]) == shapes
    assert {round(point["x"], 2) for point in data["annotation_points"]} == {round(centre, 2)}


@pytest.mark.parametrize("side", SIDES)
@pytest.mark.parametrize("panel", ["dataset-stats", "enhanced-dataset-stats"])
async def test_dataset_panels_judge_annotated_by_the_project(client, pair, side, panel):
    data = await get(client, pair[side], f"/analytics/{panel}", is_annotated=True)
    measured = sum(bucket["count"] for bucket in data["aspect_ratio_histogram"])
    assert measured == len(WORK[side]["pictures"])


# ============================================================================
# Export
# ============================================================================
#: Mode, file format, options, and the kinds of annotation the export writes
EXPORTS = [
    ("classification", "manifest_csv", None, (CLASSES,)),
    ("detection", "coco_json", None, (BOXES,)),
    ("detection", "yolo_detect", {"include_bbox_from_segmentation": True}, (BOXES, OUTLINES)),
    ("segmentation", "coco_json", None, (OUTLINES,)),
    ("segmentation", "yolo_seg", {"convert_bbox_to_segmentation": True}, (BOXES, OUTLINES)),
]


@pytest.mark.parametrize("side", SIDES)
@pytest.mark.parametrize("mode,output_format,options,kinds", EXPORTS)
async def test_export_preview(client, pair, side, mode, output_format, options, kinds):
    project = pair[side]
    response = await client.post(
        f"{project.url}/exports/preview",
        headers=project.headers,
        json={
            "export_mode": mode,
            "output_format": output_format,
            "mode_options": options,
            "filter_snapshot": {},
        },
    )
    assert response.status_code == 200, response.text
    preview = response.json()["data"]
    assert preview["image_count"] == len(PICTURES)
    assert sum(preview["annotation_counts"].values()) == total(side, *kinds)
    assert preview["class_counts"] == {f"label {side}": total(side, *kinds)}
    splits = {name: count for name, count in preview["split_counts"].items() if count}
    assert splits == {WORK[side]["split"]: len(WORK[side]["pictures"])}
    bare = len(PICTURES) - len(pictures_with(side, *kinds))
    assert f"{bare} images without annotations" in preview["warnings"]


@pytest.mark.parametrize("side", SIDES)
@pytest.mark.parametrize("mode,output_format,options,kinds", EXPORTS)
async def test_export_file(
    db_engine, world, pair, tmp_path, monkeypatch, side, mode, output_format, options, kinds
):
    monkeypatch.setattr(settings, "EXPORT_ROOT", tmp_path)
    export = world.insert(
        exports,
        project_id=pair[side].id,
        export_mode=mode,
        output_format=output_format,
        mode_options=options,
        include_images=False,
        filter_snapshot={},
        version_number=1,
        status="pending",
    )
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    try:
        done = await _generate_export_with_engine(engine, str(export["id"]))
    finally:
        await engine.dispose()

    summary = world.row(exports, export["id"])["summary"]
    assert summary["class_counts"] == {f"label {side}": total(side, *kinds)}
    assert summary["annotation_count"] == total(side, *kinds)
    split = WORK[side]["split"]
    mine = set(WORK[side]["pictures"])
    assert {k: n for k, n in summary["split_counts"].items() if n} == {split: len(mine)}

    archive = zipfile.ZipFile(tmp_path / done["artifact_path"])
    if output_format == "manifest_csv":
        rows = {
            row["file_path"].split("/")[1].removesuffix(".jpg"): (row["class_name"], row["split"])
            for row in csv.DictReader(io.StringIO(archive.read("manifest.csv").decode()))
        }
        classified = pictures_with(side, CLASSES)
        assert rows == {
            name: (
                f"label {side}" if name in classified else "",
                split if name in mine else "none",
            )
            for name in PICTURES
        }
    elif output_format == "coco_json":
        coco = json.loads(archive.read("annotations.json"))
        assert [category["name"] for category in coco["categories"]] == [f"label {side}"]
        assert len(coco["annotations"]) == total(side, *kinds)
    else:
        lines = {}
        for name in archive.namelist():
            if name.startswith("labels/"):
                _, folder, file = name.split("/")
                lines[folder, file.removesuffix(".txt")] = len(archive.read(name).splitlines())
        # A picture in no task of the project goes to train
        assert lines == {
            (split if name in mine else "train", name): sum(
                WORK[side]["pictures"].get(name, (0, 0, 0))[kind] for kind in kinds
            )
            for name in PICTURES
        }


@pytest.mark.parametrize("side", SIDES)
async def test_an_export_names_only_the_projects_own_tags_and_labels(db_engine, pair, side):
    own, other = pair[side], pair[side].other
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    try:
        async with engine.connect() as connection:
            ids = [own.tag["id"], other.tag["id"]]
            metadata = await resolve_export_metadata(
                connection,
                own.id,
                {"tag_ids": ids, "excluded_tag_ids": ids},
                {"label_filter": [own.label["id"], other.label["id"]]},
                None,
            )
    finally:
        await engine.dispose()
    assert [tag["name"] for tag in metadata["tags"]] == [f"tag {side}"]
    assert [tag["category_name"] for tag in metadata["excluded_tags"]] == ["category"]
    assert [label["name"] for label in metadata["labels"]] == [f"label {side}"]
