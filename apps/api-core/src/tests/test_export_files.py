"""What ends up in the exported archive, from the rows in the database to the files in the ZIP."""

import csv
import io
import json
import re
import unicodedata
import zipfile
from collections import Counter

import pytest
from pydantic import ValidationError
from sqlalchemy import insert, select, text, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.helpers.errors import RefusalError
from app.models.activity import project_activity
from app.models.annotation import detections, image_tags, segmentations
from app.models.data_management import (
    shared_image_tags,
    shared_images,
    tag_categories,
    tags,
)
from app.models.export import exports
from app.models.image import images
from app.models.job import jobs
from app.models.project import labels
from app.models.task import tasks
from app.repositories.annotation_write import AnnotationWriteRepository
from app.repositories.project import LabelRepository
from app.schemas.export import ExportCreate
from app.services.export import ExportService, names_in_class_folders
from app.tasks.export import _generate_export_with_engine
from tests.api_support import add_pool_images, make_world

#: Two folders with the same file names, one name with two extensions, and one ordinary file
PATHS = {
    "cam1/0001.jpg": "train",
    "cam2/0001.jpg": "train",
    "cam3/0001.jpg": "val",
    "cam1/twin.jpg": "train",
    "cam1/twin.png": "train",
    "cam1/only.jpg": "test",
}


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


@pytest.fixture
async def world(engine, tmp_path, monkeypatch):
    """Each image has one box whose left edge says which image it is, and a file that holds its own path."""
    monkeypatch.setattr(settings, "SHARE_ROOT", tmp_path / "share")
    monkeypatch.setattr(settings, "EXPORT_ROOT", tmp_path / "exports")
    world = await make_world(engine)
    prefix = f"p{world.project_id}"
    paths = [f"{prefix}/{path}" for path in PATHS]
    ids = await add_pool_images(engine, world, paths)
    async with engine.begin() as conn:
        job_of = {}
        for split in ("train", "val", "test"):
            task = await conn.scalar(
                insert(tasks)
                .values(name=split, project_id=world.project_id, split=split)
                .returning(tasks.c.id)
            )
            job_of[split] = await conn.scalar(
                insert(jobs).values(task_id=task, sequence_number=1).returning(jobs.c.id)
            )
        for n, (path, shared_id, split) in enumerate(zip(paths, ids, PATHS.values())):
            file = settings.SHARE_ROOT / path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(path)
            image = await conn.scalar(
                insert(images)
                .values(
                    job_id=job_of[split],
                    shared_image_id=shared_id,
                    filename=file.name,
                    s3_key=path,
                    width=1000,
                    height=500,
                    sequence_number=n,
                )
                .returning(images.c.id)
            )
            left = (n + 1) / 100
            await conn.execute(
                insert(detections).values(
                    image_id=image,
                    label_id=world.label_id,
                    x_min=left,
                    y_min=0.0,
                    x_max=left + 0.02,
                    y_max=1.0,
                )
            )
    return world


async def _export(engine, world, output_format: str, **values) -> zipfile.ZipFile:
    async with engine.begin() as conn:
        export_id = await conn.scalar(
            insert(exports)
            .values(
                project_id=world.project_id,
                **{
                    "version_number": 1 + hash(output_format) % 1000,
                    "export_mode": "detection",
                    "output_format": output_format,
                    "include_images": True,
                    "filter_snapshot": {},
                    "status": "pending",
                    **values,
                },
            )
            .returning(exports.c.id)
        )
    done = await _generate_export_with_engine(engine, str(export_id))
    return zipfile.ZipFile(settings.EXPORT_ROOT / done["artifact_path"])


async def _written(engine, world) -> list[tuple]:
    of_project = project_activity.c.project_id == world.project_id
    stmt = select(project_activity).where(of_project).order_by(project_activity.c.created_at)
    async with engine.connect() as conn:
        rows = (await conn.execute(stmt)).mappings().all()
    return [(row["action"], row["actor_name"], row["new_data"]["status"]) for row in rows]


