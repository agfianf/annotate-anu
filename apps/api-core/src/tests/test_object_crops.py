"""Single objects in Explore: which ones are listed, what their pictures show, who gets them, and when they are made."""

import asyncio
import os
import struct
import time
from contextlib import asynccontextmanager
from io import BytesIO
from uuid import uuid4

import pytest
from PIL import Image
from sqlalchemy import insert, select, update
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.models.annotation import detections, segmentations
from app.models.data_management import project_images, shared_images
from app.models.image import images
from app.models.job import jobs
from app.models.project import project_members
from app.models.task import tasks
from app.models.user import users
from app.services import object_crop
from app.services.object_crop import EDGE, BusyError, cut, cutout_of, prepare_job
from app.tasks.object_crop import prepare_job_crops
from tests.api_support import World, asgi_client, make_world
from tests.test_explore_boards import make_images


def row(box=None, polygon=None, size=(1000, 500), rotation=0, path="a.jpg"):
    corners = box or (None,) * 4
    return {
        **dict(zip(("x_min", "y_min", "x_max", "y_max"), corners)),
        "polygon": polygon,
        "rotation": rotation,
        "file_path": path,
        "image_width": size[0],
        "image_height": size[1],
    }


@pytest.fixture
def share(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "SHARE_ROOT", tmp_path / "share")
    monkeypatch.setattr(settings, "SHARE_THUMBNAIL_CACHE_DIR", tmp_path / "cache")
    (tmp_path / "share").mkdir()
    return tmp_path / "share"


def kept(share):
    return sorted((share.parent / "cache" / "objects").glob("*.jpg"))


def paint(path, size=(1000, 500), spot=(600, 100, 700, 300), **options):
    img = Image.new("RGB", size, "blue")
    img.paste("red", spot)
    img.save(path, quality=95, **options)


# ------------------------------------------------------------------ the frame


@pytest.mark.parametrize(
    "box",
    [
        (0.1, 0.1, 0.1, 0.1),
        (0, 0, 0, 0),
        (1, 1, 1, 1),
        (0, 0, 1, 1),
        (0.5, 0.2, 0.5, 0.9),
        (-1, 0.5, 2, 0.6),
    ],
)
@pytest.mark.parametrize("size", [(1000, 500), (1, 1), (None, None), (None, 100)])
def test_every_box_has_a_picture_inside_its_photo(box, size):
    left, top, right, bottom = cutout_of(row(box, size=size)).crop.frame
    assert 0 <= left < right <= 1 and 0 <= top < bottom <= 1


def test_a_turned_box_keeps_its_size_in_pixels():
    corners = cutout_of(row((0.4, 0.4, 0.6, 0.6), rotation=90)).corners
    # 200 × 100 px lie on their side: 100 × 200 px
    assert min(x for x, _ in corners) == pytest.approx(0.45)
    assert max(y for _, y in corners) == pytest.approx(0.7)


def test_an_outline_that_changes_inside_its_box_keeps_its_picture():
    before = [[0.2, 0.2], [0.4, 0.2], [0.4, 0.4], [0.2, 0.4]]
    inside = [*before[:3], [0.3, 0.3], before[3]]
    moved = [[x + 0.01, y] for x, y in before]
    names = [cutout_of(row(polygon=points)).crop.name for points in (before, inside, moved)]
    assert names[0] == names[1] != names[2]


@pytest.mark.parametrize(
    "polygon", [[[]], [[0.5]], [0.5, 0.5], [[None, 0.1]], [["a", "b"]], {}, [[[]]]]
)
def test_an_outline_without_points_falls_back_to_its_box(polygon):
    assert cutout_of(row((0.2, 0.2, 0.4, 0.4), polygon)).bounds == (0.2, 0.2, 0.4, 0.4)


def test_what_is_no_point_of_an_outline_is_passed_over():
    points = [[0.1, 0.1], [0.3], [0.2, 0.1, 9], None, [0.2, 0.3]]
    wanted = [(0.1, 0.1), (0.2, 0.1), (0.2, 0.3)]
    assert cutout_of(row(polygon=points)).corners == wanted
    assert cutout_of(row(polygon=[points])).corners == wanted


# --------------------------------------------------------------- the pictures


