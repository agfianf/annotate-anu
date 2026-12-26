"""Positions. The API and the agent use shares of the picture, from 0 to 1 with the origin at the top left; models answer in pixels."""

from collections.abc import Iterable, Sequence
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field, model_validator

Share = Annotated[float, Field(ge=0, le=1)]


def clamp(share: float) -> float:
    return max(0.0, min(1.0, share))


class Box(BaseModel):
    """A box, as shares of the picture from 0 to 1. The origin is the top left corner."""

    model_config = ConfigDict(extra="forbid")

    x_min: Share
    y_min: Share
    x_max: Share
    y_max: Share

    @model_validator(mode="after")
    def _has_an_area(self) -> "Box":
        if self.x_max <= self.x_min or self.y_max <= self.y_min:
            raise ValueError("x_max and y_max have to be larger than x_min and y_min")
        return self

    def pixels(self, width: int, height: int) -> tuple[float, float, float, float]:
        return self.x_min * width, self.y_min * height, self.x_max * width, self.y_max * height


def outline_area(points: Sequence[Sequence[float]]) -> float:
    pairs = zip(points, [*points[1:], points[0]], strict=True)
    return abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in pairs)) / 2


def model_shapes(answer: dict[str, Any], width: int, height: int) -> Iterable[dict[str, Any]]:
    """What a model found, as prediction items without a label.

    SAM3 and the models of the registry answer alike: `boxes`, `scores` and `masks` side by side, in pixels. An object in several pieces keeps its largest outline, because a suggestion holds one.
    """
    boxes = answer.get("boxes") or []
    scores = answer.get("scores") or []
    masks = answer.get("masks") or []
    for index in range(max(len(boxes), len(masks))):
        score = scores[index] if index < len(scores) else None
        item: dict[str, Any] = {"confidence": None if score is None else clamp(score)}
        outlines = masks[index].get("polygons") if index < len(masks) and masks[index] else None
        outlines = [outline for outline in outlines or [] if len(outline) >= 3]
        if outlines:
            largest = max(outlines, key=outline_area)
            item["polygon"] = [[clamp(x / width), clamp(y / height)] for x, y in largest]
        elif index < len(boxes):
            x1, y1, x2, y2 = boxes[index]
            corners = (x1 / width, y1 / height, x2 / width, y2 / height)
            item |= dict(
                zip(("x_min", "y_min", "x_max", "y_max"), map(clamp, corners), strict=True)
            )
        else:
            continue
        yield item


def box_of(shape: dict[str, Any]) -> tuple[float, float, float, float]:
    """The box of anything with a `polygon` or with corners."""
    if polygon := shape.get("polygon"):
        xs, ys = zip(*polygon, strict=True)
        return min(xs), min(ys), max(xs), max(ys)
    return shape["x_min"], shape["y_min"], shape["x_max"], shape["y_max"]