async def test_the_history_says_how_an_export_ended(engine, world, monkeypatch):
    await _export(engine, world, "yolo_detect", name="a")
    assert await _written(engine, world) == [("completed", "System", "completed")]

    # A statement that fails must not take the word that it failed with it
    async def broken(connection, *_, **__):
        await connection.execute(text("SELECT 1 / 0"))

    with monkeypatch.context() as patch:
        patch.setattr(LabelRepository, "list_for_project", broken)
        with pytest.raises(DBAPIError):
            await _export(engine, world, "coco_json")
    async with engine.connect() as conn:
        failed = (await conn.execute(select(exports).where(exports.c.status == "failed"))).one()
    assert failed.error_message
    assert (await _written(engine, world))[1:] == [("failed", "System", "failed")]

    # The worker tries again, and that is not told a second time
    with monkeypatch.context() as patch:
        patch.setattr(LabelRepository, "list_for_project", broken)
        with pytest.raises(DBAPIError):
            await _generate_export_with_engine(engine, str(failed.id))
    await _generate_export_with_engine(engine, str(failed.id))
    assert [action for action, *_ in await _written(engine, world)] == [
        "completed",
        "failed",
        "completed",
    ]


async def test_yolo_export_keeps_every_image_with_its_own_labels(engine, world):
    archive = await _export(engine, world, "yolo_detect")
    names = archive.namelist()
    assert len(names) == len(set(names))
    pictures = [name for name in names if name.startswith("images/")]
    found = {}
    for name in pictures:
        path = archive.read(name).decode().split("/", 1)[1]
        label_name = "labels/" + name.removeprefix("images/").rsplit(".", 1)[0] + ".txt"
        centre = float(archive.read(label_name).decode().split()[1])
        found[path] = (name.split("/")[1], round(centre * 100) - 1)
    assert found == {path: (split, n + 1) for n, (path, split) in enumerate(PATHS.items())}
    # A name that is not taken twice stays as it is
    assert "images/test/only.jpg" in names and "images/val/0001.jpg" in names
    assert "val: images/val" in archive.read("data.yaml").decode()


async def test_coco_export_stores_images_as_they_are(engine, world):
    archive = await _export(engine, world, "coco_json")
    coco = json.loads(archive.read("annotations.json"))
    assert len(coco["images"]) == len(coco["annotations"]) == len(PATHS)
    for image in coco["images"]:
        entry = archive.getinfo(f"images/{image['file_name']}")
        assert entry.compress_type == zipfile.ZIP_STORED
        assert archive.read(entry).decode() == image["file_name"]


@pytest.mark.parametrize(
    "mode, options",
    [("detection", {}), ("segmentation", {"convert_bbox_to_segmentation": True})],
)
async def test_coco_export_holds_the_attributes_people_filled_in(engine, world, mode, options):
    async with engine.begin() as conn:
        own = select(detections.c.id).where(detections.c.label_id == world.label_id)
        ids = list(await conn.scalars(own.order_by(detections.c.x_min)))
        kept = {"createKey": "k", "frontendId": "ann-1", "isAutoGenerated": False}
        for id_, values in zip(ids, [{"ripeness": "high", "count": 0} | kept, kept]):
            await conn.execute(
                update(detections).where(detections.c.id == id_).values(attributes=values)
            )
    archive = await _export(engine, world, "coco_json", export_mode=mode, mode_options=options)
    found = json.loads(archive.read("annotations.json"))["annotations"]
    assert len(found) == len(PATHS)
    assert [a["attributes"] for a in found if "attributes" in a] == [
        {"ripeness": "high", "count": 0}
    ]


@pytest.mark.parametrize(
    "mode, option",
    [
        ("detection", "include_bbox_from_segmentation"),
        ("segmentation", "convert_bbox_to_segmentation"),
    ],
)
@pytest.mark.parametrize("converted", [True, False])
async def test_the_preview_counts_what_the_file_holds(engine, world, mode, option, converted):
    """An outline saved through the API reaches a box export with its box, and what stays out is named."""
    async with engine.begin() as conn:
        image = await conn.scalar(
            select(images.c.id)
            .select_from(images.join(jobs).join(tasks))
            .where(tasks.c.project_id == world.project_id)
            .limit(1)
        )
        outlines = [
            {"label_id": world.label_id, "polygon": polygon}
            for polygon in (
                [[0.5, 0.2], [0.1, 0.9], [0.7, 0.4]],
                [[0.0, 0.0], [0.2, 0.0], [0.2, 0.2]],
            )
        ]
        saved = await AnnotationWriteRepository.create_many(conn, "segmentations", image, outlines)
        moved = {"polygon": [[0.5, 0.5], [0.6, 0.5], [0.6, 0.7]]}
        await AnnotationWriteRepository.update_many(
            conn, "segmentations", image, {saved[1]["id"]: moved}
        )

    config = {
        "export_mode": mode,
        "output_format": "coco_json",
        "mode_options": {option: converted},
    }
    archive = await _export(
        engine,
        world,
        "coco_json",
        version_number=2000 + 2 * (mode == "detection") + converted,
        **{k: v for k, v in config.items() if k != "output_format"},
    )
    written = json.loads(archive.read("annotations.json"))["annotations"]
    async with engine.connect() as conn:
        preview = await ExportService().preview_export(
            conn, world.project_id, ExportCreate(filter_snapshot={}, **config)
        )

    boxes = len(PATHS)
    expected = boxes + 2 if converted else boxes if mode == "detection" else 2
    assert len(written) == expected
    assert sum(preview.annotation_counts.values()) == sum(preview.class_counts.values()) == expected
    left_out = [warning for warning in preview.warnings if "left out" in warning]
    assert left_out == (
        []
        if converted
        else ["2 outlines left out" if mode == "detection" else f"{boxes} boxes left out"]
    )
    without = [warning for warning in preview.warnings if "without" in warning]
    assert without == (
        ["5 images without annotations"] if mode == "segmentation" and not converted else []
    )
    if mode == "detection" and converted:
        # In pixels of a 1000 by 500 image: x, y, width, height
        found = {tuple(round(value) for value in annotation["bbox"]) for annotation in written}
        assert {(100, 100, 600, 350), (500, 250, 100, 100)} <= found