def dominant(picture: bytes):
    with Image.open(BytesIO(picture)) as img:
        pixel = img.convert("RGB").getpixel((img.width // 2, img.height // 2))
        return "red" if pixel[0] > 200 and pixel[2] < 60 else "blue" if pixel[2] > 200 else pixel


def test_a_picture_shows_its_object_in_the_original_size(share):
    paint(share / "a.jpg")
    spot, sky = (cutout_of(row(box)).crop for box in ((0.6, 0.2, 0.7, 0.6), (0.1, 0.1, 0.2, 0.2)))
    first, second = cut("a.jpg", [spot, sky])
    assert (dominant(first), dominant(second)) == ("red", "blue")
    with Image.open(BytesIO(first)) as img:
        assert img.size == (132, 232)  # 100 × 200 px and 16 px on each side
        # The edge is where the browser will draw it
        line = [img.convert("RGB").getpixel((x, 116))[0] for x in (12, 20)]
        assert line[0] < 60 and line[1] > 200


def test_a_large_object_on_a_photo_on_its_side(share):
    """Decoded at a part of its size, turned, and still cut in the right place."""
    exif = Image.Exif()
    exif[0x0112] = 6
    # Shown as 2000 × 4000 with the spot at the upper right
    paint(share / "a.jpg", (4000, 2000), (200, 0, 1800, 1000), exif=exif)
    picture = cut("a.jpg", [cutout_of(row((0.5, 0.05, 1, 0.45), size=(2000, 4000))).crop])[0]
    assert dominant(picture) == "red"
    with Image.open(BytesIO(picture)) as img:
        assert max(img.size) == EDGE and img.height > img.width
        corner = img.convert("RGB").getpixel((5, img.height // 2))
        assert corner[2] > 200


def test_a_photo_is_opened_once_and_a_newer_one_again(share, monkeypatch):
    opened = []
    real = Image.open
    monkeypatch.setattr(
        object_crop.Image,
        "open",
        lambda *args, **options: opened.append(1) or real(*args, **options),
    )
    paint(share / "a.jpg")
    crops = [cutout_of(row((x / 10, 0.2, x / 10 + 0.05, 0.6))).crop for x in range(9)]
    first = cut("a.jpg", crops)
    assert cut("a.jpg", crops) == first and len(opened) == 1

    paint(share / "a.jpg", spot=(0, 0, 1000, 500))
    later = time.time() + 5
    os.utime(share / "a.jpg", (later, later))
    assert dominant(cut("a.jpg", crops)[0]) == "red"


def test_what_cannot_be_read_is_empty(share):
    (share / "broken.jpg").write_bytes(b"not a picture")
    crop = cutout_of(row((0, 0, 1, 1))).crop
    for name in ("broken.jpg", "missing.jpg", "../cache/a.jpg"):
        assert cut(name, [crop, crop]) == [b"", b""]


def test_a_damaged_photo_is_empty_whatever_pillow_raises(share, monkeypatch):
    paint(share / "a.jpg")

    def broken(_):
        raise struct.error("required argument is not an integer")

    monkeypatch.setattr(object_crop, "upright", broken)
    assert cut("a.jpg", [cutout_of(row((0, 0, 1, 1))).crop]) == [b""]


def test_a_full_disk_costs_time_and_no_picture(share, monkeypatch):
    paint(share / "a.jpg")
    (share.parent / "cache").write_text("in the way of the folder")
    assert dominant(cut("a.jpg", [cutout_of(row((0.6, 0.2, 0.7, 0.6))).crop])[0]) == "red"


def test_only_what_nobody_uses_is_deleted(share):
    paint(share / "a.jpg")
    os.utime(share / "a.jpg", (1, 1))
    old, used = (cutout_of(row((x, 0.2, x + 0.1, 0.6))).crop for x in (0.1, 0.6))
    cut("a.jpg", [old, used])
    thumbnail = share.parent / "cache" / "thumbnail.jpg"
    thumbnail.write_bytes(b"x")
    long_ago = time.time() - 40 * 86_400
    for path in [*kept(share), thumbnail]:
        os.utime(path, (long_ago, long_ago))
    cut("a.jpg", [used])

    assert object_crop.clean_up() == 1
    assert [path.stem for path in kept(share)] == [used.name]
    assert thumbnail.exists()
    os.utime(kept(share)[0], (long_ago, long_ago))
    assert object_crop.clean_up() == 0  # not twice a day


# ------------------------------------------------------------- through the API


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


async def add_job(engine, world, files, status="in_progress"):
    """A job with these files, and on each a box around the spot and one polygon."""
    async with engine.begin() as conn:
        task = await conn.scalar(
            insert(tasks).values(project_id=world.project_id, name="t").returning(tasks.c.id)
        )
        job = await conn.scalar(
            insert(jobs).values(task_id=task, sequence_number=0, status=status).returning(jobs.c.id)
        )
        found = []
        for name in files:
            shared = await conn.scalar(
                select(shared_images.c.id).where(shared_images.c.file_path == name)
            ) or await conn.scalar(
                insert(shared_images)
                .values(file_path=name, filename=name, width=1000, height=500)
                .returning(shared_images.c.id)
            )
            await conn.execute(
                insert(project_images).values(project_id=world.project_id, shared_image_id=shared)
            )
            image = await conn.scalar(
                insert(images)
                .values(
                    job_id=job,
                    shared_image_id=shared,
                    filename=name,
                    s3_key=name,
                    width=1000,
                    height=500,
                    sequence_number=len(found),
                )
                .returning(images.c.id)
            )
            box = await conn.scalar(
                insert(detections)
                .values(
                    image_id=image,
                    label_id=world.label_id,
                    x_min=0.6,
                    y_min=0.2,
                    x_max=0.7,
                    y_max=0.6,
                )
                .returning(detections.c.id)
            )
            outline = [[0.1, 0.1], [0.2, 0.1], [0.2, 0.2], [0.1, 0.2]]
            polygon = await conn.scalar(
                insert(segmentations)
                .values(image_id=image, label_id=world.label_id, polygon=outline)
                .returning(segmentations.c.id)
            )
            found.append({"shared": shared, "box": box, "polygon": polygon})
    return job, found


async def listed(client, world, **params):
    response = await client.get(f"{world.url}/explore/objects", params=params)
    assert response.status_code == 200, response.text
    return response.json()["data"]


def key(item):
    return f"{item['kind']}:{item['id']}:{item['crop']}"


def unpacked(content: bytes) -> dict[int, bytes]:
    found = {}
    while content:
        place, size = (int.from_bytes(content[at : at + 4]) for at in (0, 4))
        found[place], content = content[8 : 8 + size], content[8 + size :]
    return found


async def crops(client, world, keys):
    response = await client.get(f"{world.url}/explore/crops", params={"object": keys})
    assert response.status_code == 200, response.text
    return unpacked(response.content), response.headers["cache-control"]


async def test_the_picture_follows_the_box(engine, share):
    world = await make_world(engine)
    name = f"{uuid4().hex}.jpg"
    paint(share / name)
    _, [ids] = await add_job(engine, world, [name])
    async with asgi_client(engine, world) as client:
        page = await listed(client, world)
        assert (page["total"], page["image_total"]) == (2, 1)
        box, polygon = page["objects"]
        assert (box["kind"], box["width"], box["height"]) == ("box", 100, 200)
        assert (box["crop_width"], box["crop_height"]) == (132, 232)
        assert box["outline"][0] == [12.1, 6.9]
        assert polygon["image_id"] == str(ids["shared"])

        found, caching = await crops(client, world, [key(box), key(polygon)])
        assert (dominant(found[0]), dominant(found[1]), caching) == ("red", "blue", "no-store")
        assert "max-age" in (await crops(client, world, [key(box), key(polygon)]))[1]

        async with engine.begin() as conn:
            await conn.execute(
                update(detections).where(detections.c.id == ids["box"]).values(x_min=0.3, x_max=0.4)
            )
        # The old name does not get the new picture, whose outline is elsewhere
        assert (await crops(client, world, [key(box)])) == ({0: b""}, "no-store")
        moved = (await listed(client, world))["objects"][0]
        assert (moved["id"], moved["crop"] != box["crop"]) == (box["id"], True)
        assert dominant((await crops(client, world, [key(moved)]))[0][0]) == "blue"


async def test_odd_outlines_neither_break_the_list_nor_stand_for_an_object(engine, share):
    world = await make_world(engine)
    name = f"{uuid4().hex}.jpg"
    paint(share / name)
    job, [ids] = await add_job(engine, world, [name])
    async with engine.begin() as conn:
        image = await conn.scalar(select(images.c.id).where(images.c.job_id == job))
        stored = {}
        for what, values in {
            "mask": {"format": "rle", "rle": {"counts": "x"}, "polygon": None},
            "empty": {"polygon": []},
            "no points": {"polygon": [[]]},
            "short": {"polygon": [[0.5]]},
            "one short point": {"polygon": [[0.1, 0.1], [0.3], [0.2, 0.2], [0.1, 0.2]]},
            "wrapped": {"polygon": [[[0.1, 0.1], [0.2, 0.1], [0.2, 0.2]]]},
        }.items():
            stored[what] = await conn.scalar(
                insert(segmentations)
                .values(image_id=image, label_id=world.label_id, **values)
                .returning(segmentations.c.id)
            )
    shown = {str(stored[what]) for what in ("one short point", "wrapped")}
    async with asgi_client(engine, world) as client:
        page = await listed(client, world)
        assert {item["id"] for item in page["objects"]} == shown | {
            str(ids["box"]),
            str(ids["polygon"]),
        }
        assert page["total"] == 4
        found, _ = await crops(client, world, [key(item) for item in page["objects"]])
        assert all(found.values())
    for path in kept(share):
        path.unlink()
    assert await prepare_job(engine, job, None) is None
    # The box, and one picture for each place of an outline
    assert len(kept(share)) == len({item["crop"] for item in page["objects"]})


async def test_objects_of_another_project_look_like_missing_ones(engine, share):
    world, other = await make_world(engine), await make_world(engine)
    name = f"{uuid4().hex}.jpg"
    paint(share / name)
    # The same picture is in both projects, so the check has to be about the job and not about the picture
    await add_job(engine, world, [name])
    await add_job(engine, other, [name])
    async with asgi_client(engine, other) as client:
        foreign = [key(item) for item in (await listed(client, other))["objects"]]
        assert (
            await client.get(f"{world.url}/explore/crops", params={"object": foreign})
        ).status_code == 403
        assert (await client.get(f"{world.url}/explore/objects")).status_code == 403
    async with asgi_client(engine, world) as client:
        missing = f"box:{uuid4()}:{'0' * 12}"
        found, _ = await crops(client, world, [*foreign, missing])
        assert found == {0: b"", 1: b"", 2: b""}
        bad = await client.get(f"{world.url}/explore/crops", params={"object": "box:1:2"})
        assert bad.status_code == 422
    async with asgi_client(engine) as client:
        assert (await client.get(f"{world.url}/explore/objects")).status_code in (401, 403)


async def test_a_member_limited_to_a_job_sees_neither(engine, share):
    world = await make_world(engine)
    job, _ = await add_job(engine, world, [f"{uuid4().hex}.jpg"])
    async with engine.begin() as conn:
        name = uuid4().hex
        member = await conn.scalar(
            insert(users)
            .values(email=f"{name}@example.com", username=name, hashed_password="x", full_name="M")
            .returning(users.c.id)
        )
        await conn.execute(
            insert(project_members).values(
                project_id=world.project_id, user_id=member, role="viewer", allowed_job_ids=[job]
            )
        )
    async with asgi_client(engine, World(member, world.project_id, world.label_id)) as client:
        for path in ("objects", f"crops?object=box:{uuid4()}:{'0' * 12}"):
            assert (await client.get(f"{world.url}/explore/{path}")).status_code == 403


@pytest.fixture(scope="module")
def many(db_engine):
    """The random project of the boards, where many objects lie on the edge of a filter."""

    async def make():
        engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
        try:
            return await make_images(engine)
        finally:
            await engine.dispose()

    return asyncio.run(make())


@pytest.mark.slow
async def test_the_list_agrees_with_the_gallery(engine, many):
    """Every image that the gallery finds and that has an object of interest is there with all of them, and no other."""
    async with asgi_client(engine, many) as client:
        everything = await listed(client, many, page_size=500)
        label = next(item["label_id"] for item in everything["objects"] if item["label_id"])
        other = next(
            item["label_id"]
            for item in everything["objects"]
            if item["label_id"] not in (None, label)
        )
        for filters in (
            {},
            {"labels": [label]},
            {"labels": [label, other]},
            {"labels_together": [label, other]},
            {"box_size_min": 200},
            {"box_size_min": 200, "labels": [label]},
            {"polygon_points_min": 5},
            {"object_brightness_max": 0.5},
            {"object_brightness_max": 0.5, "labels": [label]},
            {"box_width_max": 0.3, "polygon_fill_min": 0.1},
            {"task_ids": [many.task_id]},
            {"search": "1", "width_min": 600},
            {"is_annotated": "false"},
        ):
            page = await listed(client, many, page_size=500, **filters)
            objects = page["objects"]
            assert page["total"] == len(objects), filters
            on = {item["image_id"] for item in objects}
            assert page["image_total"] == len(on)
            gallery = await client.get(f"{many.url}/explore", params={"page_size": 200, **filters})
            counts = {
                image["id"]: image["annotation_summary"]["detection_count"]
                + image["annotation_summary"]["segmentation_count"]
                for image in gallery.json()["data"]["images"]
                if image["annotation_summary"]
            }
            with_objects = {id_ for id_, count in counts.items() if count}
            assert on <= with_objects, filters
            if not any(name.startswith(("box", "polygon", "object")) for name in filters):
                # An image in two jobs counts for the task as well, when only its other job has objects
                assert on == with_objects or "task_ids" in filters, filters
            if "labels" in filters or "labels_together" in filters:
                wanted = filters.get("labels") or filters["labels_together"]
                assert {item["label_id"] for item in objects} == set(wanted), filters
            kinds = {item["kind"] for item in objects}
            if "box_size_min" in filters:
                assert kinds == {"box"}
            if "polygon_points_min" in filters:
                assert kinds == {"polygon"}


@pytest.mark.slow
async def test_pages_join_without_gaps(engine, many):
    async with asgi_client(engine, many) as client:
        whole = [key(item) for item in (await listed(client, many, page_size=500))["objects"]]
        pages = []
        while len(pages) * 37 < len(whole):
            pages.append((await listed(client, many, page_size=37, page=len(pages) + 1))["objects"])
        assert [key(item) for page in pages for item in page] == whole
        assert len(set(whole)) == len(whole)


# --------------------------------------------------------------- ahead of time


async def test_a_finished_job_is_cut_slice_by_slice(engine, share, monkeypatch):
    world = await make_world(engine)
    names = [f"{uuid4().hex}.jpg" for _ in range(3)]
    for name in names[:2]:  # the last file is gone
        paint(share / name)
    job, _ = await add_job(engine, world, names)
    monkeypatch.setattr(object_crop, "IMAGES_A_READ", 1)
    monkeypatch.setattr(object_crop, "SLICE_SECONDS", 0)
    after, rounds = None, 0
    while True:
        after = await prepare_job(engine, job, after)
        rounds += 1
        if after is None:
            break
    assert rounds == 4 and len(kept(share)) == 4


async def test_one_worker_at_a_time(engine, share):
    async with engine.connect() as connection:
        assert await object_crop.ObjectCropRepository.take_lock(connection)
        with pytest.raises(BusyError):
            await prepare_job(engine, 1, None)
        await object_crop.ObjectCropRepository.give_lock_back(connection)
    assert await prepare_job(engine, 1, None) is None
    assert await prepare_job(engine, 1, None) is None


@asynccontextmanager
async def watched(monkeypatch, db_engine):
    queued = []

    def apply_async(kwargs, **_):
        with db_engine.connect() as conn:
            status = conn.scalar(select(jobs.c.status).where(jobs.c.id == kwargs["job_id"]))
        queued.append((kwargs["job_id"], status))

    monkeypatch.setattr(prepare_job_crops, "apply_async", apply_async)
    yield queued


async def test_finishing_a_job_queues_it_after_the_commit(engine, db_engine, monkeypatch):
    world = await make_world(engine)
    job, _ = await add_job(engine, world, [])
    async with watched(monkeypatch, db_engine) as queued, asgi_client(engine, world) as client:
        assert (await client.post(f"/api/v1/jobs/{job}/complete")).status_code == 200
        assert queued == [(job, "completed")]
        for status in ("review", "review", "completed", "completed"):
            assert (
                await client.patch(f"/api/v1/jobs/{job}", json={"status": status})
            ).status_code == 200
        assert queued == [(job, "completed")] * 2


async def test_finishing_a_job_does_not_need_the_queue(engine):
    """The broker of the tests answers nobody."""
    world = await make_world(engine)
    job, _ = await add_job(engine, world, [])
    async with asgi_client(engine, world) as client:
        assert (await client.post(f"/api/v1/jobs/{job}/complete")).status_code == 200
