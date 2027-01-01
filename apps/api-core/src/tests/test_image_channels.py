"""How many channels an image has: what its header says, where it is kept, and how the images of before get it."""

import asyncio
import errno

import pytest
from PIL import Image
from sqlalchemy import insert, select, update
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.helpers.images import channels_of
from app.models.data_management import project_images, shared_images
from app.repositories.project_image import file_format
from app.repositories.shared_image import SharedImageRepository
from app.services.image_channels import read_channels, read_project
from app.services.image_quality_service import ImageQualityService
from app.tasks import image_channels
from tests.api_support import asgi_client, make_world


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


@pytest.fixture
def share(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "SHARE_ROOT", tmp_path)
    return tmp_path


@pytest.fixture
def queue(monkeypatch):
    """Redis and the queue, as far as they are needed. `started` are the projects a task was queued for."""

    class Queue:
        def __init__(self) -> None:
            self.held, self.started, self.is_there = set(), [], True

        def __enter__(self):
            return self

        def __exit__(self, *_) -> None:
            pass

        def set(self, key, _value, nx, ex) -> bool | None:
            assert nx and ex
            if not self.is_there:
                raise ConnectionError("no Redis")
            if key in self.held:
                return None
            self.held.add(key)
            return True

        def apply_async(self, kwargs, **_) -> None:
            self.started.append(kwargs["project_id"])

    queue = Queue()
    monkeypatch.setattr(image_channels.redis, "from_url", lambda *_, **__: queue)
    monkeypatch.setattr(image_channels.read_image_channels, "apply_async", queue.apply_async)
    monkeypatch.setattr(image_channels, "_rest_until", 0.0)
    return queue


async def register(engine, world, **metadata_by_path) -> dict:
    """Images as they were registered before. `__` stands for a slash, and the ending is added."""
    ids = {}
    async with engine.begin() as conn:
        for name, metadata in metadata_by_path.items():
            path = name.replace("__", "/") + ".png"
            ids[name] = await conn.scalar(
                insert(shared_images)
                .values(file_path=path, filename=path, width=4, height=4, metadata=metadata)
                .returning(shared_images.c.id)
            )
            await conn.execute(
                insert(project_images).values(
                    project_id=world.project_id, shared_image_id=ids[name]
                )
            )
    return ids


async def metadata_of(engine, ids: dict) -> dict:
    async with engine.connect() as conn:
        rows = await conn.execute(
            select(shared_images.c.id, shared_images.c.metadata).where(
                shared_images.c.id.in_(ids.values())
            )
        )
        known = dict(tuple(row) for row in rows)
    return {name: known[id_] for name, id_ in ids.items()}


async def board(engine, world, **filters) -> dict:
    async with asgi_client(engine, world) as client:
        answer = await client.get(f"{world.url}/analytics/boards/images", params=filters)
    assert answer.status_code == 200, answer.text
    return answer.json()["data"]


@pytest.mark.parametrize(
    ("mode", "ending", "channels"),
    [
        ("1", "png", 1),
        ("L", "jpg", 1),
        ("I;16", "png", 1),
        ("LA", "png", 2),
        ("P", "gif", 3),
        ("RGB", "webp", 3),
        ("CMYK", "jpg", 3),
        ("RGBA", "png", 4),
        ("RGBA", "webp", 4),
    ],
)
def test_what_a_header_says(tmp_path, mode, ending, channels):
    path = tmp_path / f"picture.{ending}"
    Image.new(mode, (8, 8)).save(path)
    with Image.open(path) as img:
        assert channels_of(img) == channels


def test_a_palette_with_a_transparent_color(tmp_path):
    Image.new("P", (8, 8)).save(tmp_path / "picture.png", transparency=0)
    with Image.open(tmp_path / "picture.png") as img:
        assert img.mode == "P" and channels_of(img) == 4


async def test_a_new_image_has_them_from_the_start(engine, share, monkeypatch):
    from app.routers import shared_images as router
    from app.services import task_creation

    Image.new("L", (8, 8)).save(share / "new_grey.png")
    Image.new("RGBA", (8, 8)).save(share / "new_clear.png")
    for reader in (
        router.filesystem_service,
        router.thumbnail_service,
        task_creation._filesystem,
        task_creation._thumbnails,
    ):
        monkeypatch.setattr(reader, "base_path", share)
    world = await make_world(engine)
    async with asgi_client(engine, world) as client:
        answer = await client.post(
            "/api/v1/shared-images/register", json={"file_paths": ["new_grey.png"]}
        )
    (registered,) = answer.json()["data"]["registered"]
    assert registered["metadata"] == {"channels": 1}
    async with engine.begin() as conn:
        (image,), failed = await task_creation.TaskCreationService._register(
            conn, ["new_clear.png"], world.user_id
        )
    assert (image["metadata"], failed) == ({"channels": 4}, [])


