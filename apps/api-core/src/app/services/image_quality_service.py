"""Service for computing image quality metrics."""

import logging
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Any
from uuid import UUID

import cv2
import imagehash
import numpy as np
from PIL import Image
from sqlalchemy.ext.asyncio import AsyncConnection

from app.config import settings
from app.helpers.errors import public_message
from app.helpers.images import colours
from app.repositories.image_quality import ImageQualityRepository

logger = logging.getLogger(__name__)


# Quality thresholds for issue detection
SHARPNESS_THRESHOLD = 0.15  # Below this = blur
BRIGHTNESS_LOW_THRESHOLD = 0.15  # Below this = too dark
BRIGHTNESS_HIGH_THRESHOLD = 0.85  # Above this = overexposed
CONTRAST_THRESHOLD = 0.15  # Below this = low contrast
UNIQUENESS_THRESHOLD = 0.1  # Below this = near-duplicate


def _is_gone(file_path: str) -> bool:
    """Whether a file that was not found is missing for good. The image folder and the folders right below it can be network shares (`cvat-share` is one), and a share that is not mounted is an empty folder."""
    folder = settings.SHARE_ROOT / Path(file_path).parts[0]
    if not folder.is_dir():
        folder = settings.SHARE_ROOT
    return any(folder.iterdir())


