"""Thumbnail service for generating and caching image thumbnails."""

import asyncio
import hashlib
import logging
import os
from pathlib import Path
from typing import AsyncIterator
from uuid import uuid4

from PIL import Image

from app.config import settings
from app.helpers.images import channels_of, colours, on_its_side, upright, upright_size
from app.services.image_file import resolve_image_path

logger = logging.getLogger(__name__)

#: How many thumbnails of one pack are made or read at the same time, as many as a browser would ask for one by one
PACK_AT_ONCE = 6

# Single-flight locks keyed by cache path so concurrent requests for the same uncached thumbnail
# decode and resize the image once instead of racing in parallel threads.
_in_flight_locks: dict[str, asyncio.Lock] = {}


def _check_thumbnail_fresh(source_path: Path, cache_path: Path) -> bool:
    """Blocking stat check; raises FileNotFoundError when source is missing."""
    try:
        source_mtime = os.stat(source_path).st_mtime
    except FileNotFoundError as exc:
        raise FileNotFoundError(f"Source image not found: {source_path}") from exc
    try:
        cache_mtime = os.stat(cache_path).st_mtime
    except FileNotFoundError:
        return False
    return cache_mtime >= source_mtime


class ThumbnailService:
    """Service for generating and caching image thumbnails."""

    def __init__(self):
        """Initialize thumbnail service."""
        self.cache_dir = settings.SHARE_THUMBNAIL_CACHE_DIR
        self.sizes = settings.SHARE_THUMBNAIL_SIZES
        self.quality = settings.SHARE_THUMBNAIL_QUALITY
        self.base_path = settings.SHARE_ROOT

    def _get_cache_path(self, image_path: str, size_key: str = "2x") -> Path:
        """Generate cache path for thumbnail based on image path hash and size.

        Parameters
        ----------
        image_path : str
            Relative path to image
        size_key : str
            Size key for thumbnail (1x, 2x, 3x, 4x)

        Returns
        -------
        Path
            Path to cached thumbnail
        """
        path_hash = hashlib.md5(f"{image_path}_{size_key}".encode()).hexdigest()
        return self.cache_dir / f"{path_hash}.jpg"

    async def get_or_create_thumbnail(self, relative_path: str, size_key: str = "2x") -> Path:
        """Get existing thumbnail or create new one.

        Parameters
        ----------
        relative_path : str
            Relative path to image
        size_key : str
            Size key for thumbnail (1x, 2x, 3x, 4x)

        Returns
        -------
        Path
            Path to thumbnail

        Raises
        ------
        ValueError
            If invalid size_key provided
        FileNotFoundError
            If source image not found
        RuntimeError
            If thumbnail generation fails
        """
        # Validate size_key
        if size_key not in self.sizes:
            raise ValueError(
                f"Invalid size_key: {size_key}. Must be one of {list(self.sizes.keys())}"
            )

        cache_path = self._get_cache_path(relative_path, size_key)
        source_path = resolve_image_path(relative_path, self.base_path)

        # Offload stat calls off the event loop so disk latency never stalls concurrent requests.
        if await asyncio.to_thread(_check_thumbnail_fresh, source_path, cache_path):
            return cache_path

        lock_key = str(cache_path)
        lock = _in_flight_locks.get(lock_key)
        if lock is None:
            lock = asyncio.Lock()
            _in_flight_locks[lock_key] = lock

        try:
            async with lock:
                # Re-check after acquiring the lock: another coroutine may have just built it.
                if await asyncio.to_thread(_check_thumbnail_fresh, source_path, cache_path):
                    return cache_path
                await self._generate_thumbnail(source_path, cache_path, self.sizes[size_key])
                return cache_path
        finally:
            if not lock.locked() and _in_flight_locks.get(lock_key) is lock:
                _in_flight_locks.pop(lock_key, None)

    async def all_ready(self, paths: list[str], size_key: str) -> bool:
        """Whether every thumbnail exists already and is up to date."""

        def look() -> bool:
            try:
                return all(
                    _check_thumbnail_fresh(
                        resolve_image_path(path, self.base_path),
                        self._get_cache_path(path, size_key),
                    )
                    for path in paths
                )
            except (ValueError, FileNotFoundError):
                return False

        return await asyncio.to_thread(look)

    async def pack(self, paths: list[str], size_key: str) -> AsyncIterator[bytes]:
        """Several thumbnails in one answer, each as soon as it is there: its place in `paths` and its size in bytes as two 32-bit numbers, big end first, and then the JPEG. One that cannot be made has the size 0."""
        at_once = asyncio.Semaphore(PACK_AT_ONCE)

        async def one(place: int, path: str) -> bytes:
            async with at_once:
                try:
                    kept = await self.get_or_create_thumbnail(path, size_key)
                    picture = await asyncio.to_thread(kept.read_bytes)
                except (ValueError, OSError, RuntimeError):
                    picture = b""
            return place.to_bytes(4) + len(picture).to_bytes(4) + picture

        jobs = [asyncio.create_task(one(place, path)) for place, path in enumerate(paths)]
        try:
            for job in asyncio.as_completed(jobs):
                yield await job
        finally:
            # The browser went away, as when somebody scrolls past the pictures
            for job in jobs:
                job.cancel()

    async def _generate_thumbnail(self, source: Path, target: Path, size: tuple[int, int]) -> None:
        """Generate thumbnail image.

        Parameters
        ----------
        source : Path
            Path to source image
        target : Path
            Path to save thumbnail
        size : tuple[int, int]
            Thumbnail size (width, height)

        Raises
        ------
        RuntimeError
            If thumbnail generation fails
        """
        try:
            # PIL decode/resize/encode is CPU-bound and would stall the event loop
            await asyncio.to_thread(self._render_thumbnail, source, target, size)
        except Exception as e:
            # The reason can name the file's place on the server, and this message reaches the client
            logger.warning("No thumbnail for %s: %s", source, e)
            raise RuntimeError("Failed to generate thumbnail") from e

    def _render_thumbnail(self, source: Path, target: Path, size: tuple[int, int]) -> None:
        """Blocking PIL work; run via ``asyncio.to_thread``."""
        with Image.open(source) as img:
            # Convert to RGB if necessary (for PNG with transparency)
            if img.mode not in ("RGB", "L", "CMYK"):
                img = colours(img)

            # A photo lying on its side is scaled first and turned afterwards, so that the decoder can still skip detail.
            size = size[::-1] if on_its_side(img) else size

            # Create thumbnail (maintains aspect ratio). The decoder may stop at 1.5 times the target size instead of Pillow's default 2, which halves the time for a 1080p photo and changes the result far less than saving it as a JPEG does.
            img.thumbnail(size, Image.Resampling.LANCZOS, reducing_gap=1.5)
            img = upright(img)

            # Written beside the target and moved there, so that a request for the same thumbnail that arrives meanwhile never reads half a file
            target.parent.mkdir(parents=True, exist_ok=True)
            partial = target.with_name(f"{target.stem}.{uuid4().hex}.part")
            try:
                img.save(partial, "JPEG", quality=self.quality)
                partial.replace(target)
            finally:
                partial.unlink(missing_ok=True)

    @staticmethod
    def _read_header(source: Path) -> tuple[int, int, int]:
        """Blocking PIL header read, giving the size as a browser shows it and the channels; run via ``asyncio.to_thread``."""
        with Image.open(source) as img:
            return *upright_size(img), channels_of(img)

    async def get_image_info(self, relative_path: str) -> dict:
        """Get image metadata.

        Parameters
        ----------
        relative_path : str
            Relative path to image

        Returns
        -------
        dict
            Image metadata including path, dimensions, size, mime_type, channels

        Raises
        ------
        FileNotFoundError
            If image not found
        """
        source_path = resolve_image_path(relative_path, self.base_path)

        if not source_path.exists():
            raise FileNotFoundError(f"Image not found: {relative_path}")

        width, height, channels = await asyncio.to_thread(self._read_header, source_path)

        stat = source_path.stat()
        suffix = source_path.suffix[1:].lower()
        mime_type = f"image/{suffix}" if suffix else "application/octet-stream"

        return {
            "path": relative_path,
            "width": width,
            "height": height,
            "size": stat.st_size,
            "mime_type": mime_type,
            "channels": channels,
        }

    async def cleanup_cache(self, max_age_days: int = 30) -> int:
        """Remove old cached thumbnails.

        Parameters
        ----------
        max_age_days : int
            Maximum age of cached thumbnails in days

        Returns
        -------
        int
            Number of thumbnails removed
        """
        import time

        count = 0
        max_age_seconds = max_age_days * 24 * 60 * 60
        now = time.time()

        for cache_file in self.cache_dir.glob("*.jpg"):
            if now - cache_file.stat().st_mtime > max_age_seconds:
                cache_file.unlink()
                count += 1

        return count