async def test_images_of_before_are_looked_into(engine, share, queue):
    world = await make_world(engine)
    Image.new("RGB", (4, 4)).save(share / "there.png")
    Image.new("RGBA", (4, 4)).save(share / "clear.png")
    (share / "broken.png").write_bytes(b"no picture")
    (share / "unmounted").mkdir()
    ids = await register(
        engine,
        world,
        there={"camera": "x"},
        clear=None,
        broken={},
        gone={},
        unmounted__away={},
        known={"channels": 1},
    )
    before = await board(engine, world)
    assert before["channels_waiting"] == 5
    assert {each["id"]: each["images"] for each in before["channels"]} == {"1": 1, "unknown": 5}
    # Started once, however often somebody looks
    await board(engine, world)
    assert queue.started == [world.project_id]

    rounds = []

    async def after_each_round() -> None:
        rounds.append(1)

    async with engine.connect() as conn:
        assert await read_project(conn, world.project_id, after_each_round) == (4, 1)
    assert len(rounds) == 1
    assert await metadata_of(engine, ids) == {
        "there": {"camera": "x", "channels": 3},
        "clear": {"channels": 4},
        "broken": {"channels": 0},
        "gone": {"channels": 0},
        # A share that is not mounted is an empty folder, and nobody knows what is in it
        "unmounted__away": {},
        "known": {"channels": 1},
    }
    after = await board(engine, world)
    assert after["channels_waiting"] == 1
    assert after["channels"] == [
        {"id": "1", "name": "Grayscale", "color": None, "images": 1},
        {"id": "3", "name": "RGB", "color": None, "images": 1},
        {"id": "4", "name": "RGB with transparency", "color": None, "images": 1},
        {"id": "unknown", "name": "Unknown", "color": None, "images": 3},
    ]


@pytest.mark.parametrize("number", [errno.EIO, errno.ESTALE, errno.EACCES])
def test_a_disk_that_fails_for_a_moment_leaves_the_file_for_later(share, monkeypatch, number):
    Image.new("RGB", (4, 4)).save(share / "there.png")

    def fail(*_args, **_kwargs):
        raise OSError(number, "not now")

    with monkeypatch.context() as broken:
        broken.setattr(Image, "open", fail)
        assert read_channels("there.png") is None
    assert read_channels("there.png") == 3


@pytest.mark.parametrize("content", [b"", b"no picture", b"\x89PNG\r\n\x1a\n\x00\x00"])
def test_a_damaged_file_is_not_read_again(share, content):
    (share / "broken.png").write_bytes(content)
    assert read_channels("broken.png") == 0


async def test_all_files_are_read_in_several_rounds(engine, share, monkeypatch):
    monkeypatch.setattr("app.services.image_channels.FILES_A_ROUND", 2)
    world = await make_world(engine)
    names = [f"round{n}" for n in range(5)]
    for name in names:
        Image.new("RGB", (4, 4)).save(share / f"{name}.png")
    ids = await register(engine, world, **dict.fromkeys(names, {}))
    rounds = []

    async def after_each_round() -> None:
        rounds.append(1)

    async with engine.connect() as conn:
        assert await read_project(conn, world.project_id, after_each_round) == (5, 0)
    assert len(rounds) == 3
    assert set(map(str, (await metadata_of(engine, ids)).values())) == {"{'channels': 3}"}


async def test_without_redis_the_board_answers_and_asks_seldom(engine, queue):
    world = await make_world(engine)
    await register(engine, world, lonely={})
    queue.is_there = False
    assert (await board(engine, world))["channels_waiting"] == 1
    assert queue.started == []
    # Not again at once, also when it is back
    queue.is_there = True
    await board(engine, world)
    assert queue.started == []


async def test_nothing_is_started_when_all_is_known(engine, queue):
    world = await make_world(engine)
    await register(engine, world, all_known={"channels": 3}, not_readable={"channels": 0})
    assert (await board(engine, world))["channels_waiting"] == 0
    assert queue.started == []


