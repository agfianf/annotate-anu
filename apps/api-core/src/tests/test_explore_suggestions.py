"""Explore finds, counts and draws what models suggest, apart from the labels."""

import uuid

import pytest
from sqlalchemy.ext.asyncio import create_async_engine

from app.models.data_management import project_images, shared_images
from app.models.prediction import prediction_runs, predictions
from app.repositories.project_image import ProjectImageRepository
from app.schemas.export import FilterSnapshot
from app.services.export import describe_filter_scope, query_export_images
from tests.router_support import SQUARE, World, http_client, recorded_statements


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


class Gallery:
    """A project with four pictures: `both` is in a job of each of two tasks, `decided` had its suggestions decided on, `plain` never had one, and `pool` is in no job."""

    def __init__(self, client, db_engine):
        self.client, self.world = client, World(db_engine)
        self.team = self.world.team()
        self.project_id = self.team["project"]["id"]
        self.label = self.world.label(self.team["project"], color="#123456")
        self.tasks = [self.world.task(self.team["project"]) for _ in range(2)]
        self.jobs = [self.world.job(task) for task in self.tasks]
        self.run = self.new_run(self.project_id)
        self.shared = {name: self.picture() for name in ("both", "decided", "plain", "pool")}
        self.in_first = {
            name: self.world.image(
                self.jobs[0], sequence_number=number, shared_image_id=self.shared[name]
            )
            for number, name in enumerate(("both", "decided", "plain"))
        }
        self.in_second = self.world.image(
            self.jobs[1], sequence_number=0, shared_image_id=self.shared["both"]
        )

    def new_run(self, project_id):
        return self.world.insert(
            prediction_runs, project_id=project_id, model_id="sam3", model_name="SAM3"
        )

    def picture(self):
        name = f"{uuid.uuid4().hex}.jpg"
        shared = self.world.insert(
            shared_images, file_path=name, filename=name, width=100, height=80
        )
        self.world.insert(project_images, project_id=self.project_id, shared_image_id=shared["id"])
        return shared["id"]

    def suggest(self, image, run=None, **values):
        box = {"x_min": 0.1, "y_min": 0.1, "x_max": 0.4, "y_max": 0.4}
        return self.world.insert(
            predictions,
            **{
                "run_id": (run or self.run)["id"],
                "image_id": image["id"],
                "label_id": self.label["id"],
                "confidence": 0.9,
                **box,
                **values,
            },
        )

    async def get(self, path, **params):
        answer = await self.client.get(
            f"/api/v1/projects/{self.project_id}/{path}",
            params=params,
            headers=self.team["annotator"]["headers"],
        )
        assert answer.is_success, answer.text
        return answer.json()["data"]

    async def explore(self, **params):
        """The page, and its images by the name they have here."""
        page = await self.get("explore", **params)
        names = {str(image_id): name for name, image_id in self.shared.items()}
        return page, {names[image["id"]]: image for image in page["images"]}

    async def found(self, **params) -> set[str]:
        page, shown = await self.explore(**params)
        assert page["total"] == len(shown)
        return set(shown)


@pytest.fixture
def gallery(client, db_engine):
    return Gallery(client, db_engine)


async def test_the_filter_finds_images_with_open_suggestions(gallery):
    everything = set(gallery.shared)
    assert await gallery.found(has_suggestions=True) == set()
    assert await gallery.found(has_suggestions=False) == everything

    gallery.suggest(gallery.in_first["both"])
    gallery.suggest(gallery.in_first["both"])
    for state in ("accepted", "corrected", "rejected"):
        gallery.suggest(gallery.in_first["decided"], state=state)

    assert await gallery.found() == everything
    assert await gallery.found(has_suggestions=True) == {"both"}
    assert await gallery.found(has_suggestions=False) == everything - {"both"}
    page, _ = await gallery.explore(has_suggestions=False)
    assert page["filters_applied"] == {"has_suggestions": False}


async def test_a_task_or_job_counts_only_its_own_suggestions(gallery):
    """`both` is in two tasks, and the model ran in the first only."""
    gallery.suggest(gallery.in_first["both"])
    first, second = gallery.tasks
    for place, expected in (
        ({"task_ids": first["id"]}, {"both"}),
        ({"job_id": gallery.jobs[0]["id"]}, {"both"}),
        ({"task_ids": second["id"]}, set()),
        ({"job_id": gallery.jobs[1]["id"]}, set()),
        ({"task_ids": [first["id"], second["id"]]}, {"both"}),
    ):
        assert await gallery.found(has_suggestions=True, **place) == expected
        sidebar = await gallery.get("explore/sidebar", **place)
        assert sidebar["images_with_suggestions"] == len(expected)
        assert sidebar["has_suggestions"] is True
    assert await gallery.found(has_suggestions=False, task_ids=second["id"]) == {"both"}