@pytest.mark.parametrize("output_format", ["coco_json", "yolo_detect"])
async def test_classes_are_numbered_by_name(db_engine, engine, world, output_format):
    """As in exports from the annotation page, whatever the order of making or changing labels."""
    async with engine.begin() as conn:
        for name in ("zebra", "ant"):
            await conn.execute(
                insert(labels).values(project_id=world.project_id, name=name, color="#ffffff")
            )
        expected = list(
            await conn.scalars(
                select(labels.c.name)
                .where(labels.c.project_id == world.project_id)
                .order_by(labels.c.name)
            )
        )
    # Without indexes, as reading the labels through the one on their names would sort them by chance
    plain = create_async_engine(
        db_engine.url.set(drivername="postgresql+asyncpg"),
        connect_args={
            "server_settings": {"enable_indexscan": "off", "enable_bitmapscan": "off"},
        },
    )
    archive = await _export(plain, world, output_format)
    await plain.dispose()
    if output_format == "coco_json":
        [name] = [n for n in archive.namelist() if n.endswith("annotations.json")]
        classes = [c["name"] for c in json.loads(archive.read(name))["categories"]]
    else:
        [name] = [n for n in archive.namelist() if n.endswith("data.yaml")]
        classes = re.findall(r"^\s+\d+: (.*)$", archive.read(name).decode(), re.MULTILINE)
    assert expected[0] == "ant"
    assert classes == expected


async def _tag(engine, world, classes: dict[str, list[str]], category="kind") -> dict[str, str]:
    """Give the pool images with these paths a tag each. Returns the ids of the category, under "", and of the tags."""
    prefix = f"p{world.project_id}/"
    async with engine.begin() as conn:
        category_id = await conn.scalar(
            insert(tag_categories)
            .values(project_id=world.project_id, name=category)
            .returning(tag_categories.c.id)
        )
        ids = {"": str(category_id)}
        for name, paths in classes.items():
            tag_id = await conn.scalar(
                insert(tags)
                .values(project_id=world.project_id, category_id=category_id, name=name)
                .returning(tags.c.id)
            )
            ids[name] = str(tag_id)
            for path in paths:
                await conn.execute(
                    insert(shared_image_tags).values(
                        project_id=world.project_id,
                        shared_image_id=await _pool_id(conn, prefix + path),
                        tag_id=tag_id,
                        category_id=category_id,
                    )
                )
    return ids


async def _pool_id(conn, path: str):
    return await conn.scalar(select(shared_images.c.id).where(shared_images.c.file_path == path))


async def _job_image(conn, world, path: str):
    key = f"p{world.project_id}/{path}"
    return await conn.scalar(select(images.c.id).where(images.c.s3_key == key))


async def _preview(engine, world, **config):
    async with engine.connect() as conn:
        return await ExportService().preview_export(
            conn, world.project_id, ExportCreate(filter_snapshot={}, **config)
        )


def _pictures(archive) -> list[str]:
    return [n for n in archive.namelist() if n.startswith("images/") and not n.endswith("/")]


def _manifest(archive) -> dict[str, tuple[str, str]]:
    """Path without the project's folder -> class and split."""
    rows = csv.DictReader(io.StringIO(archive.read("manifest.csv").decode()))
    return {r["file_path"].split("/", 1)[1]: (r["class_name"], r["split"]) for r in rows}