async def test_the_quality_check_keeps_them_too(engine, share):
    world = await make_world(engine)
    Image.new("LA", (40, 40)).save(share / "checked.png")
    ids = await register(engine, world, checked={"camera": "x"})
    async with engine.begin() as conn:
        done = await ImageQualityService.process_pending_for_project(conn, world.project_id)
    assert done["processed"] == 1
    assert await metadata_of(engine, ids) == {"checked": {"camera": "x", "channels": 2}}


async def test_saving_twice_keeps_the_last(engine):
    world = await make_world(engine)
    ids = await register(engine, world, twice={"a": 1})
    async with engine.begin() as conn:
        for channels in (1, 3):
            await SharedImageRepository.save_channels(conn, {ids["twice"]: channels})
        await SharedImageRepository.save_channels(conn, {})
    assert await metadata_of(engine, ids) == {"twice": {"a": 1, "channels": 3}}


async def test_the_gallery_says_which_of_these_filters_it_used(engine, queue):
    world = await make_world(engine)
    ids = await register(engine, world, one={"channels": 3}, two={})
    async with engine.begin() as conn:
        await conn.execute(
            update(shared_images)
            .where(shared_images.c.id == ids["two"])
            .values(mime_type="image/JPG")
        )
    async with asgi_client(engine, world) as client:
        for params, name in (
            ({"formats": "jpeg"}, "two"),
            ({"formats": "PNG"}, "one"),
            ({"channels": "3"}, "one"),
            ({"channels": "unknown"}, "two"),
        ):
            data = (await client.get(f"{world.url}/explore", params=params)).json()["data"]
            assert [image["id"] for image in data["images"]] == [str(ids[name])], params
            assert data["filters_applied"] == {key: [value] for key, value in params.items()}


@pytest.mark.parametrize(
    ("mime_type", "filename", "expected"),
    [
        ("image/jpg", "a.png", "JPEG"),
        ("image/JPEG", "a", "JPEG"),
        ("image/x-ms-bmp", "a", "BMP"),
        ("image/webp", "a.webp", "WebP"),
        ("image/avif", "a", "AVIF"),
        ("application/octet-stream", "a.b.TIF", "TIFF"),
        (None, "a.b.jpeg", "JPEG"),
        (None, "a", "unknown"),
        (None, "a.", "unknown"),
        ("application/octet-stream", "a", "unknown"),
    ],
)
async def test_what_a_format_is_called(engine, mime_type, filename, expected):
    async with engine.connect() as conn:
        image = await conn.scalar(
            insert(shared_images)
            .values(file_path=f"format/{filename}", filename=filename, mime_type=mime_type)
            .returning(shared_images.c.id)
        )
        stmt = select(file_format()).where(shared_images.c.id == image)
        assert await conn.scalar(stmt) == expected


@pytest.mark.parametrize("is_mounted", [True, False])
async def test_the_task_gives_its_lock_back_when_nothing_is_left(
    engine, db_engine, share, monkeypatch, is_mounted
):
    """A folder that is not there now leaves the lock to run out, so that the board does not start the task at every look."""

    class Lock:
        def __init__(self) -> None:
            self.held, self.is_closed = {}, False

        async def set(self, key, value, ex) -> None:
            assert ex == image_channels.LOCK_SECONDS
            self.held[key] = value

        async def delete(self, key) -> None:
            self.held.pop(key)

        async def aclose(self) -> None:
            self.is_closed = True

    lock = Lock()
    monkeypatch.setattr(image_channels.aioredis, "from_url", lambda *_, **__: lock)
    url = db_engine.url.set(drivername="postgresql+asyncpg")
    monkeypatch.setattr(image_channels, "get_async_engine", lambda: create_async_engine(url))
    world = await make_world(engine)
    name = f"task_{is_mounted}".lower()
    (share / name).mkdir()
    if is_mounted:
        Image.new("RGB", (4, 4)).save(share / name / "a.png")
    ids = await register(engine, world, **{f"{name}__a": {}})

    # As the worker does it: a loop of its own
    await asyncio.to_thread(image_channels.read_image_channels, world.project_id)
    assert await metadata_of(engine, ids) == {f"{name}__a": {"channels": 3} if is_mounted else {}}
    assert lock.is_closed
    assert (image_channels.lock_key(world.project_id) in lock.held) is not is_mounted
