"""The figures about the objects of a whole project for its overview."""

from collections import Counter
from math import ceil
from uuid import UUID

import numpy as np
from sqlalchemy.ext.asyncio import AsyncConnection

from app.repositories.label_overview import LabelOverviewRepository
from app.repositories.project import LabelRepository
from app.repositories.project_look import sort_in_memory
from app.repositories.project_objects import SOURCES, ProjectObjectsRepository
from app.schemas.project_look import (
    LabelObjects,
    LabelPair,
    ObjectSize,
    ObjectsOnImage,
    ObjectSources,
    ProjectObjects,
)

MOST_STEPS = 10
#: So many images of 100 are in a step with two ends. One image with thousands of objects would otherwise push all others into the first step
MOST_IMAGES = 95
PAIRS = 10
IMAGES_AT_ONCE = 10_000


def steps(counts: dict[int, int]) -> list[ObjectsOnImage]:
    """At most `MOST_STEPS` steps of the same round width for how many images have how many objects. The last one has no end."""
    if not counts:
        return []
    below, usual = 0, 0
    for usual in sorted(counts):
        below += counts[usual]
        if below * 100 >= sum(counts.values()) * MOST_IMAGES:
            break
    widths = (unit * n for unit in (1, 10, 100, 1000, 10_000, 100_000) for n in (1, 2, 5))
    width = next((width for width in widths if width * MOST_STEPS >= usual), usual)
    last = min(MOST_STEPS, ceil(max(counts) / width)) - 1
    images = [0] * (last + 1)
    for number, count in counts.items():
        images[min((number - 1) // width, last)] += count
    return [
        ObjectsOnImage(
            **{"from": n * width + 1}, to=None if n == last else (n + 1) * width, images=count
        )
        for n, count in enumerate(images)
    ]


def pairs(has: np.ndarray, label_ids: list[UUID]) -> list[LabelPair]:
    """The pairs of labels that are on most images together. `has` says for each image, a row, which of the labels are on it."""
    both = np.zeros((len(label_ids),) * 2, dtype=np.int64)
    for start in range(0, len(has), IMAGES_AT_ONCE):
        # Numpy multiplies whole numbers many times slower. These stay small enough to be exact
        some = has[start : start + IMAGES_AT_ONCE].astype(np.float32)
        both += (some.T @ some).astype(np.int64)
    # On how many images each label is with each other one. Half of the table says it all
    both = np.triu(both, 1)
    # The same order each time also where the numbers are equal
    order = np.argsort(-both, axis=None, kind="stable")[:PAIRS]
    return [
        LabelPair(labels=(label_ids[one], label_ids[other]), images=both[one, other])
        for one, other in zip(*np.unravel_index(order, both.shape))
        if both[one, other]
    ]


def _size(sides: list[float] | None) -> ObjectSize | None:
    """A tenth of the objects are smaller than the first, half than the second, a tenth larger than the third."""
    if not sides:
        return None
    low, middle, high = np.percentile(np.array(sides, dtype=float), (10, 50, 90)).round(1).tolist()
    return ObjectSize(low=low, middle=middle, high=high)


async def project_objects(connection: AsyncConnection, project_id: int) -> ProjectObjects:
    labels = await LabelRepository.list_for_project(connection, project_id)
    await LabelOverviewRepository.prepare(connection)
    await sort_in_memory(connection)
    used = await ProjectObjectsRepository.by_label(connection, project_id)
    found = [
        LabelObjects(
            id=label["id"],
            name=label["name"],
            color=label["color"],
            objects=len(used[label["id"]].on) if label["id"] in used else 0,
            size=_size(used[label["id"]].sides) if label["id"] in used else None,
        )
        for label in labels
    ]
    # By name, which decides between pairs that are equally frequent
    label_ids = [label["id"] for label in labels if label["id"] in used]
    on = [np.array(used[id_].on, dtype=np.int64) for id_ in label_ids]
    _, image, counts = np.unique(
        np.concatenate(on or [np.zeros(0, dtype=np.int64)]),
        return_inverse=True,
        return_counts=True,
    )
    has = np.zeros((len(counts), len(label_ids)), dtype=bool)
    has[image, np.repeat(np.arange(len(on)), [len(images) for images in on])] = True
    return ProjectObjects(
        # The labels come by name, which stays the order of those with equally many
        labels=sorted(found, key=lambda label: -label.objects),
        by_source=ObjectSources(
            **{source: sum(getattr(use, source) for use in used.values()) for source in SOURCES}
        ),
        per_image=steps(Counter(counts.tolist())),
        pairs=pairs(has, label_ids),
    )
