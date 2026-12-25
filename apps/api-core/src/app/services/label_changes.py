"""What happened to the labels of one image between two versions."""

import json
from collections import Counter, defaultdict

from app.repositories.dataset_version import NOT_COMPARED

#: relabelled: got another label. moved: another outline or box. details: other attributes or another rotation
KINDS = ("relabelled", "added", "removed", "moved", "details")

#: Two shapes that share this much of their area are the same object with a corrected shape
SAME_OBJECT = 0.5
#: With another label on top, it takes more to say so
SAME_PLACE = 0.8
#: Above this many comparisons on one image, shapes are only matched by their id
MOST_PAIRS = 250_000


def _essence(shape: dict) -> str:
    kept = {key: value for key, value in shape.items() if key not in NOT_COMPARED}
    return json.dumps(kept, sort_keys=True)


def _overlap(one: list, other: list) -> float:
    """Shared area of two boxes, as a share of what they cover together."""
    width = min(one[2], other[2]) - max(one[0], other[0])
    height = min(one[3], other[3]) - max(one[1], other[1])
    if width <= 0 or height <= 0:
        return 0.0
    shared = width * height
    both = (one[2] - one[0]) * (one[3] - one[1]) + (other[2] - other[0]) * (other[3] - other[1])
    return shared / (both - shared)


def _has_box(shape: dict) -> bool:
    return bool(shape.get("box")) and None not in shape["box"]


def _kind(before: dict, after: dict) -> str:
    if before["label"] != after["label"]:
        return "relabelled"
    for part in ("kind", "polygon", "box"):
        if before.get(part) != after.get(part):
            return "moved"
    return "details"


def label_changes(before: list[dict], after: list[dict]) -> list[dict]:
    """Every label that differs, as its kind with the shape before and after. Labels that nobody touched are left out.

    An image can come from another job than in the version before, where the same car has another id. So shapes that are equal belong together first, then those with the same id, and what is left by where it lies.
    """
    equal = Counter(_essence(shape) for shape in before) & Counter(
        _essence(shape) for shape in after
    )

    def without_equal(shapes: list[dict]) -> list[dict]:
        left = Counter(equal)
        rest = []
        for shape in shapes:
            key = _essence(shape)
            if left[key]:
                left[key] -= 1
            else:
                rest.append(shape)
        return rest

    old, new = without_equal(before), without_equal(after)
    changes = []

    def pair(one: dict, other: dict) -> None:
        old.remove(one)
        new.remove(other)
        changes.append({"kind": _kind(one, other), "before": one, "after": other})

    by_id = {shape["id"]: shape for shape in new}
    for shape in list(old):
        if (other := by_id.get(shape["id"])) and (shape["kind"] == "tag") == (
            other["kind"] == "tag"
        ):
            pair(shape, other)

    if len(old) * len(new) <= MOST_PAIRS:
        near = []
        for i, one in enumerate(old):
            for j, other in enumerate(new):
                if not _has_box(one) or not _has_box(other):
                    continue
                share = _overlap(one["box"], other["box"])
                if share >= (SAME_OBJECT if one["label"] == other["label"] else SAME_PLACE):
                    near.append((one["label"] != other["label"], -share, i, j, one, other))
        used: dict[str, set] = defaultdict(set)
        for _, _, i, j, one, other in sorted(near, key=lambda found: found[:4]):
            if i not in used["old"] and j not in used["new"]:
                used["old"].add(i)
                used["new"].add(j)
                pair(one, other)

    changes += [{"kind": "removed", "before": shape, "after": None} for shape in old]
    changes += [{"kind": "added", "before": None, "after": shape} for shape in new]
    return changes


def count_kinds(changes: list[dict]) -> dict[str, int]:
    found = Counter(change["kind"] for change in changes)
    return {kind: found[kind] for kind in KINDS if found[kind]}
