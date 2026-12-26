"""The `labels` filter: images with a box or an outline of a label, in the gallery, the sidebar and the export."""

from uuid import uuid4

import pytest
from pydantic import ValidationError
from sqlalchemy import insert

from app.models.annotation import detections, segmentations
from app.models.image import images
from app.models.job import jobs
from app.models.project import labels
from app.models.task import tasks
from app.schemas.export import FilterSnapshot
from app.schemas.image_filters import ImageFilterParams
from app.services.export import count_export_images, describe_filter_scope, query_export_images
from app.services.project_image import sidebar
from tests.test_explore_filters import explore_ids, gallery, names  # noqa: F401

OUTLINE = [[0.1, 0.1], [0.5, 0.1], [0.5, 0.5]]


@pytest.fixture
async def labelled(gallery):  # noqa: F811 - imported pytest fixture
    """A second task in which `dup_b` has a doubtful box of `bus` and two sure ones, `dup_c` an outline of it without a confidence, and `zeta` a box of `car`."""
    conn = gallery["conn"]

    async def add(table, **values):
        return (
            await conn.execute(insert(table).values(**values).returning(table.c.id))
        ).scalar_one()

    project_id = gallery["project_id"]
    bus = await add(labels, project_id=project_id, name="bus")
    car = await add(labels, project_id=project_id, name="car")
    task = await add(tasks, name="second", project_id=project_id)
    job = await add(jobs, task_id=task, sequence_number=1)

    async def frame(key, sequence):
        return await add(
            images,
            job_id=job,
            filename=key,
            s3_key=key,
            width=100,
            height=100,
            sequence_number=sequence,
            shared_image_id=gallery["pool"][key],
        )

    async def box(image, label, confidence):
        corners = {"x_min": 0.1, "y_min": 0.1, "x_max": 0.5, "y_max": 0.5}
        await add(detections, image_id=image, label_id=label, confidence=confidence, **corners)

    dup_b = await frame("dup_b", 0)
    for confidence in (0.3, 0.9, 0.95):
        await box(dup_b, bus, confidence)
    await add(
        segmentations,
        image_id=await frame("dup_c", 1),
        label_id=bus,
        polygon=OUTLINE,
        confidence=None,
    )
    await box(await frame("zeta", 2), car, 0.6)
    return gallery | {"bus": bus, "car": car, "second_task": task, "second_job": job}


async def found(data, *conditions, **filters) -> set[str]:
    return names(data, await explore_ids(data, ImageFilterParams(labels=conditions, **filters)))


async def counts(data, **filters) -> dict[str, int]:
    answer = await sidebar(data["conn"], data["project_id"], ImageFilterParams(**filters))
    return {label.name: label.count for label in answer.labels}


async def test_a_label_finds_the_images_with_a_box_or_an_outline_of_it(labelled):
    bus, car = labelled["bus"], labelled["car"]
    assert await found(labelled, str(bus)) == {"dup_b", "dup_c"}
    assert await found(labelled, str(bus), str(car)) == {"dup_b", "dup_c", "zeta"}
    assert await found(labelled, str(uuid4())) == set()


async def test_a_range_looks_at_the_shapes_of_that_label_only(labelled):
    bus, car = labelled["bus"], labelled["car"]
    # What a person drew has no confidence and counts as sure
    assert await found(labelled, f"{bus}:0.8:1") == {"dup_b", "dup_c"}
    assert await found(labelled, f"{bus}:0:0.4") == {"dup_b"}
    assert await found(labelled, f"{bus}:0.5:0.7") == set()
    assert await found(labelled, f"{bus}:0:0.4", str(car)) == {"dup_b", "zeta"}


async def test_the_shapes_are_looked_for_in_the_chosen_job_or_tasks(labelled):
    bus = str(labelled["bus"])
    both = {"dup_b", "dup_c"}
    assert await found(labelled, bus, task_ids=[labelled["second_task"]]) == both
    assert await found(labelled, bus, job_id=labelled["second_job"]) == both
    assert await found(labelled, bus, task_ids=[labelled["task_id"]]) == set()

    # `dup_b` is in the first job too, but without a bus there
    await labelled["conn"].execute(
        insert(images).values(
            job_id=labelled["job_id"],
            filename="dup_b",
            s3_key="dup_b",
            width=100,
            height=100,
            sequence_number=9,
            shared_image_id=labelled["pool"]["dup_b"],
        )
    )
    assert await found(labelled, bus, job_id=labelled["job_id"]) == set()
    assert (await counts(labelled, job_id=labelled["job_id"]))["bus"] == 0


async def test_each_label_counts_the_images_that_choosing_it_would_show(labelled):
    assert await counts(labelled) == {"bus": 2, "car": 1, "label": 1}
    assert await counts(labelled, search="zeta") == {"bus": 0, "car": 1, "label": 0}
    assert await counts(labelled, labels=[str(labelled["bus"])]) == {"bus": 2, "car": 0, "label": 0}
    in_first_task = await counts(labelled, task_ids=[labelled["task_id"]])
    assert in_first_task == {"bus": 0, "car": 0, "label": 1}


async def test_the_export_covers_the_images_on_screen(labelled):
    snapshot = FilterSnapshot(labels=[f"{labelled['bus']}:0:0.4"])
    conn, project_id = labelled["conn"], labelled["project_id"]
    # An export stores its filter as JSON and reads it back when it runs
    stored = snapshot.model_dump(mode="json")

    rows = await query_export_images(conn, project_id, stored)

    assert names(labelled, {row["id"] for row in rows}) == {"dup_b"}
    assert await count_export_images(conn, project_id, stored) == 1
    assert describe_filter_scope(stored) == ["labels"]


@pytest.mark.parametrize(
    "text",
    ["bus", ""]
    + [f"00000000-0000-4000-8000-000000000000:{rest}" for rest in ("0.5", "0.5:2", "a:b")],
)
def test_a_condition_that_cannot_be_read_is_refused(text):
    with pytest.raises(ValidationError, match="Give a label id"):
        ImageFilterParams(labels=[text])