async def test_another_project_does_not_show_through(gallery):
    """The same picture, with a suggestion made in a project of its own."""
    other = gallery.world.team()["project"]
    job = gallery.world.job(gallery.world.task(other))
    image = gallery.world.image(job, sequence_number=0, shared_image_id=gallery.shared["plain"])
    label = gallery.world.label(other)
    gallery.suggest(image, gallery.new_run(other["id"]), label_id=label["id"])

    assert await gallery.found(has_suggestions=True) == set()
    _, shown = await gallery.explore()
    assert shown["plain"]["annotation_summary"]["suggestions"] is None
    sidebar = await gallery.get("explore/sidebar")
    assert (sidebar["images_with_suggestions"], sidebar["has_suggestions"]) == (0, False)


async def test_the_sidebar_counts_the_images_found(gallery):
    gallery.suggest(gallery.in_first["both"])
    gallery.suggest(gallery.in_second)
    gallery.suggest(gallery.in_first["plain"])
    gallery.suggest(gallery.in_first["decided"], state="rejected")

    async def counts(**filters):
        sidebar = await gallery.get("explore/sidebar", **filters)
        return sidebar["images_with_suggestions"], sidebar["has_suggestions"]

    assert await counts() == (2, True)
    assert await counts(has_suggestions=True) == (2, True)
    assert await counts(image_uids=str(gallery.shared["plain"])) == (1, True)
    # Nothing found, but the project still has some, so the row must stay
    assert await counts(search="no such name") == (0, True)


async def test_suggestions_and_labels_are_counted_and_drawn_apart(gallery):
    image = gallery.in_first["both"]
    gallery.world.box(image, gallery.label)
    gallery.suggest(image, confidence=0.4)
    gallery.suggest(image, polygon=SQUARE)
    gallery.suggest(gallery.in_first["plain"])

    _, shown = await gallery.explore()
    summary = shown["both"]["annotation_summary"]
    assert (summary["detection_count"], summary["segmentation_count"]) == (1, 0)
    assert len(summary["bboxes"]) == 1 and not summary["polygons"]
    suggested = summary["suggestions"]
    assert (suggested["count"], suggested["truncated"]) == (2, False)
    assert suggested["polygons"][0]["points"] == SQUARE
    [box] = suggested["bboxes"]
    assert (box["x_min"], box["confidence"], box["label_color"]) == (0.1, 0.4, "#123456")

    only_suggested = shown["plain"]["annotation_summary"]
    assert (only_suggested["detection_count"], only_suggested["bboxes"]) == (0, None)
    assert only_suggested["suggestions"]["count"] == 1
    assert shown["decided"]["annotation_summary"]["suggestions"] is None

    # What counts labels does not see them
    assert await gallery.found(is_annotated=True) == {"both"}
    assert await gallery.found(object_count_min=2) == set()
    labels = (await gallery.get("explore/sidebar"))["labels"]
    assert [label["count"] for label in labels] == [1]


async def test_shapes_follow_what_is_asked_for_and_the_limits(gallery):
    image = gallery.in_first["both"]
    for confidence in (0.2, None, 0.8):
        gallery.suggest(image, confidence=confidence)
    gallery.suggest(image, polygon=SQUARE, confidence=0.5)

    async def suggested(**params):
        _, shown = await gallery.explore(**params)
        found = shown["both"]["annotation_summary"]["suggestions"]
        assert found["count"] == 4
        boxes = [box["confidence"] for box in found["bboxes"]]
        return boxes, len(found["polygons"]), found["truncated"]

    assert await suggested() == ([0.8, 0.2, None], 1, False)
    # The most confident ones stay
    assert await suggested(max_bboxes_per_image=2) == ([0.8, 0.2], 1, True)
    assert await suggested(max_bboxes_per_image=3) == ([0.8, 0.2, None], 1, False)
    assert await suggested(include_bboxes=False) == ([], 1, False)
    # Without outlines a suggested one is shown as its box
    assert await suggested(include_polygons=False) == ([0.8, 0.5, 0.2, None], 0, False)
    assert await suggested(include_bboxes=False, include_polygons=False) == ([], 0, False)


async def test_a_page_takes_as_many_statements_for_four_images_as_for_one(gallery):
    for image in (*gallery.in_first.values(), gallery.in_second):
        gallery.suggest(image)

    async def statements(**params):
        with recorded_statements() as recorded:
            await gallery.explore(**params)
        return [text for text in recorded if "predictions" in text]

    one = await statements(image_uids=str(gallery.shared["both"]))
    assert len(await statements()) == len(one) == 2


async def test_the_filter_reaches_exports_and_bulk_tags(gallery, db_engine):
    gallery.suggest(gallery.in_first["both"])
    filters = FilterSnapshot(has_suggestions=True)
    assert describe_filter_scope(filters.model_dump(mode="json")) == ["has_suggestions"]

    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    try:
        async with engine.connect() as connection:
            exported = await query_export_images(
                connection, gallery.project_id, filters.model_dump(mode="json")
            )
            resolved = await ProjectImageRepository.resolve_filtered_image_ids(
                connection, gallery.project_id, filters
            )
    finally:
        await engine.dispose()
    assert [row["id"] for row in exported] == list(resolved) == [gallery.shared["both"]]
