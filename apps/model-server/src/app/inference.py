"""Runs Ultralytics predictions and shapes them into the BYOM flat_arrays contract."""

import base64
import io
import time

import numpy as np
from PIL import Image, ImageOps

from app.registry import LoadedModel

# Ultralytics changes these defaults between releases (8.4.241 moved iou to 0.5, max_det to 1000 and retina_masks to True), which changes what a registered model returns. Pinned so an upgrade cannot.
PREDICT_OPTIONS = {"iou": 0.7, "max_det": 300, "retina_masks": False}


def _open_upright(image_bytes: bytes) -> Image.Image:
    """The picture as a browser shows it. Phones store photos on their side with a note how to turn them, and positions have to refer to what the annotator sees."""
    image = Image.open(io.BytesIO(image_bytes))
    ImageOps.exif_transpose(image, in_place=True)
    return image.convert("RGB")


def _polygon_area(points: list[list[float]]) -> float:
    """Shoelace area over [[x, y], ...] point pairs."""
    n = len(points)
    if n < 3:
        return 0.0
    total = sum(points[i][0] * points[(i + 1) % n][1] - points[(i + 1) % n][0] * points[i][1] for i in range(n))
    return abs(total) / 2


def _mask(points: list[list[float]]) -> dict:
    """One outline as a mask. An object too small for one keeps its place without any: masks, boxes and labels belong together by their position."""
    if len(points) < 3:
        return {"polygons": [], "area": 0.0}
    return {"polygons": [points], "area": _polygon_area(points)}


def run(
    loaded: LoadedModel,
    image_bytes: bytes,
    threshold: float,
    class_filter: list[str] | None,
    return_visualization: bool,
) -> dict:
    image = _open_upright(image_bytes)

    classes = None
    if class_filter:
        wanted = {c.lower() for c in class_filter}
        classes = [i for i, n in enumerate(loaded.class_names) if n.lower() in wanted]
        if not classes:
            return {
                "num_objects": 0,
                "boxes": [],
                "scores": [],
                "masks": [],
                "labels": [],
                "processing_time_ms": 0.0,
                "visualization_base64": None,
            }

    # Pass the PIL image, not an array: Ultralytics reads arrays as BGR, so an RGB array reaches the model with red and blue swapped.
    start = time.perf_counter()
    results = loaded.model.predict(source=image, conf=threshold, classes=classes, verbose=False, **PREDICT_OPTIONS)
    elapsed_ms = (time.perf_counter() - start) * 1000

    result = results[0]
    boxes: list[list[float]] = []
    scores: list[float] = []
    labels: list[str] = []

    if result.boxes is not None and len(result.boxes) > 0:
        boxes = [[float(v) for v in b] for b in result.boxes.xyxy.cpu().tolist()]
        scores = [float(c) for c in result.boxes.conf.cpu().tolist()]
        labels = [loaded.class_names[int(c)] for c in result.boxes.cls.cpu().tolist()]

    masks: list[dict] = []
    if getattr(result, "masks", None) is not None:
        # api-core expects [[x, y], ...] pairs, not a flat coordinate array
        masks = [_mask([[float(x), float(y)] for x, y in polygon.tolist()]) for polygon in result.masks.xy]

    # Turned boxes come apart from the upright ones. Each is returned as the upright box around it, and as an outline that keeps the angle.
    turned = getattr(result, "obb", None)
    if turned is not None and len(turned) > 0:
        boxes = [[float(v) for v in b] for b in turned.xyxy.cpu().tolist()]
        scores = [float(c) for c in turned.conf.cpu().tolist()]
        labels = [loaded.class_names[int(c)] for c in turned.cls.cpu().tolist()]
        masks = [_mask([[float(x), float(y)] for x, y in corners]) for corners in turned.xyxyxyxy.cpu().tolist()]

    visualization = None
    if return_visualization:
        plotted = result.plot()[:, :, ::-1]
        buffer = io.BytesIO()
        Image.fromarray(plotted).save(buffer, format="JPEG", quality=85)
        visualization = base64.b64encode(buffer.getvalue()).decode("utf-8")

    return {
        "num_objects": len(boxes),
        "boxes": boxes,
        "scores": scores,
        "masks": masks,
        "labels": labels,
        "processing_time_ms": round(elapsed_ms, 2),
        "visualization_base64": visualization,
    }


def classify(loaded: LoadedModel, image_bytes: bytes, top_k: int) -> dict:
    image = _open_upright(image_bytes)

    start = time.perf_counter()
    result = loaded.model.predict(source=image, verbose=False)[0]
    elapsed_ms = (time.perf_counter() - start) * 1000

    if getattr(result, "probs", None) is None:
        raise ValueError(f"Model '{loaded.name}' is a {loaded.task} model, not a classifier")

    probs = result.probs.data.cpu().numpy()
    top = np.argsort(probs)[::-1][:top_k]
    predictions = [{"label": loaded.class_names[int(i)], "confidence": float(probs[int(i)])} for i in top]
    return {
        "predictions": predictions,
        "processing_time_ms": round(elapsed_ms, 2),
    }
