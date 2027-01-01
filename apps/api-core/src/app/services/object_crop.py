"""Cuts annotated objects out of their images, for the objects of Explore.

What is kept is a small JPEG of each object with a little of what is around it. The browser paints everything outside the outline black, so an outline that changes inside the same box needs no new picture.

A picture is made when somebody looks at it, or ahead of time once its job is done, and never because of an edit. Its name follows from the photo and the place in it: after a move the old one is simply not found, and the whole folder can be deleted at any time.
"""

import asyncio
import hashlib
import math
import os
import time
from collections import defaultdict
from collections.abc import AsyncIterator, Iterable, Sequence
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from io import BytesIO
from pathlib import Path
from typing import NamedTuple
from uuid import UUID, uuid4

from PIL import Image
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from app.config import settings
from app.helpers.images import colours, on_its_side, upright, upright_size
from app.helpers.logger import logger
from app.repositories.object_crop import ObjectCropRepository
from app.schemas.image_filters import ImageFilterParams
from app.schemas.object_crop import ExploreObject, ExploreObjectsResponse
from app.services.image_file import resolve_image_path

#: The longer side of a picture, in px: the largest tile of Explore
EDGE = 320
#: How much of the surroundings a picture shows on each side, as a share of the object's longer side
PADDING = 0.08
QUALITY = 85
#: Part of every name. Another number makes all pictures anew, for when they are cut in another way
RECIPE = 1

#: Opening a photo of 24 megapixels takes about 100 MB. One pool for the whole process, whoever asks
_cutters = ThreadPoolExecutor(6, thread_name_prefix="crops")
#: The worker shares the machine with people who wait for an answer
PHOTOS_AT_ONCE_AHEAD = 2
#: How long one task works before it hands over to the next, so that exports and other jobs get their turn
SLICE_SECONDS = 120
IMAGES_A_READ = 50

DAY = 86_400
#: A picture that nobody looked at for so long is deleted
KEPT_DAYS = 30

Corners = Sequence[tuple[float, float]]


class BusyError(Exception):
    """Another worker cuts already."""


class Crop(NamedTuple):
    """A picture to cut: the name of its file, and left, top, right and bottom as shares of the photo."""

    name: str
    frame: tuple[float, float, float, float]


class Cutout(NamedTuple):
    crop: Crop
    corners: Corners
    #: Left, top, right and bottom of the object
    bounds: tuple[float, float, float, float]


def _folder() -> Path:
    return settings.SHARE_THUMBNAIL_CACHE_DIR / "objects"


def _clamped(value: float) -> float:
    return min(max(value, 0.0), 1.0)


def _points(polygon: object) -> Corners:
    """The corners of an outline. Nothing checks how one is stored, so what is no pair of numbers is passed over, as where its box is worked out."""
    if not isinstance(polygon, list) or not polygon:
        return []
    # Some imports wrap the outline in a list of its own
    first = polygon[0]
    ring = first if isinstance(first, list) and first and isinstance(first[0], list) else polygon
    return [
        (_clamped(point[0]), _clamped(point[1]))
        for point in ring
        if isinstance(point, list)
        and len(point) >= 2
        and all(isinstance(value, int | float) for value in point[:2])
    ]


def corners_of(row: dict, width: int, height: int) -> Corners:
    """The corners of an object as shares of its photo."""
    if points := _points(row["polygon"]):
        return points
    left, top, right, bottom = (row[name] or 0.0 for name in ("x_min", "y_min", "x_max", "y_max"))
    box = [(left, top), (right, top), (right, bottom), (left, bottom)]
    if row["rotation"]:
        # Clockwise around its middle, and in pixels: in shares of a wide photo the corners would not stay square
        angle = math.radians(row["rotation"])
        cos, sin = math.cos(angle), math.sin(angle)
        middle_x, middle_y = (left + right) / 2, (top + bottom) / 2
        turned = []
        for x, y in box:
            across, down = (x - middle_x) * width, (y - middle_y) * height
            turned.append(
                (
                    middle_x + (across * cos - down * sin) / width,
                    middle_y + (across * sin + down * cos) / height,
                )
            )
        box = turned
    return [(_clamped(x), _clamped(y)) for x, y in box]