async def test_an_image_folder_export_has_a_folder_for_every_class(engine, world):
    ids = await _tag(
        engine,
        world,
        {
            "cat": ["cam1/0001.jpg", "cam2/0001.jpg", "cam3/0001.jpg"],
            "../dog": ["cam1/twin.jpg"],
            "_dog": ["cam1/twin.png"],
        },
    )
    config = {
        "export_mode": "classification",
        "classification_config": {"mode": "categorized", "category_id": ids[""]},
    }
    archive = await _export(engine, world, "image_folder", **config)
    found = {archive.read(name).decode().split("/", 1)[1]: name for name in _pictures(archive)}
    prefix = f"p{world.project_id}"
    assert found == {
        "cam1/0001.jpg": f"images/train/cat/{prefix}_cam1_0001.jpg",
        "cam2/0001.jpg": f"images/train/cat/{prefix}_cam2_0001.jpg",
        "cam3/0001.jpg": "images/val/cat/0001.jpg",
        # Names that would lead out of the folder, or into each other's
        "cam1/twin.jpg": "images/train/_dog/twin.jpg",
        "cam1/twin.png": "images/train/_dog_2/twin.png",
    }
    # The splits agree on the classes, or a tool that numbers the folders mixes them up
    folders = {
        name for name in archive.namelist() if name.startswith("images/") and name[-1] == "/"
    }
    classes = ("_dog", "_dog_2", "cat")
    assert folders == {f"images/{split}/{name}/" for split in ("train", "val") for name in classes}
    # An image without a class is in no folder, and the list says so
    assert _manifest(archive)["cam1/only.jpg"] == ("", "test")
    assert _manifest(archive)["cam1/twin.jpg"] == ("../dog", "train")
    # The list leads to every file in the archive
    rows = csv.DictReader(io.StringIO(archive.read("manifest.csv").decode()))
    places = {row["file_path"].split("/", 1)[1]: row["archive_path"] for row in rows}
    assert places == dict.fromkeys(PATHS, "") | found


def test_images_and_classes_stay_apart_on_disks_that_ignore_case_and_accents_encoding():
    paths = {
        "cam1/IMG_1.jpg": "cat",
        "cam2/img_1.jpg": "cat",
        "cam1/2.jpg": "caf\u00e9",
        "cam2/2.jpg": "cafe\u0301",
    }
    names = names_in_class_folders(paths, {}).values()
    assert len({unicodedata.normalize("NFC", name).casefold() for name in names}) == len(paths)


def test_every_class_name_gives_a_folder_that_can_be_unpacked(tmp_path):
    classes = ["\u732b" * 100, "\u732b" * 99, "x" * 5000, "aux", "Con", "com1.v2", "auxiliary"]
    names = names_in_class_folders({f"{n}.jpg": name for n, name in enumerate(classes)}, {})
    folders = [names[f"{n}.jpg"].split("/")[1] for n in range(len(classes))]
    assert len(set(folders)) == len(classes)
    assert folders[3:] == ["_aux", "_Con", "_com1.v2", "auxiliary"]
    for folder in folders:
        (tmp_path / folder).mkdir()


@pytest.mark.parametrize(
    "config",
    [{"mode": "categorized"}, {"mode": "free_form"}, {"mode": "free_form", "class_mapping": {}}],
)
def test_an_export_of_tags_must_say_which_ones(config):
    with pytest.raises(ValidationError, match="needs"):
        ExportCreate(
            export_mode="classification",
            output_format="manifest_csv",
            filter_snapshot={},
            classification_config=config,
        )


async def test_boxes_cannot_be_exported_as_one_folder_per_class(engine, world):
    with pytest.raises(RefusalError, match="one folder per class"):
        await _export(engine, world, "image_folder")


def test_an_image_folder_export_always_holds_the_images():
    request = {"export_mode": "classification", "filter_snapshot": {}}
    assert ExportCreate(output_format="image_folder", **request).include_images
    assert not ExportCreate(output_format="manifest_csv", **request).include_images


