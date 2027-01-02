"""Ask a model for named objects on one image and get shapes back, the same way whichever model it is."""

import time
from collections.abc import Mapping
from io import BytesIO

from PIL import Image

from app.helpers.errors import RefusalError
from app.schemas.auto_label import plain
from app.schemas.inference.response import InferenceResponse
from app.schemas.models.base import ModelBase
from app.schemas.prediction import PredictionCreate
from app.services.inference_proxy import InferenceProxyService
from app.services.moondream_proxy import speaks_moondream
from app.services.prediction import is_same_shape
from app.services.vision_llm import speaks_chat

#: As the annotation page asks SAM3
MASK_THRESHOLD = 0.5
SIMPLIFY = 1.5


class UnreadableImageError(RefusalError):
    """The file is missing or no picture."""


def finds_classes(model: ModelBase) -> bool:
    """Whether it finds the classes it was trained on, all in one go, instead of being asked for one thing at a time."""
    return bool(model.capabilities and model.capabilities.supports_auto_detect)


def can_auto_label(model: ModelBase) -> bool:
    """Whether a model can be sent over many images. A vision LLM does not say how sure it is, and each of its answers costs money that nobody counts yet."""
    if speaks_chat(model) or speaks_moondream(model) or not model.capabilities:
        return False
    return finds_classes(model) or bool(model.capabilities.supports_text_prompt)


def look_at_picture(content: bytes) -> tuple[int, int, str]:
    """Width, height and media type."""
    try:
        with Image.open(BytesIO(content)) as img:
            # An MPO is a JPEG with a second photo inside
            media_type = None if img.format == "MPO" else Image.MIME.get(img.format)
            return *img.size, media_type or "image/jpeg"
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        raise UnreadableImageError("The file is not a picture that can be read") from None


def _area(outline: list) -> float:
    pairs = zip(outline, [*outline[1:], outline[0]])
    return abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in pairs)) / 2


def _main_outline(polygons: list) -> list | None:
    """A mask often comes with specks beside the object, so the largest part is the object, as in the web app (`lib/detections.ts`)."""
    outlines = [outline for outline in polygons if len(outline) >= 3]
    return max(outlines, key=_area) if outlines else None


def _shapes(
    answer: InferenceResponse, width: int, height: int, name_of, percent: int
) -> list[dict]:
    """The answer in shares of the image, each shape with its name. Those without a name we asked for, and those the model is less sure of, are left out."""
    found = []
    for i, box in enumerate(answer.boxes):
        confidence = answer.scores[i] if i < len(answer.scores) else None
        name = name_of(i)
        # The bit on top is for shares such as 0.29, which times 100 is a hair below 29
        if name is None or (confidence is not None and confidence * 100 + 1e-6 < percent):
            continue
        outline = None
        if answer.masks:
            outline = _main_outline(answer.masks[i].polygons) if i < len(answer.masks) else None
            if not outline:
                continue
        x_min, y_min, x_max, y_max = box[:4]
        shape = PredictionCreate(
            # Replaced by the caller, who knows which label the name gets
            label_id="00000000-0000-0000-0000-000000000000",
            x_min=x_min / width,
            y_min=y_min / height,
            x_max=x_max / width,
            y_max=y_max / height,
            polygon=[(x / width, y / height) for x, y in outline] if outline else None,
            confidence=None if confidence is None else min(1.0, max(0.0, confidence)),
        )
        if not shape.is_empty:
            found.append({"name": name, **shape.model_dump(exclude={"label_id"})})
    return found


def without_doubles(shapes: list[dict], key: str) -> list[dict]:
    """Two names can find one object. Of shapes with the same `key` that mark the same thing, the surest stays."""
    kept: list[dict] = []
    for shape in sorted(shapes, key=lambda shape: -(shape["confidence"] or 0)):
        if not any(other[key] == shape[key] and is_same_shape(shape, other) for other in kept):
            kept.append(shape)
    return kept


async def find_objects(
    proxy: InferenceProxyService,
    model: ModelBase,
    content: bytes,
    names: list[str],
    percent: int,
    authorization: str | None,
    settings: Mapping,
) -> tuple[list[dict], int]:
    """What the model finds of these names on an upright picture, and how many milliseconds it took. `settings` are those of the project, or of a run, for this model (`ModelSettings`)."""
    width, height, media_type = look_at_picture(content)
    # Many model servers refuse a file that does not say it is a picture
    file = (content, f"image.{media_type.rpartition('/')[2]}", media_type)
    threshold = percent / 100
    begun = time.monotonic()
    shapes: list[dict] = []
    if finds_classes(model):
        asked = {plain(name): name for name in names}
        takes_filter = model.capabilities.supports_class_filter
        answer = await proxy.auto_detect(
            model, *file, threshold, names if takes_filter else None, False
        )
        said = answer.labels or []

        def class_of(i: int) -> str | None:
            if i < len(said):
                return asked.get(plain(str(said[i])))
            # A model that does not name what it finds knows one kind of thing
            return names[0] if not said and len(names) == 1 else None

        shapes = _shapes(answer, width, height, class_of, percent)
    else:
        mask_percent, tolerance = settings.get("mask_percent"), settings.get("tolerance", SIMPLIFY)
        mask_threshold = MASK_THRESHOLD if mask_percent is None else mask_percent / 100
        for name in names:
            answer = await proxy.text_prompt(
                model, *file, name, threshold, mask_threshold, tolerance, False, authorization
            )
            shapes += _shapes(answer, width, height, lambda _i, name=name: name, percent)
    if settings.get("shape") == "bbox":
        shapes = [{**shape, "polygon": None} for shape in shapes]
    return without_doubles(shapes, "name"), round((time.monotonic() - begun) * 1000)
