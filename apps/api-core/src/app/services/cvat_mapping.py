"""What the parts of a CVAT project become here. Only values in and out, no database."""

import math
import re

from app.models.job import jobs
from app.services.job_status import ASSIGNED, COMPLETED, IN_PROGRESS, PENDING, REVIEW

NAME_LENGTH = jobs.metadata.tables["projects"].c.name.type.length
SPLITS = {"train": "train", "validation": "val", "val": "val", "test": "test"}
ATTRIBUTE_TYPES = {"select": "select", "radio": "select", "checkbox": "boolean", "number": "number"}

#: For labels without a colour in CVAT
COLORS = ("#3B82F6", "#EF4444", "#F59E0B", "#8B5CF6", "#EC4899", "#14B8A6", "#6366F1", "#F97316")


class NotImportedError(Exception):
    """A shape that has no place here. Its text is the reason."""


def slug(project_id: int, name: str) -> str:
    """Starts with the number in CVAT, by which a later run knows the project."""
    words = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return f"cvat-{project_id}-{words}"[:200].rstrip("-")


def label(row: dict, attributes: list[dict], position: int) -> dict:
    color = row["color"] or ""
    return {
        "name": row["name"][:NAME_LENGTH],
        "color": color.upper()
        if re.fullmatch(r"#[0-9A-Fa-f]{6}", color)
        else COLORS[position % len(COLORS)],
        "attributes_schema": [attribute(spec) for spec in attributes] or None,
    }


def attribute(spec: dict) -> dict:
    kind = ATTRIBUTE_TYPES.get(spec["input_type"], "text")
    values = [value.strip() for value in (spec["values"] or "").splitlines() if value.strip()]
    found = {"id": f"cvat-{spec['id']}", "name": spec["name"], "type": kind}
    if spec["default_value"]:
        found["defaultValue"] = attribute_value(kind, spec["default_value"])
    if kind == "select":
        found["options"] = values
    elif kind == "number":
        # CVAT lists the smallest value, the largest and the step
        limits = [attribute_value("number", value) for value in values[:2]]
        if len(limits) == 2 and not any(isinstance(limit, str) for limit in limits):
            found["min"], found["max"] = limits
    return found


def attribute_value(kind: str, value: str) -> str | float | bool:
    """The value in the type of its attribute. One that does not fit stays the text it is."""
    if kind == "boolean" and value.lower() in ("true", "false"):
        return value.lower() == "true"
    if kind == "number":
        try:
            number = float(value)
        except ValueError:
            return value
        if math.isfinite(number):
            return int(number) if number.is_integer() else number
    return value


def attributes(shape: dict, specs: dict[int, dict]) -> tuple[dict, int]:
    """The attributes of a shape, and how many of them are defaults.

    CVAT stores nothing for an attribute that was added to the label later, and shows and exports its default value. So does this.
    """
    found = {
        specs[int(spec_id)]["name"]: attribute_value(specs[int(spec_id)]["type"], value)
        for spec_id, value in shape["attributes"].items()
        if value is not None and int(spec_id) in specs
    }
    extra = {
        "occluded": bool(shape["occluded"]),
        "cvat_group": shape["group"],
        "cvat_z_order": shape["z_order"],
    }
    defaults = {
        spec["name"]: spec["defaultValue"]
        for spec in specs.values()
        if spec["name"] not in found and "defaultValue" in spec
    }
    # An attribute of the label goes before a mark of the same name
    marks = {name: value for name, value in extra.items() if value}
    return marks | defaults | found, len(defaults)


def job_status(status: str, assigned: bool, has_labels: bool) -> str:
    """Finished work becomes completed and not approved, because an approved job is closed for changes."""
    if status == "completed":
        return COMPLETED
    if status == "validation":
        return REVIEW
    if has_labels:
        return IN_PROGRESS
    return ASSIGNED if assigned else PENDING


def task_status(statuses: list[str]) -> str:
    if statuses and set(statuses) == {COMPLETED}:
        return COMPLETED
    return PENDING if set(statuses) <= {PENDING, ASSIGNED} else IN_PROGRESS


#: Where a point of the stored picture is once the picture is shown upright, by EXIF orientation
UPRIGHT = {
    1: lambda x, y: (x, y),
    2: lambda x, y: (1 - x, y),
    3: lambda x, y: (1 - x, 1 - y),
    4: lambda x, y: (x, 1 - y),
    5: lambda x, y: (y, x),
    6: lambda x, y: (1 - y, x),
    7: lambda x, y: (1 - y, 1 - x),
    8: lambda x, y: (y, 1 - x),
}


def points(
    shape: dict, width: int, height: int, orientation: int = 1
) -> tuple[list[tuple[float, float]], bool]:
    """Points as shares of the upright image, and whether one was outside of it and moved to the edge. Width and height are those of the picture that was labelled."""
    try:
        numbers = [float(number) for number in shape["points"].split(",")]
    except ValueError:
        raise NotImportedError("unreadable points") from None
    if len(numbers) % 2 or not all(map(math.isfinite, numbers)) or width <= 0 or height <= 0:
        raise NotImportedError("unreadable points")
    shares = [(x / width, y / height) for x, y in zip(numbers[::2], numbers[1::2])]
    inside = [(min(max(x, 0.0), 1.0), min(max(y, 0.0), 1.0)) for x, y in shares]
    turn = UPRIGHT[orientation]
    return [turn(x, y) for x, y in inside], inside != shares


def box(corners: list[tuple[float, float]]) -> tuple[float, float, float, float]:
    """Left, top, right, bottom."""
    if len(corners) != 2:
        raise NotImportedError("a rectangle without two corners")
    return _around(corners)


def outline(corners: list[tuple[float, float]]) -> tuple[tuple[float, float, float, float], float]:
    """The box around a polygon and its area."""
    if len(corners) < 3:
        raise NotImportedError("a polygon with fewer than three points")
    around = _around(corners)
    pairs = zip(corners, [*corners[1:], corners[0]])
    return around, abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in pairs)) / 2


def _around(corners: list[tuple[float, float]]) -> tuple[float, float, float, float]:
    xs, ys = zip(*corners)
    left, top, right, bottom = min(xs), min(ys), max(xs), max(ys)
    if right <= left or bottom <= top:
        raise NotImportedError("no area inside the image")
    return left, top, right, bottom