def cutout_of(row: dict) -> Cutout:
    """Where an object is, and the picture to cut for it. The one place that decides this: the list and the pictures have to agree to the pixel, since a small object is shown four times as large."""
    # Without a known size the frame follows a fine grid instead of the pixels
    known = row["image_width"] and row["image_height"]
    width, height = (row["image_width"], row["image_height"]) if known else (10_000, 10_000)
    corners = corners_of(row, width, height)
    left, right = (pick(x for x, _ in corners) for pick in (min, max))
    top, bottom = (pick(y for _, y in corners) for pick in (min, max))
    around = PADDING * max((right - left) * width, (bottom - top) * height)
    # Whole pixels, so that a picture in the original size is not resampled, and at least one, also for an object without any extent
    x0 = min(max(math.floor(left * width - around), 0), width - 1)
    y0 = min(max(math.floor(top * height - around), 0), height - 1)
    x1 = max(min(math.ceil(right * width + around), width), x0 + 1)
    y1 = max(min(math.ceil(bottom * height + around), height), y0 + 1)
    identity = f"{RECIPE}:{EDGE}:{row['file_path']}:{x0},{y0},{x1},{y1}/{width}x{height}"
    name = hashlib.sha256(identity.encode()).hexdigest()[:32]
    frame = (x0 / width, y0 / height, x1 / width, y1 / height)
    return Cutout(Crop(name, frame), corners, (left, top, right, bottom))


def version_of(crop: Crop) -> str:
    """Enough of the name for the browser to know one picture from another."""
    return crop.name[:12]


# ------------------------------------------------------------------- the list


def _outline(corners: Corners, frame: tuple[float, float, float, float]) -> Corners:
    """The corners in percent of the picture, without those that fall on the one before even in the largest tile."""
    left, top, right, bottom = frame
    kept: list[tuple[float, float]] = []
    for x, y in corners:
        point = (
            round((x - left) / (right - left) * 100, 1),
            round((y - top) / (bottom - top) * 100, 1),
        )
        if not kept or math.dist(point, kept[-1]) >= 100 / EDGE:
            kept.append(point)
    return kept


def _described(row: dict) -> ExploreObject:
    crop, corners, bounds = cutout_of(row)
    left, top, right, bottom = bounds
    width, height = row["image_width"], row["image_height"]
    known = bool(width and height)
    return ExploreObject(
        kind=row["kind"],
        id=row["id"],
        image_id=row["image_id"],
        filename=row["filename"],
        label_id=row["label_id"],
        label_name=row["label_name"],
        label_color=row["label_color"] or "#6B7280",
        confidence=row["confidence"],
        width=round((right - left) * width) if known else None,
        height=round((bottom - top) * height) if known else None,
        frame=tuple(round(edge, 6) for edge in crop.frame),
        outline=_outline(corners, crop.frame),
        crop_width=round((crop.frame[2] - crop.frame[0]) * width) if known else None,
        crop_height=round((crop.frame[3] - crop.frame[1]) * height) if known else None,
        crop=version_of(crop),
    )


async def list_objects(
    connection: AsyncConnection,
    project_id: int,
    filters: ImageFilterParams,
    page: int,
    page_size: int,
) -> ExploreObjectsResponse:
    """The objects on the images that the gallery finds, narrowed to those the filters about objects ask for."""
    rows, total, image_total = await ObjectCropRepository.page(
        connection, project_id, filters, page, page_size
    )
    return ExploreObjectsResponse(
        objects=[_described(row) for row in rows],
        total=total,
        image_total=image_total,
        page=page,
        page_size=page_size,
    )


# ---------------------------------------------------------------- the pictures


def _is_fresh(path: Path, photo_time: float) -> bool:
    try:
        return path.stat().st_mtime >= photo_time
    except FileNotFoundError:
        return False


