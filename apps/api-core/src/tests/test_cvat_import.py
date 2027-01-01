"""Import from a small copy of CVAT 1.7's tables, as they are in its database."""

import json
from uuid import uuid4

import pytest
import pytest_asyncio
from PIL import Image
from sqlalchemy import URL, create_engine, func, insert, make_url, select, text
from sqlalchemy.ext.asyncio import create_async_engine

from app.cli import import_cvat
from app.integrations.cvat import open_cvat
from app.models.annotation import detections, image_tags, segmentations
from app.models.data_management import project_images, shared_images
from app.models.image import images
from app.models.job import jobs
from app.models.project import labels, project_members, projects
from app.models.task import tasks
from app.models.user import users
from app.repositories.cvat_import import CvatImportRepository
from app.schemas.auth import UserBase
from app.services.cvat_import import CvatImport

SCHEMA = """
CREATE TABLE auth_user (id int PRIMARY KEY, username text, email text);
CREATE TABLE engine_project (id int PRIMARY KEY, name text, bug_tracker text, created_date timestamptz, updated_date timestamptz);
CREATE TABLE engine_data (id int PRIMARY KEY, storage text);
CREATE TABLE engine_task (id int PRIMARY KEY, name text, subset text, assignee_id int, created_date timestamptz, updated_date timestamptz, data_id int, project_id int);
CREATE TABLE engine_label (id int PRIMARY KEY, name text, color text, project_id int, task_id int);
CREATE TABLE engine_attributespec (id int PRIMARY KEY, label_id int, name text, input_type text, "values" text, default_value text);
CREATE TABLE engine_segment (id int PRIMARY KEY, start_frame int, stop_frame int, task_id int);
CREATE TABLE engine_job (id int PRIMARY KEY, segment_id int, assignee_id int, status text);
CREATE TABLE engine_image (id serial, path text, frame int, width int, height int, data_id int);
CREATE TABLE engine_labeledimage (id bigserial, frame int, "group" int, job_id int, label_id int, source text);
CREATE TABLE engine_labeledimageattributeval (id bigserial, value text, spec_id int, image_id bigint);
CREATE TABLE engine_labeledshape (id bigint PRIMARY KEY, frame int, "group" int DEFAULT 0, type text, occluded bool DEFAULT false, z_order int DEFAULT 0, points text, job_id int, label_id int, source text DEFAULT 'manual');
CREATE TABLE engine_labeledshapeattributeval (id bigserial, value text, spec_id int, shape_id bigint);
CREATE TABLE engine_labeledtrack (id bigserial, job_id int, frame int);

INSERT INTO auth_user VALUES (1, 'Annotator', 'OLD@example.com'), (2, 'gone', 'gone@example.com');
INSERT INTO engine_project VALUES (5, 'Palm fruit', 'https://bugs.example.com/5', '2024-01-02', '2024-03-04'), (6, 'Empty', '', '2024-01-02', '2024-01-02');
INSERT INTO engine_data VALUES (50, 'share'), (51, 'local'), (52, 'share');
INSERT INTO engine_task VALUES
    (500, 'Ripeness', 'Validation', 1, '2024-01-03', '2024-02-03', 50, 5),
    (501, 'Uploaded', '', 2, '2024-01-04', '2024-02-04', 51, 5),
    (502, 'On its own', '', NULL, '2024-01-05', '2024-02-05', 52, NULL);
INSERT INTO engine_label VALUES (10, 'fruit', '#fa32b7', 5, NULL), (11, 'leaf', '', 5, NULL), (12, 'thing', '#000000', NULL, 502);
INSERT INTO engine_attributespec VALUES (100, 10, 'ripeness', 'select', E'NA\\nRipe', 'NA'), (101, 10, 'cut', 'checkbox', 'false', 'false'), (102, 10, 'weight', 'number', E'0\\n90\\n1', '0');
INSERT INTO engine_segment VALUES (20, 0, 1, 500), (21, 2, 2, 500), (22, 0, 0, 501), (23, 0, 0, 502);
INSERT INTO engine_job VALUES (200, 20, NULL, 'completed'), (201, 21, 2, 'annotation'), (202, 22, NULL, 'validation'), (203, 23, NULL, 'annotation');
INSERT INTO engine_image (path, frame, width, height, data_id) VALUES
    ('a/one.jpg', 0, 100, 200, 50), ('a/two.jpg', 1, 100, 200, 50), ('a/three.tif', 2, 100, 200, 50),
    ('one.jpg', 0, 100, 200, 51), ('a/one.jpg', 0, 100, 200, 52);
INSERT INTO engine_labeledshape (id, frame, type, points, job_id, label_id, occluded, "group", source) VALUES
    (1, 0, 'rectangle', '10,20,50,100', 200, 10, true, 3, 'manual'),
    (2, 0, 'polygon', '0,0,50,0,50,100,0,100', 200, 11, false, 0, 'auto'),
    (3, 1, 'rectangle', '-10,0,120,200', 200, 10, false, 0, 'manual'),
    (4, 2, 'polyline', '1,1,2,2', 201, 10, false, 0, 'manual'),
    (5, 2, 'rectangle', '100,10,140,20', 201, 10, false, 0, 'manual'),
    (6, 0, 'rectangle', '1,2,3,4', 202, 11, false, 0, 'manual');
INSERT INTO engine_labeledshapeattributeval (value, spec_id, shape_id) VALUES ('Ripe', 100, 1), ('true', 101, 1), ('12', 102, 1), ('NA', 100, 3);
INSERT INTO engine_labeledimage (id, frame, job_id, label_id, source) VALUES (1, 1, 200, 11, 'manual'), (2, 1, 200, 11, 'manual');
INSERT INTO engine_labeledtrack (id, job_id, frame) VALUES (9, 202, 0);
INSERT INTO engine_labeledimageattributeval (value, spec_id, image_id) VALUES ('x', 100, 1);
"""

