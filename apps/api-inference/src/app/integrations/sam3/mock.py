"""A stand-in for SAM3 that needs no GPU, no weights and no Hugging Face account (``SAM3_MOCK=true``).

It is for working on everything around the model. Its answers have the right form and are always the same for the same prompt, but it does not look at the picture. Uploads, limits, image keys and the way from masks to polygons are those of the real service.
"""

import time
from typing import Any

import torch

from app.helpers.logger import logger
from app.integrations.sam3.inference import ImageNotPreparedError, SAM3Inference

#: How sure the stand-in says it is. A higher threshold leaves nothing, as with the real model.
SCORE = 0.9


def _ellipse(size: tuple[int, int], box: tuple[float, float, float, float]) -> torch.Tensor:
    """A mask of the size (height, width) with the ellipse that fills the box."""
    height, width = size
    x0, y0, x1, y1 = box
    ys = (torch.arange(height)[:, None] + 0.5 - (y0 + y1) / 2) / max((y1 - y0) / 2, 1)
    xs = (torch.arange(width)[None] + 0.5 - (x0 + x1) / 2) / max((x1 - x0) / 2, 1)
    return xs**2 + ys**2 <= 1


class MockSAM3Inference(SAM3Inference):
    def _get_device(self) -> str:
        return "mock"

    def load_model(self):
        logger.warning("SAM3_MOCK is on: the shapes are made up and no model is loaded")
        # What the health check asks for
        self.model = self.tracker_model = self

    def _detector_inputs(self, cache_key: bytes, content: bytes | None, **prompt: Any) -> tuple[Any, Any, Any]:
        return prompt, None, self._size(self._vision_cache, cache_key, content)

    def _tracker_inputs(self, cache_key: bytes, content: bytes | None, **prompt: Any) -> tuple[Any, Any]:
        return prompt, self._size(self._tracker_cache, cache_key, content)

    def _size(self, cache: Any, cache_key: bytes, content: bytes | None) -> tuple[int, int]:
        if cache_key not in cache:
            if content is None:
                raise ImageNotPreparedError
            width, height = self._decode_image(content).size
            self._remember(cache, cache_key, (None, (height, width)))
        return cache[cache_key][1]

    def _detect(self, inputs: Any, vision: Any, size: tuple[int, int], threshold: float, mask_threshold: float):
        """One object in the middle for a name, and one in every box that is to be included."""
        height, width = size
        boxes = [(width * 0.3, height * 0.3, width * 0.7, height * 0.7)]
        if "input_boxes" in inputs:
            pairs = zip(inputs["input_boxes"][0], inputs["input_boxes_labels"][0])
            boxes = [tuple(box) for box, label in pairs if label == 1]
        if threshold > SCORE:
            boxes = []
        return {
            "scores": torch.full((len(boxes),), SCORE),
            "boxes": torch.tensor(boxes, dtype=torch.float).reshape(-1, 4),
            "masks": torch.stack([_ellipse(size, box) for box in boxes]) if boxes else torch.zeros((0, height, width)),
        }

    def _inference_point_sync(
        self,
        content: bytes | None,
        points: list[list[float]],
        point_labels: list[int],
        simplify_tolerance: float,
        cache_key: bytes | None = None,
    ) -> dict:
        """A circle around the first click on the object."""
        start = time.perf_counter()
        _, (height, width) = self._tracker_inputs(cache_key or self._content_key(content), content)
        clicks = [point for point, label in zip(points, point_labels) if label == 1]
        found = {"scores": torch.zeros(0), "boxes": torch.zeros((0, 4)), "masks": torch.zeros((0, height, width))}
        if clicks:
            (x, y), radius = clicks[0], min(width, height) / 8
            box = (max(x - radius, 0), max(y - radius, 0), min(x + radius, width), min(y + radius, height))
            found = {
                "scores": torch.tensor([SCORE]),
                "boxes": torch.tensor([box]),
                "masks": _ellipse((height, width), box)[None],
            }
        response, _ = self._build_result(found, simplify_tolerance)
        elapsed = round((time.perf_counter() - start) * 1000, 2)
        return {**response, "processing_time_ms": elapsed, "visualization_base64": None}

    def _inference_batch_sync(
        self,
        contents: list[bytes],
        text_prompts: list[str | None],
        threshold: float,
        mask_threshold: float,
        simplify_tolerance: float,
        return_visualizations: bool,
    ) -> dict:
        start = time.perf_counter()
        results = []
        for index, (content, prompt) in enumerate(zip(contents, text_prompts)):
            found = self._inference_text_sync(
                content, prompt or "", threshold, mask_threshold, simplify_tolerance, return_visualizations
            )
            del found["processing_time_ms"]
            results.append({"image_index": index, **found})
        elapsed = (time.perf_counter() - start) * 1000
        return {
            "total_images": len(contents),
            "results": results,
            "total_processing_time_ms": round(elapsed, 2),
            "average_time_per_image_ms": round(elapsed / len(contents), 2),
        }