def _kept(name: str, photo_time: float) -> bytes | None:
    """A picture made before, unless the photo is newer. Looking at one counts as use, once a day."""
    path = _folder() / f"{name}.jpg"
    try:
        made = path.stat().st_mtime
        if made < photo_time:
            return None
        picture = path.read_bytes()
        if time.time() - made > DAY:
            os.utime(path)
        return picture
    except OSError:
        return None


def _keep(name: str, picture: bytes) -> None:
    """Written beside its place and moved there, so that nobody reads half a file."""
    draft = _folder() / f"{name}.{uuid4().hex}.part"
    try:
        draft.parent.mkdir(parents=True, exist_ok=True)
        draft.write_bytes(picture)
        draft.replace(draft.with_name(f"{name}.jpg"))
    except OSError as error:
        # A full disk makes it slower, not wrong
        logger.warning("A cut out object could not be kept: %s", error)
        with suppress(OSError):
            draft.unlink(missing_ok=True)


def _cut_out(img: Image.Image, crop: Crop, full_size: tuple[int, int]) -> bytes:
    left, top, right, bottom = crop.frame
    width, height = (right - left) * full_size[0], (bottom - top) * full_size[1]
    scale = min(1.0, EDGE / max(width, height))
    size = (max(1, round(width * scale)), max(1, round(height * scale)))
    place = (left * img.width, top * img.height, right * img.width, bottom * img.height)
    out = BytesIO()
    img.resize(size, Image.Resampling.LANCZOS, box=place).save(out, "JPEG", quality=QUALITY)
    return out.getvalue()


def cut(file_path: str, crops: Sequence[Crop]) -> list[bytes]:
    """The pictures of objects on one photo, which is opened at most once. Empty for one that cannot be made. Blocking."""
    try:
        source = resolve_image_path(file_path)
        photo_time = source.stat().st_mtime
    except (OSError, ValueError):
        return [b""] * len(crops)
    pictures = [_kept(crop.name, photo_time) for crop in crops]
    missing = [place for place, picture in enumerate(pictures) if picture is None]
    if missing:
        try:
            with Image.open(source) as img:
                full_size = upright_size(img)
                # A JPEG can be decoded at a half, a quarter or an eighth, as long as the smallest object still fills its picture
                longest = min(
                    max((right - left) * full_size[0], (bottom - top) * full_size[1])
                    for left, top, right, bottom in (crops[place].frame for place in missing)
                )
                if longest > EDGE:
                    wanted = [math.ceil(side * EDGE / longest) for side in full_size]
                    img.draft("RGB", tuple(wanted[::-1] if on_its_side(img) else wanted))
                photo = colours(upright(img))
            for place in missing:
                picture = _cut_out(photo, crops[place], full_size)
                _keep(crops[place].name, picture)
                pictures[place] = picture
        except Exception as error:
            # Pillow raises nearly anything for a damaged file, and the other photos of a pack or a job must not fail with it
            logger.warning("No objects cut out of %s: %s", file_path, error)
    return [picture or b"" for picture in pictures]


def _by_photo(rows: Iterable[tuple[int, dict]]) -> dict[str, list[tuple[int, Crop]]]:
    photos = defaultdict(list)
    for place, row in rows:
        photos[row["file_path"]].append((place, cutout_of(row).crop))
    return photos


class Pack(NamedTuple):
    photos: dict[str, list[tuple[int, Crop]]]
    #: Places of objects that are gone, were moved meanwhile, or are not for this reader
    unknown: list[int]
    #: Every picture exists already
    is_ready: bool


async def find_pack(connection: AsyncConnection, project_id: int, wanted: Sequence[str]) -> Pack:
    """What to send for `<kind>:<id>:<crop>` each. Box and photo come from the database, never from the request."""
    keys = []
    for text in wanted:
        kind, id_, version = text.split(":")
        keys.append(((kind, UUID(id_)), version))
    rows = await ObjectCropRepository.by_id(connection, project_id, [key for key, _ in keys])
    known, unknown = [], []
    for place, (key, version) in enumerate(keys):
        row = rows.get(key)
        # Its outline is that of the old place, and would lie wrong on the picture of the new one
        if row and version_of(cutout_of(row).crop) == version:
            known.append((place, row))
        else:
            unknown.append(place)
    photos = _by_photo(known)
    is_ready = not unknown and await asyncio.to_thread(_all_ready, photos)
    return Pack(photos, unknown, is_ready)