#: What project 5 holds, seen from here
COUNTS = {
    "tasks": 2,
    "jobs": 3,
    "labels": 2,
    "images": 4,
    "boxes": 3,
    "polygons": 1,
    "image_tags": 1,
    # Three of the first box and its two marks, one of the third shape and two defaults
    "attribute_values": 8,
}


@pytest.fixture(scope="module")
def cvat_url(empty_database_url: str) -> str:
    engine = create_engine(empty_database_url)
    with engine.begin() as connection:
        connection.connection.driver_connection.execute(SCHEMA)
    engine.dispose()
    return make_url(empty_database_url).set(drivername="postgresql").render_as_string(False)


@pytest.fixture(scope="module")
def target_url(db_engine) -> URL:
    return db_engine.url.set(drivername="postgresql+asyncpg")


@pytest_asyncio.fixture
async def engine(target_url: URL):
    """Every test starts without projects."""
    engine = create_async_engine(target_url)
    async with engine.begin() as connection:
        await connection.execute(text("TRUNCATE projects, shared_images, users CASCADE"))
    yield engine
    await engine.dispose()


async def add_user(engine, name: str, role: str = "member", **more) -> UserBase:
    async with engine.begin() as connection:
        row = await connection.execute(
            insert(users)
            .values(
                {
                    "email": f"{name}@example.com",
                    "username": name,
                    "full_name": name,
                    "hashed_password": "x",
                    "role": role,
                    "is_active": True,
                }
                | more
            )
            .returning(users)
        )
        return UserBase(**row.mappings().one())


@pytest.fixture
def share(tmp_path):
    for name in ("cvat-share/a/one.jpg", "cvat-share/a/two.jpg", "cvat-data/51/raw/one.jpg"):
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (100, 200)).save(path)
    Image.new("I;16", (100, 200)).save(tmp_path / "cvat-share/a/three.tif")
    return tmp_path


async def run(engine, cvat_url, share, *numbers: int, **options):
    async with open_cvat(cvat_url) as source:
        there = {project["id"]: project for project in await source.projects()}
        run = CvatImport(engine, source, share, **options)
        return [await run.run(there[number]) for number in numbers]


async def rows(engine, statement) -> list[dict]:
    async with engine.connect() as connection:
        return [dict(row) for row in (await connection.execute(statement)).mappings()]


async def test_everything_of_a_project_comes_over(engine, cvat_url, share):
    owner = await add_user(engine, "owner")
    annotator = await add_user(engine, "annotator")
    (report,) = await run(engine, cvat_url, share, 5, owner=owner, write=True)

    assert (report.state, report.message) == ("imported", "")
    assert {name: report.counts[name] for name in COUNTS} == COUNTS
    assert report.counts["moved_to_the_edge"] == 1
    assert report.counts["default_values"] == 2

    (project,) = await rows(engine, select(projects))
    assert (project["name"], project["slug"]) == ("Palm fruit", "cvat-5-palm-fruit")
    assert project["owner_id"] == owner.id
    assert "https://bugs.example.com/5" in project["description"]
    assert project["created_at"].year == 2024

    first, second = await rows(engine, select(tasks).order_by(tasks.c.id))
    assert (first["name"], first["split"], first["assignee_id"]) == (
        "Ripeness",
        "val",
        annotator.id,
    )
    assert (first["total_images"], first["annotated_images"]) == (3, 2)
    assert (second["name"], second["split"], second["assignee_id"]) == ("Uploaded", None, None)

    states = await rows(engine, select(jobs).order_by(jobs.c.id))
    # The second one belongs to somebody without an account here, and nothing in it could be imported
    assert [(job["status"], job["assignee_id"]) for job in states] == [
        ("completed", annotator.id),
        ("in_progress", None),
        ("review", None),
    ]
    assert [(job["total_images"], job["annotated_images"]) for job in states] == [
        (2, 2),
        (1, 0),
        (1, 1),
    ]
    assert not any(job["is_approved"] for job in states)
    assert report.unknown_people == {"gone"}

    members = await rows(engine, select(project_members))
    assert {member["user_id"]: member["role"] for member in members} == {
        owner.id: "maintainer",
        annotator.id: "annotator",
    }