@pytest.mark.parametrize("mode", ["categorized", "free_form"])
async def test_the_chosen_tags_are_the_classes_in_the_file_and_the_preview(engine, world, mode):
    ids = await _tag(
        engine,
        world,
        {
            "wolf": ["cam1/0001.jpg", "cam2/0001.jpg"],
            "dog": ["cam1/0001.jpg", "cam3/0001.jpg"],
            "unused": ["cam1/only.jpg"],
        },
    )
    other = await _tag(engine, world, {"night": ["cam1/twin.jpg"]}, category="time")
    # A label on an image is not one of the chosen tags
    async with engine.begin() as conn:
        image = await _job_image(conn, world, "cam1/twin.png")
        await conn.execute(insert(image_tags).values(image_id=image, label_id=world.label_id))

    if mode == "categorized":
        mapping = {"category_id": ids[""]}
        expected = {
            "cam1/0001.jpg": "dog",
            "cam2/0001.jpg": "wolf",
            "cam3/0001.jpg": "dog",
            "cam1/only.jpg": "unused",
        }
        several = ["1 image has several classes and gets the first by name"]
    else:
        canine = [ids["dog"], ids["wolf"]]
        mapping = {"class_mapping": {"canine": canine, "dark": [other["night"]]}}
        expected = {
            "cam1/0001.jpg": "canine",
            "cam2/0001.jpg": "canine",
            "cam3/0001.jpg": "canine",
            "cam1/twin.jpg": "dark",
        }
        several = []
    config = {
        "export_mode": "classification",
        "classification_config": {"mode": mode} | mapping,
    }
    archive = await _export(engine, world, "manifest_csv", **config)
    assert {path: name for path, (name, _) in _manifest(archive).items() if name} == expected

    preview = await _preview(engine, world, output_format="manifest_csv", **config)
    assert preview.class_counts == Counter(expected.values())
    assert preview.annotation_counts == {"classification": len(expected)}
    assert f"{len(PATHS) - len(expected)} images without annotations" in preview.warnings
    assert [warning for warning in preview.warnings if "several" in warning] == several


async def test_an_image_with_several_labels_always_gets_the_first_by_name(engine, world):
    async with engine.begin() as conn:
        image = await _job_image(conn, world, "cam1/only.jpg")
        for name in ("zebra", "ant", "mouse"):
            label = await conn.scalar(
                insert(labels).values(project_id=world.project_id, name=name).returning(labels.c.id)
            )
            await conn.execute(insert(image_tags).values(image_id=image, label_id=label))
    archive = await _export(engine, world, "manifest_csv", export_mode="classification")
    assert _manifest(archive)["cam1/only.jpg"][0] == "ant"
    config = {"export_mode": "classification", "output_format": "manifest_csv"}
    assert (await _preview(engine, world, **config)).class_counts == {"ant": 1}


async def test_an_image_in_several_splits_goes_to_one_of_them_by_a_fixed_rule(engine, world):
    """Test before val before train, so that no image a model is judged by is one it learned from."""
    also_in = {
        "cam1/0001.jpg": "val",  # train
        "cam3/0001.jpg": "test",  # val
        "cam1/twin.jpg": None,  # train
        "cam1/only.jpg": "train",  # test
    }
    async with engine.begin() as conn:
        for path, split in also_in.items():
            task = await conn.scalar(
                insert(tasks)
                .values(name=f"again {split}", project_id=world.project_id, split=split)
                .returning(tasks.c.id)
            )
            job = await conn.scalar(
                insert(jobs).values(task_id=task, sequence_number=1).returning(jobs.c.id)
            )
            key = f"p{world.project_id}/{path}"
            await conn.execute(
                insert(images).values(
                    job_id=job,
                    shared_image_id=await _pool_id(conn, key),
                    filename=key,
                    s3_key=key,
                    width=1000,
                    height=500,
                    sequence_number=0,
                )
            )
    expected = PATHS | {"cam1/0001.jpg": "val", "cam3/0001.jpg": "test"}
    archive = await _export(engine, world, "manifest_csv", export_mode="classification")
    assert {path: split for path, (_, split) in _manifest(archive).items()} == expected

    config = {"export_mode": "classification", "output_format": "manifest_csv"}
    preview = await _preview(engine, world, **config)
    assert preview.split_counts == {"none": 0} | Counter(expected.values())
    assert [warning for warning in preview.warnings if "split" in warning] == [
        "3 images are in tasks with different splits: test goes before val, and val before train"
    ]


async def test_outlines_exported_as_yolo_boxes_get_the_box_around_them(engine, world):
    async with engine.begin() as conn:
        image = await _job_image(conn, world, "cam1/only.jpg")
        polygon = [[0.5, 0.2], [0.1, 0.9], [0.7, 0.4]]
        await conn.execute(
            insert(segmentations).values(image_id=image, label_id=world.label_id, polygon=polygon)
        )
    archive = await _export(engine, world, "yolo_detect", export_mode="segmentation")
    line = archive.read("labels/test/only.txt").decode()
    assert line == "0 0.400000 0.550000 0.600000 0.700000"