def _all_ready(photos: dict[str, list[tuple[int, Crop]]]) -> bool:
    try:
        for file_path, crops in photos.items():
            photo_time = resolve_image_path(file_path).stat().st_mtime
            if not all(_is_fresh(_folder() / f"{crop.name}.jpg", photo_time) for _, crop in crops):
                return False
    except (OSError, ValueError):
        return False
    return True


async def send_pack(pack: Pack) -> AsyncIterator[bytes]:
    """Several pictures in one answer, those of a photo as soon as it is done: the place in the request and the size in bytes as two 32-bit numbers, big end first, and then the JPEG. One that cannot be shown has the size 0."""
    # Reading what is there must not wait behind photos that are being opened for somebody else
    pool = None if pack.is_ready else _cutters
    loop = asyncio.get_running_loop()

    async def one(file_path: str, crops: list[tuple[int, Crop]]) -> bytes:
        pictures = await loop.run_in_executor(pool, cut, file_path, [crop for _, crop in crops])
        return b"".join(
            place.to_bytes(4) + len(picture).to_bytes(4) + picture
            for (place, _), picture in zip(crops, pictures, strict=True)
        )

    if pack.unknown:
        yield b"".join(place.to_bytes(4) + bytes(4) for place in pack.unknown)
    jobs = [asyncio.create_task(one(*photo)) for photo in pack.photos.items()]
    try:
        for job in asyncio.as_completed(jobs):
            yield await job
    finally:
        # The browser went away, as when somebody scrolls past the objects
        for job in jobs:
            job.cancel()


# -------------------------------------------------------------- ahead of time


async def prepare_job(engine: AsyncEngine, job_id: int, after: UUID | None) -> UUID | None:
    """Cut the objects of a job for a while, from the image that follows `after`. Returns where to go on, or None when all are done.

    One worker at a time, whatever number of jobs is done at once: that is what keeps it at two photos for the whole machine.
    """
    until = time.monotonic() + SLICE_SECONDS
    async with engine.connect() as connection:
        if not await ObjectCropRepository.take_lock(connection):
            raise BusyError
        # The lock belongs to the connection, and no transaction stays open while photos are opened
        await connection.commit()
        try:
            with ThreadPoolExecutor(PHOTOS_AT_ONCE_AHEAD) as cutters:
                while True:
                    rows, after = await ObjectCropRepository.of_job(
                        connection, job_id, after, IMAGES_A_READ
                    )
                    await connection.commit()
                    if after is None:
                        return None
                    loop = asyncio.get_running_loop()
                    await asyncio.gather(
                        *(
                            loop.run_in_executor(cutters, cut, path, [crop for _, crop in crops])
                            for path, crops in _by_photo(enumerate(rows)).items()
                        )
                    )
                    if time.monotonic() > until:
                        return after
        finally:
            await ObjectCropRepository.give_lock_back(connection)
            await connection.commit()


def clean_up() -> int:
    """Delete what nobody looked at for a month, at most once a day. Returns how many files. Blocking."""
    folder, now = _folder(), time.time()
    note = folder / ".cleaned"
    try:
        if not folder.is_dir() or (note.exists() and now - note.stat().st_mtime < DAY):
            return 0
        note.touch()
        count = 0
        with os.scandir(folder) as files:
            for file in files:
                if file.is_file() and now - file.stat().st_mtime > KEPT_DAYS * DAY:
                    Path(file).unlink(missing_ok=True)
                    count += 1
    except OSError as error:
        logger.warning("Old cut out objects could not be deleted: %s", error)
        return 0
    return count