async def test_shapes_keep_place_label_and_attributes(engine, cvat_url, share):
    owner = await add_user(engine, "owner")
    await run(engine, cvat_url, share, 5, owner=owner, write=True)

    boxes = await rows(
        engine,
        select(detections, images.c.s3_key, labels.c.name.label("label"), labels.c.color)
        .join(images, images.c.id == detections.c.image_id)
        .join(labels, labels.c.id == detections.c.label_id)
        .order_by(detections.c.x_max, images.c.s3_key),
    )
    uploaded, box, clipped = boxes
    assert uploaded["s3_key"] == "cvat-data/51/raw/one.jpg"
    assert [box[name] for name in ("x_min", "y_min", "x_max", "y_max")] == [0.1, 0.1, 0.5, 0.5]
    assert (box["label"], box["color"], box["source"]) == ("fruit", "#FA32B7", "manual")
    assert box["s3_key"] == "cvat-share/a/one.jpg"
    assert box["attributes"] == {
        "ripeness": "Ripe",
        "cut": True,
        "weight": 12,
        "occluded": True,
        "cvat_group": 3,
    }
    assert [clipped[name] for name in ("x_min", "y_min", "x_max", "y_max")] == [0, 0, 1, 1]

    (outline,) = await rows(engine, select(segmentations))
    assert outline["polygon"] == [[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]]
    assert (outline["bbox_x_max"], outline["area"], outline["source"]) == (0.5, 0.25, "import")

    (fruit,) = await rows(engine, select(labels).where(labels.c.name == "fruit"))
    assert [attribute["type"] for attribute in fruit["attributes_schema"]] == [
        "select",
        "boolean",
        "number",
    ]


async def test_annotations_are_as_old_as_their_image(engine, cvat_url, share):
    """By this the count of annotations per day tells them from what people made here."""
    await run(engine, cvat_url, share, 5, owner=await add_user(engine, "owner"), write=True)
    for table in (detections, segmentations, image_tags):
        made = select(table.c.created_at, images.c.created_at.label("image_created_at")).join(
            images, images.c.id == table.c.image_id
        )
        found = await rows(engine, made)
        assert found and all(row["created_at"] == row["image_created_at"] for row in found)


async def test_what_has_no_place_is_listed_one_by_one(engine, cvat_url, share):
    (report,) = await run(engine, cvat_url, share, 5)
    assert [(item["kind"], item["cvat_id"], item["reason"]) for item in report.not_imported] == [
        ("polyline", 4, "no place for a polyline"),
        ("rectangle", 5, "no area inside the image"),
        ("tag attributes", 1, "image tags have no attributes here"),
        ("tag", 2, "the image has this tag already"),
        ("track", 9, "no place for tracks through a video"),
    ]
    assert json.dumps(report.as_dict())


async def test_a_check_finds_the_same_and_writes_nothing(engine, cvat_url, share):
    before = sorted(path for path in share.rglob("*"))
    (report,) = await run(engine, cvat_url, share, 5)
    assert report.state == "checked"
    assert {name: report.counts[name] for name in COUNTS} == COUNTS
    assert report.counts["files_to_convert"] == 1
    for table in (projects, shared_images, detections, images):
        assert await rows(engine, select(table)) == []
    assert sorted(path for path in share.rglob("*")) == before


async def test_a_second_run_skips_what_is_here(engine, cvat_url, share):
    owner = await add_user(engine, "owner")
    await run(engine, cvat_url, share, 5, owner=owner, write=True)
    reports = await run(engine, cvat_url, share, 5, 6, 0, owner=owner, write=True)
    assert [report.state for report in reports] == ["already imported", "imported", "imported"]
    assert len(await rows(engine, select(detections))) == COUNTS["boxes"]
    # One file, in one task of project 5 and in the task without a project
    keys = [image["file_path"] for image in await rows(engine, select(shared_images))]
    assert keys.count("cvat-share/a/one.jpg") == 1
    assert len(await rows(engine, select(project_images))) == 5


async def test_tiffs_are_shown_through_a_png_copy(engine, cvat_url, share):
    owner = await add_user(engine, "owner")
    await run(engine, cvat_url, share, 5, owner=owner, write=True)
    copy = "cvat-converted/cvat-share/a/three.tif.png"
    (image,) = await rows(engine, select(images).where(images.c.s3_key == copy))
    assert (image["filename"], image["mime_type"]) == ("three.tif.png", "image/png")
    with Image.open(share / copy) as shown:
        assert shown.size == (100, 200)
    (stored,) = await rows(engine, select(shared_images).where(shared_images.c.file_path == copy))
    assert stored["metadata"] == {"channels": 1}