class ImageQualityService:
    """Service for computing and managing image quality metrics."""

    @staticmethod
    def compute_laplacian_variance(image_array: np.ndarray) -> float:
        """How sharp an image is, without an upper end. Photos have a few hundred to several thousand.

        Args:
            image_array: RGB image as numpy array
        """
        # Convert to grayscale
        if len(image_array.shape) == 3:
            gray = cv2.cvtColor(image_array, cv2.COLOR_RGB2GRAY)
        else:
            gray = image_array

        # Compute Laplacian and its variance
        return float(cv2.Laplacian(gray, cv2.CV_64F).var())

    @staticmethod
    def compute_sharpness(laplacian_variance: float) -> float:
        """The sharpness score (0-1) that the overall quality and the blur issue are made from. Most photos reach its end."""
        return min(laplacian_variance / 500.0, 1.0)

    @staticmethod
    def compute_pixel_histogram(image_array: np.ndarray) -> list[int]:
        """Of 10,000 pixels, how many are in each of 32 steps of red, then of green, then of blue.

        Args:
            image_array: RGB image as numpy array (H, W, 3)
        """
        shares = []
        for channel in range(3):
            steps = np.bincount((image_array[:, :, channel] >> 3).ravel(), minlength=32)
            shares += np.round(steps / steps.sum() * 10_000).astype(int).tolist()
        return shares

    @staticmethod
    def compute_brightness(image_array: np.ndarray) -> float:
        """Compute brightness score as mean pixel intensity.

        Args:
            image_array: RGB image as numpy array

        Returns:
            Brightness score (0-1), 0.3-0.7 is optimal
        """
        return float(np.mean(image_array) / 255.0)

    @staticmethod
    def compute_contrast(image_array: np.ndarray) -> float:
        """Compute contrast score as standard deviation of pixels.

        Args:
            image_array: RGB image as numpy array

        Returns:
            Contrast score (0-1), higher = more contrast
        """
        # Max theoretical std dev is ~127.5 for 8-bit images
        return float(np.std(image_array) / 127.5)

    @staticmethod
    def compute_channel_averages(image_array: np.ndarray) -> tuple[float, float, float]:
        """Compute average intensity for each RGB channel.

        Args:
            image_array: RGB image as numpy array (H, W, 3)

        Returns:
            Tuple of (red_avg, green_avg, blue_avg), each 0-1
        """
        if len(image_array.shape) != 3 or image_array.shape[2] != 3:
            # Grayscale image - return same value for all channels
            avg = float(np.mean(image_array) / 255.0)
            return (avg, avg, avg)

        red_avg = float(np.mean(image_array[:, :, 0]) / 255.0)
        green_avg = float(np.mean(image_array[:, :, 1]) / 255.0)
        blue_avg = float(np.mean(image_array[:, :, 2]) / 255.0)
        return (red_avg, green_avg, blue_avg)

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
    async def process_single_image(file_path: Path) -> dict[str, Any]:
        """Compute all quality metrics for a single image file.

        Args:
            file_path: Absolute path to the image file

        Returns:
            Dict with all computed metrics

        Raises:
            Exception: If image cannot be loaded or processed
        """
        # Load image
        with Image.open(file_path) as img:
            pil_image = colours(img)
        image_array = np.array(pil_image)

        # Compute metrics
        laplacian_variance = ImageQualityService.compute_laplacian_variance(image_array)
        sharpness = ImageQualityService.compute_sharpness(laplacian_variance)
        brightness = ImageQualityService.compute_brightness(image_array)
        contrast = ImageQualityService.compute_contrast(image_array)
        red_avg, green_avg, blue_avg = ImageQualityService.compute_channel_averages(image_array)
        perceptual_hash = ImageQualityService.compute_perceptual_hash(pil_image)

        return {
            "sharpness": sharpness,
            "laplacian_variance": laplacian_variance,
            "pixel_histogram": ImageQualityService.compute_pixel_histogram(image_array),
            "brightness": brightness,
            "contrast": contrast,
            "red_avg": red_avg,
            "green_avg": green_avg,
            "blue_avg": blue_avg,
            "perceptual_hash": perceptual_hash,
        }

    @staticmethod
    async def compute_uniqueness_for_batch(
        connection: AsyncConnection,
        project_id: int,
        new_hashes: dict[UUID, str],
    ) -> dict[UUID, float]:
        """Compute uniqueness scores for a batch of new images.

        Compares new image hashes against existing project hashes.

        Args:
            connection: Database connection
            project_id: Project ID
            new_hashes: Dict mapping shared_image_id to perceptual_hash

        Returns:
            Dict mapping shared_image_id to uniqueness score (0-1)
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
        for image_id, new_hash in new_hashes.items():
            if not new_hash or len(ids) == 1:
                uniqueness_scores[image_id] = 1.0
                continue
            different = np.bitwise_count(bits ^ bits[place[image_id]])
            # Not compared with itself
            different[place[image_id]] = 64
            uniqueness_scores[image_id] = int(different.min()) / 64

        return uniqueness_scores

    @staticmethod
    async def _complete_measures(connection: AsyncConnection, item: dict) -> str:
        """Add what an earlier version did not measure to a finished record, and change nothing else in it. An image that is gone or broken keeps its numbers and is not tried again. Any other error ends the run, and the images that are left wait for the next one."""
        image_id, file_path = item["shared_image_id"], item["file_path"]
        try:
            content = (settings.SHARE_ROOT / file_path).read_bytes()
        except PermissionError:
            content = b""
        except FileNotFoundError:
            if not _is_gone(file_path):
                raise
            content = b""
        try:
            with Image.open(BytesIO(content)) as img:
                image_array = np.array(colours(img))
            measures = {
                "laplacian_variance": ImageQualityService.compute_laplacian_variance(image_array),
                "pixel_histogram": ImageQualityService.compute_pixel_histogram(image_array),
            }
        except Exception as e:
            logger.warning(f"Could not measure image {image_id} again: {e}")
            await ImageQualityRepository.update_metrics(
                connection, image_id, {"pixel_histogram": []}
            )
            return "failed"
        await ImageQualityRepository.update_metrics(connection, image_id, measures)
        return "processed"

    @staticmethod
    async def process_batch(
        connection: AsyncConnection,
        project_id: int,
        batch_items: list[dict],
    ) -> dict[str, int]:
        """Process a batch of images for quality metrics.

        Args:
            connection: Database connection
            project_id: Project ID
            batch_items: List of dicts with 'shared_image_id' and 'file_path'

        Returns:
            Dict with counts: processed, failed, skipped
        """
        results = {"processed": 0, "failed": 0, "skipped": 0}

        if not batch_items:
            return results

        again = [item for item in batch_items if item.get("status") == "completed"]
        for item in again:
            outcome = await ImageQualityService._complete_measures(connection, item)
            results[outcome] += 1
        batch_items = [item for item in batch_items if item.get("status") != "completed"]

        # First pass: compute individual metrics
        computed_metrics: dict[UUID, dict] = {}
        for item in batch_items:
            # Use shared_image_id from the quality metrics record
            shared_image_id = item["shared_image_id"]
            file_path = item.get("file_path")

            if not file_path:
                results["skipped"] += 1
                continue

            full_path = settings.SHARE_ROOT / file_path

            if not full_path.exists():
                logger.warning(f"Image file not found: {full_path}")
                await ImageQualityRepository.update_status(
                    connection,
                    shared_image_id,
                    "failed",
                    error_message=f"File not found: {file_path}",
                )
                results["failed"] += 1
                continue

            try:
                # Mark as processing
                await ImageQualityRepository.update_status(
                    connection, shared_image_id, "processing"
                )

                # Compute metrics
                metrics = await ImageQualityService.process_single_image(full_path)
                computed_metrics[shared_image_id] = metrics

            except Exception as e:
                logger.error(f"Failed to process image {shared_image_id}: {e}")
                await ImageQualityRepository.update_status(
                    connection,
                    shared_image_id,
                    "failed",
                    error_message=public_message(e, f"measuring image {shared_image_id}")[:500],
                )
                results["failed"] += 1

        # Second pass: compute uniqueness scores using perceptual hashes
        new_hashes = {
            sid: m["perceptual_hash"]
            for sid, m in computed_metrics.items()
            if m.get("perceptual_hash")
        }
        uniqueness_scores = await ImageQualityService.compute_uniqueness_for_batch(
            connection, project_id, new_hashes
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
    ) -> dict[str, int]:
        """Process pending quality metrics for a project.

        This is called by background tasks or manually triggered.

        Args:
            connection: Database connection
            project_id: Project ID
            batch_size: Number of images to process per batch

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
        results = await ImageQualityService.process_batch(connection, project_id, pending)

        # Get remaining count using accurate COUNT queries
        remaining_without = await ImageQualityRepository.count_images_without_metrics(
            connection, project_id
        )
        remaining_pending = await ImageQualityRepository.count_pending_for_project(
            connection, project_id
        )
        results["remaining"] = remaining_without + remaining_pending

        return results
