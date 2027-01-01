"""Service for computing image quality metrics."""

import asyncio
import logging
import os
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from threading import Condition
from time import monotonic
from typing import Any
from uuid import UUID

import cv2
import imagehash
import numpy as np
from PIL import Image
from sqlalchemy.ext.asyncio import AsyncConnection

from app.config import settings
from app.helpers.errors import public_message
from app.helpers.images import channels_of, colours
from app.repositories.image_quality import ImageQualityRepository
from app.repositories.shared_image import SharedImageRepository

logger = logging.getLogger(__name__)


# Quality thresholds for issue detection
SHARPNESS_THRESHOLD = 0.15  # Below this = blur
BRIGHTNESS_LOW_THRESHOLD = 0.15  # Below this = too dark
BRIGHTNESS_HIGH_THRESHOLD = 0.85  # Above this = overexposed
CONTRAST_THRESHOLD = 0.15  # Below this = low contrast
UNIQUENESS_THRESHOLD = 0.1  # Below this = near-duplicate

#: How many images are measured at the same time. Each takes about 200 MB meanwhile when it has 12 megapixels
IMAGES_AT_ONCE = min(8, os.cpu_count() or 1)
#: Always the same threads, because each one keeps memory of its own for the next image. They start with the first image, so after a worker has divided into processes
measuring = ThreadPoolExecutor(
    IMAGES_AT_ONCE,
    thread_name_prefix="measure",
    # Several images are measured at once, so none of them needs more than one core
    initializer=cv2.setNumThreads,
    initargs=(1,),
)
#: How many pixels are measured at the same time, which takes about 1.6 GB. Eight photos of 12 megapixels fit, four of 24, and a larger image than this is measured alone
PIXELS_AT_ONCE = 100_000_000
_pixels_at_work = 0
_room = Condition()


class _TooLateError(Exception):
    """An image had to wait until the time of its batch was over. It is left for the next one."""


@contextmanager
def room_for(img: Image.Image, until: float | None) -> Iterator[None]:
    """Wait until there is memory for this image, whose pixels are not read yet. One that is measured at once is never too late, so a batch always gets on."""
    global _pixels_at_work
    pixels = min(img.width * img.height, PIXELS_AT_ONCE)
    with _room:
        while _pixels_at_work + pixels > PIXELS_AT_ONCE:
            _room.wait()
            if until is not None and monotonic() >= until:
                raise _TooLateError
        _pixels_at_work += pixels
    try:
        yield
    finally:
        with _room:
            _pixels_at_work -= pixels
            _room.notify_all()


def is_gone(file_path: str) -> bool:
    """Whether a file that was not found is missing for good. The image folder and the folders right below it can be network shares (`cvat-share` is one), and a share that is not mounted is an empty folder."""
    folder = settings.SHARE_ROOT / Path(file_path).parts[0]
    if not folder.is_dir():
        folder = settings.SHARE_ROOT
    return any(folder.iterdir())