async def test_a_photo_on_its_side_is_stored_upright(engine, cvat_url, share):
    owner = await add_user(engine, "owner")
    exif = Image.Exif()
    exif[0x0112] = 6
    Image.new("RGB", (100, 200)).save(share / "cvat-share/a/one.jpg", exif=exif)
    (report,) = await run(engine, cvat_url, share, 5, owner=owner, write=True)
    assert (report.counts["turned_images"], report.other_sizes) == (1, [])
    (image,) = await rows(engine, select(images).where(images.c.s3_key == "cvat-share/a/one.jpg"))
    assert (image["width"], image["height"]) == (200, 100)
    (box,) = await rows(engine, select(detections).where(detections.c.image_id == image["id"]))
    assert [box[name] for name in ("x_min", "y_min", "x_max", "y_max")] == [0.5, 0.1, 0.9, 0.5]


async def test_a_missing_file_stops_its_project_unless_allowed(engine, cvat_url, share):
    owner = await add_user(engine, "owner")
    (share / "cvat-share/a/two.jpg").unlink()
    (report,) = await run(engine, cvat_url, share, 5, owner=owner, write=True)
    assert report.state == "failed"
    assert "1 of 4 pictures" in report.message
    assert report.missing_files == ["cvat-share/a/two.jpg"]
    assert await rows(engine, select(projects)) == []
    assert not (share / "cvat-converted").exists()

    (report,) = await run(
        engine, cvat_url, share, 5, owner=owner, write=True, allow_missing_files=True
    )
    assert report.state == "imported"


async def test_files_of_another_size_than_in_cvat_are_reported(engine, cvat_url, share):
    Image.new("RGB", (300, 100)).save(share / "cvat-share/a/two.jpg")
    (report,) = await run(engine, cvat_url, share, 5)
    assert report.other_sizes == [
        {"file": "cvat-share/a/two.jpg", "cvat": (100, 200), "file_is": (300, 100)}
    ]


async def test_a_difference_undoes_the_project_and_the_next_goes_on(
    engine, cvat_url, share, monkeypatch
):
    owner = await add_user(engine, "owner")
    copy = CvatImportRepository.copy

    async def loses_one(connection, table, columns, values):
        await copy(connection, table, columns, values[1:] if table == "detections" else values)

    monkeypatch.setattr(CvatImportRepository, "copy", staticmethod(loses_one))
    lost, empty = await run(engine, cvat_url, share, 5, 6, owner=owner, write=True)
    assert lost.state == "failed"
    assert "'boxes': (2, 3)" in lost.message
    assert empty.state == "imported"
    assert [project["name"] for project in await rows(engine, select(projects))] == ["Empty"]
    assert await rows(engine, select(func.count().label("count")).select_from(image_tags)) == [
        {"count": 0}
    ]


async def test_cvat_is_only_read(cvat_url):
    async with open_cvat(cvat_url) as source:
        with pytest.raises(Exception, match="read-only transaction"):
            await source._connection.execute("DELETE FROM engine_task")


async def test_the_command(engine, target_url, cvat_url, share, monkeypatch, capsys, tmp_path):
    monkeypatch.setenv("CVAT_DATABASE_URL", cvat_url)
    monkeypatch.setattr(import_cvat.settings, "SHARE_ROOT", share)
    monkeypatch.setattr(import_cvat, "get_async_engine", lambda: create_async_engine(target_url))
    found = tmp_path / "report.json"

    assert await import_cvat.main(import_cvat.arguments(["--report", str(found)])) == 0
    assert "Nothing was written" in capsys.readouterr().out
    assert [project["cvat_id"] for project in json.loads(found.read_text())] == [5, 6, 0]

    write = ["--write", "--project", "5", "--owner"]
    assert await import_cvat.main(import_cvat.arguments([*write, "nobody@example.com"])) == 2
    await add_user(engine, "viewer", role=f"other-{uuid4().hex[:4]}")
    assert await import_cvat.main(import_cvat.arguments([*write, "viewer@example.com"])) == 2
    assert await rows(engine, select(projects)) == []

    await add_user(engine, "owner")
    assert await import_cvat.main(import_cvat.arguments([*write, "owner@example.com"])) == 0
    assert "[imported] 5 Palm fruit: 2 tasks, 3 jobs, 4 images" in capsys.readouterr().out
    unknown = import_cvat.arguments(["--project", "99"])
    assert await import_cvat.main(unknown) == 2


def test_writing_needs_an_owner():
    with pytest.raises(SystemExit):
        import_cvat.arguments(["--write"])