class ImageQualityService:
    """Service for computing and managing image quality metrics."""

    @staticmethod
    def measure_pixels(image_array: np.ndarray, inside: np.ndarray | None = None) -> dict[str, Any]:
        """What is counted over all pixels of an RGB image (H, W, 3), or only over those where `inside` (H, W) is not 0.

        - `laplacian_variance`: how sharp it is, without an upper end. Photos have a few hundred to several thousand.
        - `brightness` and `contrast`: mean and standard deviation of all values (0-1). A brightness of 0.3-0.7 is optimal.
        - `red_avg`, `green_avg`, `blue_avg`: mean of each channel (0-1).
        - `pixel_histogram`: of 10,000 pixels, how many are in each of 32 steps of red, then of green, then of blue.

        All but the first come from how often each of the 256 values occurs, so the pixels are read once and no copy with decimals is made of them, which took most of the time before.
        """
        gray = cv2.cvtColor(image_array, cv2.COLOR_RGB2GRAY)
        # Whole numbers hold every result: it is between -1020 and 1020
        _, deviation = cv2.meanStdDev(cv2.Laplacian(gray, cv2.CV_16S), mask=inside)

        counts = np.array(
            [cv2.calcHist([image_array], [n], inside, [256], [0, 256]).ravel() for n in range(3)],
            dtype=np.float64,
        )
        pixels = counts.sum(axis=1, keepdims=True)
        values = np.arange(256)
        means = (counts / pixels) @ values
        brightness = means.mean()
        variance = ((counts / pixels) @ values**2).mean() - brightness**2
        steps = counts.reshape(3, 32, 8).sum(axis=2)
        red, green, blue = (means / 255.0).tolist()
        return {
            "laplacian_variance": float(deviation[0, 0]) ** 2,
            "brightness": float(brightness / 255.0),
            # The largest deviation that 8 bits can have is 127.5
            "contrast": float(np.sqrt(max(variance, 0.0)) / 127.5),
            "red_avg": red,
            "green_avg": green,
            "blue_avg": blue,
            "pixel_histogram": np.round(steps / pixels * 10_000).astype(int).ravel().tolist(),
        }

    @staticmethod
    def compute_sharpness(laplacian_variance: float) -> float:
        """The sharpness score (0-1) that the overall quality and the blur issue are made from. Most photos reach its end."""
        return min(laplacian_variance / 500.0, 1.0)

    @staticmethod
    def compute_perceptual_hash(pil_image: Image.Image) -> str:
        """Compute perceptual hash for duplicate detection.

        Args:
            pil_image: PIL Image object

        Returns:
            Hex string of perceptual hash (16 chars)
        """
        phash = imagehash.phash(pil_image)
        return str(phash)

    @staticmethod
    def compute_hash_similarity(hash1: str, hash2: str) -> float:
        """Compute similarity between two perceptual hashes.

        Args:
            hash1: First perceptual hash
            hash2: Second perceptual hash

        Returns:
            Similarity score (0-1), 1 = identical, 0 = completely different
        """
        try:
            h1 = imagehash.hex_to_hash(hash1)
            h2 = imagehash.hex_to_hash(hash2)
            # Hamming distance (0 = identical, 64 = max difference for 64-bit hash)
            distance = h1 - h2
            # Convert to similarity (1 = identical)
            return 1.0 - (distance / 64.0)
        except Exception:
            return 0.0

    @staticmethod
    def compute_overall_quality(
        sharpness: float,
        brightness: float,
        contrast: float,
        uniqueness: float,
    ) -> float:
        """Compute overall quality score as weighted average.

        Args:
            sharpness: Sharpness score (0-1)
            brightness: Brightness score (0-1)
            contrast: Contrast score (0-1)
            uniqueness: Uniqueness score (0-1)

        Returns:
            Overall quality score (0-1)
        """
        # Weights for each metric
        weights = {
            "sharpness": 0.35,  # Most important for CV
            "brightness": 0.20,
            "contrast": 0.20,
            "uniqueness": 0.25,  # Important for data leakage
        }

        # Brightness is optimal around 0.5 (not too dark, not too bright)
        brightness_score = 1.0 - abs(brightness - 0.5) * 2

        weighted_sum = (
            weights["sharpness"] * sharpness
            + weights["brightness"] * brightness_score
            + weights["contrast"] * contrast
            + weights["uniqueness"] * uniqueness
        )
        return min(max(weighted_sum, 0.0), 1.0)

    @staticmethod
    def detect_issues(
        sharpness: float,
        brightness: float,
        contrast: float,
        uniqueness: float,
    ) -> list[str]:
        """Detect quality issues based on metric thresholds.

        Args:
            sharpness: Sharpness score (0-1)
            brightness: Brightness score (0-1)
            contrast: Contrast score (0-1)
            uniqueness: Uniqueness score (0-1)

        Returns:
            List of detected issue types
        """
        issues = []

        if sharpness < SHARPNESS_THRESHOLD:
            issues.append("blur")
        if brightness < BRIGHTNESS_LOW_THRESHOLD:
            issues.append("low_brightness")
        elif brightness > BRIGHTNESS_HIGH_THRESHOLD:
            issues.append("high_brightness")
        if contrast < CONTRAST_THRESHOLD:
            issues.append("low_contrast")
        if uniqueness < UNIQUENESS_THRESHOLD:
            issues.append("duplicate")

        return issues

    @staticmethod
    def measure_file(file_path: Path, until: float | None = None) -> dict[str, Any]:
        """All measures of an image file that need no other image. Blocking. Raises when it cannot be read, and `_TooLateError` when there was no memory for it until `until`."""
        with Image.open(file_path) as img, room_for(img, until):
            pil_image = colours(img)
            measures = ImageQualityService.measure_pixels(np.asarray(pil_image))
            return {
                **measures,
                "sharpness": ImageQualityService.compute_sharpness(measures["laplacian_variance"]),
                "perceptual_hash": ImageQualityService.compute_perceptual_hash(pil_image),
                "channels": channels_of(img),
            }

    @staticmethod
    async def process_single_image(file_path: Path, until: float | None = None) -> dict[str, Any]:
        """`measure_file` in a thread, so that others can be measured meanwhile."""
        return await asyncio.get_running_loop().run_in_executor(
            measuring, ImageQualityService.measure_file, file_path, until
        )

    @staticmethod
    async def compute_uniqueness_for_batch(
        connection: AsyncConnection,
        project_id: int,
        new_hashes: dict[UUID, str],
    ) -> dict[UUID, float]:
        """Compute uniqueness scores for a batch of new images.

        Compares new image hashes against existing project hashes. An image measured before that has a nearer neighbour now gets a new score too, so that the result does not depend on which images were measured together.

        Args:
            connection: Database connection
            project_id: Project ID
            new_hashes: Dict mapping shared_image_id to perceptual_hash

        Returns:
            Dict mapping shared_image_id to uniqueness score (0-1), for the new images and for those measured before whose score goes down
        """
        if not new_hashes:
            return {}

        # Get existing hashes from completed quality metrics in project
        from app.repositories.image_quality import ImageQualityRepository

        existing_metrics = await ImageQualityRepository.get_quality_distribution(
            connection, project_id
        )
        existing_hashes = {
            m["shared_image_id"]: m["perceptual_hash"]
            for m in existing_metrics
            if m.get("perceptual_hash")
        }

        # Compared as numbers, all at once: one pair at a time takes minutes per batch in a large project
        others = {**existing_hashes, **{id_: hash_ for id_, hash_ in new_hashes.items() if hash_}}
        ids = list(others)
        bits = np.array([int(hash_, 16) for hash_ in others.values()], dtype=np.uint64)
        place = {id_: n for n, id_ in enumerate(ids)}

        uniqueness_scores = {}
        closest = np.full(len(ids), 64, dtype=np.uint8)
        for image_id, new_hash in new_hashes.items():
            if not new_hash or len(ids) == 1:
                uniqueness_scores[image_id] = 1.0
                continue
            different = np.bitwise_count(bits ^ bits[place[image_id]])
            # Not compared with itself
            different[place[image_id]] = 64
            uniqueness_scores[image_id] = int(different.min()) / 64
            np.minimum(closest, different, out=closest)

        for metric in existing_metrics:
            image_id, before = metric["shared_image_id"], metric["uniqueness"]
            if image_id in place and image_id not in new_hashes:
                now = int(closest[place[image_id]]) / 64
                if before is None or now < before:
                    uniqueness_scores[image_id] = now

        return uniqueness_scores

    @staticmethod
    def measure_again(file_path: str, until: float | None = None) -> dict[str, Any] | None:
        """What an earlier version did not measure of an image; None when it is gone or broken. Any other error ends the run, and the images that are left wait for the next one. Blocking."""
        try:
            content = (settings.SHARE_ROOT / file_path).read_bytes()
        except PermissionError:
            return None
        except FileNotFoundError:
            if not is_gone(file_path):
                raise
            return None
        try:
            with Image.open(BytesIO(content)) as img, room_for(img, until):
                measures = ImageQualityService.measure_pixels(np.asarray(colours(img)))
        except _TooLateError:
            raise
        except Exception as e:
            logger.warning(f"Could not measure {file_path} again: {e}")
            return None
        return {key: measures[key] for key in ("laplacian_variance", "pixel_histogram")}

    @staticmethod
    async def _measure_all(
        items: list[dict], seconds: float | None
    ) -> list[tuple[dict, dict[str, Any] | Exception | None]]:
        """Measure several images at a time. Returns those that were begun before the time was over, each with its measures or with what went wrong."""
        waiting = iter(items)
        measured = []
        began = False
        until = None if seconds is None else monotonic() + seconds

        async def one_after_the_other() -> None:
            nonlocal began
            while not (began and until is not None and monotonic() >= until):
                if (item := next(waiting, None)) is None:
                    return
                began = True
                path = item["file_path"]
                try:
                    if item.get("status") == "completed":
                        found = await asyncio.get_running_loop().run_in_executor(
                            measuring, ImageQualityService.measure_again, path, until
                        )
                    else:
                        found = await ImageQualityService.process_single_image(
                            settings.SHARE_ROOT / path, until
                        )
                except _TooLateError:
                    return
                except Exception as error:
                    found = error
                measured.append((item, found))

        await asyncio.gather(*(one_after_the_other() for _ in range(IMAGES_AT_ONCE)))
        # Saved in this order. Two checks that save the same images in different orders, such as those of two projects that share them, would wait for each other until the database ends one
        return sorted(measured, key=lambda pair: pair[0]["shared_image_id"])

    @staticmethod
    async def process_batch(
        connection: AsyncConnection,
        project_id: int,
        batch_items: list[dict],
        seconds: float | None = None,
    ) -> dict[str, int]:
        """Process a batch of images for quality metrics.

        Args:
            connection: Database connection
            project_id: Project ID
            batch_items: List of dicts with 'shared_image_id' and 'file_path'
            seconds: Begin no further image after this time. The first one is always measured, and those that are left stay pending

        Returns:
            Dict with counts: processed, failed, skipped
        """
        results = {"processed": 0, "failed": 0, "skipped": 0}

        if not batch_items:
            return results

        # First pass: compute individual metrics
        computed_metrics: dict[UUID, dict] = {}
        for item, found in await ImageQualityService._measure_all(batch_items, seconds):
            shared_image_id = item["shared_image_id"]

            if item.get("status") == "completed":
                if isinstance(found, Exception):
                    raise found
                # One that is gone or broken keeps its numbers and is not tried again
                await ImageQualityRepository.update_metrics(
                    connection, shared_image_id, found or {"pixel_histogram": []}
                )
                results["processed" if found else "failed"] += 1

            elif isinstance(found, Exception):
                if isinstance(found, FileNotFoundError):
                    message = f"File not found: {item['file_path']}"
                else:
                    message = public_message(found, f"measuring image {shared_image_id}")
                logger.warning(f"Failed to process image {shared_image_id}: {found}")
                await ImageQualityRepository.update_status(
                    connection, shared_image_id, "failed", error_message=message[:500]
                )
                results["failed"] += 1

            else:
                computed_metrics[shared_image_id] = found

        # Second pass: compute uniqueness scores using perceptual hashes
        new_hashes = {
            sid: m["perceptual_hash"]
            for sid, m in computed_metrics.items()
            if m.get("perceptual_hash")
        }
        uniqueness_scores = await ImageQualityService.compute_uniqueness_for_batch(
            connection, project_id, new_hashes
        )

        await SharedImageRepository.save_channels(
            connection, {image: metrics["channels"] for image, metrics in computed_metrics.items()}
        )

        # Third pass: save all metrics
        for shared_image_id, metrics in computed_metrics.items():
            try:
                uniqueness = uniqueness_scores.get(shared_image_id, 1.0)
                overall_quality = ImageQualityService.compute_overall_quality(
                    metrics["sharpness"],
                    metrics["brightness"],
                    metrics["contrast"],
                    uniqueness,
                )
                issues = ImageQualityService.detect_issues(
                    metrics["sharpness"],
                    metrics["brightness"],
                    metrics["contrast"],
                    uniqueness,
                )

                await ImageQualityRepository.update_metrics(
                    connection,
                    shared_image_id,
                    {
                        "sharpness": metrics["sharpness"],
                        "laplacian_variance": metrics["laplacian_variance"],
                        "pixel_histogram": metrics["pixel_histogram"],
                        "brightness": metrics["brightness"],
                        "contrast": metrics["contrast"],
                        "red_avg": metrics["red_avg"],
                        "green_avg": metrics["green_avg"],
                        "blue_avg": metrics["blue_avg"],
                        "perceptual_hash": metrics["perceptual_hash"],
                        "uniqueness": uniqueness,
                        "overall_quality": overall_quality,
                        "issues": issues,
                        "status": "completed",
                        "computed_at": datetime.now(timezone.utc),
                    },
                )
                results["processed"] += 1

            except Exception as e:
                logger.error(f"Failed to save metrics for {shared_image_id}: {e}")
                await ImageQualityRepository.update_status(
                    connection,
                    shared_image_id,
                    "failed",
                    error_message=public_message(e, f"measuring image {shared_image_id}")[:500],
                )
                results["failed"] += 1

        # Fourth pass: images measured before that have a nearer neighbour now
        nearer = sorted(uniqueness_scores.keys() - computed_metrics.keys())
        before = await ImageQualityRepository.bulk_get_by_shared_image_ids(connection, nearer)
        for image_id in nearer:
            metrics = before[image_id]
            scores = (
                metrics["sharpness"] or 0.0,
                metrics["brightness"] or 0.0,
                metrics["contrast"] or 0.0,
                uniqueness_scores[image_id],
            )
            await ImageQualityRepository.update_metrics(
                connection,
                image_id,
                {
                    "uniqueness": uniqueness_scores[image_id],
                    "overall_quality": ImageQualityService.compute_overall_quality(*scores),
                    "issues": ImageQualityService.detect_issues(*scores),
                },
            )

        return results

    @staticmethod
    async def queue_quality_computation(
        connection: AsyncConnection,
        project_id: int,
        shared_image_ids: list[UUID],
    ) -> int:
        """Create pending quality metrics records for images.

        This is called after image upload to queue images for processing.

        Args:
            connection: Database connection
            project_id: Project ID
            shared_image_ids: List of shared image IDs to process

        Returns:
            Number of records created
        """
        await ImageQualityRepository.bulk_create_pending(connection, shared_image_ids)
        return len(shared_image_ids)

    @staticmethod
    async def process_pending_for_project(
        connection: AsyncConnection,
        project_id: int,
        batch_size: int = 50,
        seconds: float | None = None,
    ) -> dict[str, int]:
        """Process pending quality metrics for a project.

        This is called by background tasks or manually triggered.

        Args:
            connection: Database connection
            project_id: Project ID
            batch_size: Number of images to process per batch
            seconds: End the batch early after this time, see `process_batch`

        Returns:
            Dict with processing results
        """
        # Get images without metrics first
        images_without = await ImageQualityRepository.get_images_without_metrics(
            connection, project_id, limit=batch_size
        )

        # Create pending records for them
        if images_without:
            await ImageQualityRepository.bulk_create_pending(
                connection, [img["id"] for img in images_without]
            )

        # Get pending images with file paths
        pending = await ImageQualityRepository.get_pending_for_project(
            connection, project_id, limit=batch_size
        )

        if not pending:
            return {"processed": 0, "failed": 0, "skipped": 0, "remaining": 0}

        # Process batch
        results = await ImageQualityService.process_batch(connection, project_id, pending, seconds)

        # Get remaining count using accurate COUNT queries
        remaining_without = await ImageQualityRepository.count_images_without_metrics(
            connection, project_id
        )
        remaining_pending = await ImageQualityRepository.count_pending_for_project(
            connection, project_id
        )
        results["remaining"] = remaining_without + remaining_pending

        return results
