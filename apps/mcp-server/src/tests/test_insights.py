import pytest

from annotateanu_mcp.filters import ImageFilter

from .conftest import text

LABELS = {
    "Car": "11111111-1111-1111-1111-111111111111",
    "Bus": "22222222-2222-2222-2222-222222222222",
    "Bottle": "33333333-3333-3333-3333-333333333333",
}


def stats(total=100, measured=100, **issues):
    return {
        "total_images": total,
        **{
            f"{part}_{side}": 640
            for part in ("min", "median", "max")
            for side in ("width", "height")
        },
        "aspect_ratio_distribution": [{"bucket": "Square (0.9-1.1)", "count": total}],
        "tag_distribution": [{"name": "night", "count": 7}],
        # What api-core calls classes are the tags of images
        "class_distribution": [{"tag_name": "night", "annotation_count": 7}],
        "quality_status_counts": {
            "pending": 0,
            "processing": 0,
            "completed": measured,
            "failed": 0,
        },
        "quality_averages": {"overall_quality": 0.712} if measured else None,
        "issue_breakdown": {"blur": 0, "duplicate": 0, **issues},
    }


ANALYSIS = {
    "annotated_images": 60,
    "unannotated_images": 40,
    "total_objects": 300,
    "avg_objects_per_image": 3.0,
    "median_objects_per_image": 2,
    "density_histogram": [{"bucket": "0", "count": 40}, {"bucket": "2-5", "count": 60}],
}


def facets(total=100, suggestions=0, **images):
    return {
        "filtered_images": total,
        "images_with_suggestions": suggestions,
        "labels": [
            {"id": label_id, "name": name, "count": images.get(name, 0)}
            for name, label_id in LABELS.items()
        ],
    }


def used(**shapes):
    return [
        {"label_id": label_id, "image_count": 1, "annotation_count": shapes.get(name, 0)}
        for name, label_id in LABELS.items()
    ]


def task(task_id, split=None, archived=False):
    return {"id": task_id, "split": split, "is_archived": archived, "total_images": 50}


def job(job_id, status="approved", labelled=50, archived=False, reason=None):
    return {
        "id": job_id,
        "status": status,
        "total_images": 50,
        "annotated_images": labelled,
        "is_archived": archived,
        "rejection_reason": reason,
    }


@pytest.fixture
def project(fake):
    """A dataset with nothing wrong. Every search finds 10 images, unless a test says otherwise."""
    fake.on("GET", "/projects/1", {"annotation_types": ["detection"]})
    fake.on(
        "GET",
        "/projects/1/labels",
        [{"id": label_id, "name": name, "color": "#000000"} for name, label_id in LABELS.items()],
    )
    fake.on("GET", "/projects/1/analytics/enhanced-dataset-stats", stats())
    fake.on("GET", "/projects/1/analytics/annotation-analysis", ANALYSIS)
    fake.on("GET", "/projects/1/labels/overview", used(Car=100, Bus=100, Bottle=100))
    fake.on("POST", "/projects/1/exports/preview", {"class_counts": {}})
    fake.on("GET", "/projects/1/tasks", [task(1, "train"), task(2, "val")])
    fake.on("GET", "/tasks/.*/jobs", [job(1)])
    fake.on(
        "GET",
        "/projects/1/explore/sidebar",
        lambda request: facets(
            50 if "task_ids" in request.url.params else 100, Car=30, Bus=20, Bottle=10
        ),
    )
    fake.on(
        "GET",
        "/projects/1/explore",
        lambda request: {
            "images": [],
            "total": 100 if request.url.params.get_list("task_ids") == ["1", "2"] else 10,
        },
    )
    return fake


async def problems(connect):
    async with connect() as client:
        result = await client.call_tool("find_problems", {"project_id": 1})
    assert not result.is_error, text(result)
    return {one["problem"]: one for one in result.structured_content["findings"]}, result


async def test_a_dataset_is_described_by_its_labels_not_its_tags(connect, project):
    project.on("GET", "/projects/1/labels/overview", used(Car=280, Bus=20))
    project.on("GET", "/projects/1/explore/sidebar", facets(Car=50, Bus=10, suggestions=4))
    async with connect() as client:
        result = await client.call_tool("describe_dataset", {"project_id": 1})
    found = result.structured_content
    assert found["labels"] == [
        {"name": "Car", "images": 50, "shapes": 280},
        {"name": "Bus", "images": 10, "shapes": 20},
    ]
    assert found["unused_labels"] == ["Bottle"] and found["label_ratio"] == 14
    assert found["tags"] == {"night": 7}
    assert found["images_with_suggestions"] == 4 and found["images_without_objects"] == 40
    assert found["splits"] == {"train": 10, "val": 10, "test": 0, "none": 0}
    assert found["notes"] == []


async def test_an_empty_split_is_not_asked_for_as_no_limit(connect, project):
    project.on("GET", "/projects/1/tasks", [task(1), task(2)])
    async with connect() as client:
        result = await client.call_tool("describe_dataset", {"project_id": 1})
    assert result.structured_content["splits"] == {"train": 0, "val": 0, "test": 0, "none": 100}
    assert not project.sent("GET", "/projects/1/explore")


async def test_a_filter_reaches_every_number(connect, project):
    async with connect() as client:
        result = await client.call_tool(
            "describe_dataset", {"project_id": 1, "filter": {"labels": ["car"], "task_ids": [2]}}
        )
    for path in (
        "analytics/enhanced-dataset-stats",
        "analytics/annotation-analysis",
        "explore/sidebar",
    ):
        params = project.sent("GET", f"/projects/1/{path}")[0].url.params
        assert params["labels"] == LABELS["Car"] and params["task_ids"] == "2"
    # How many shapes a label has is only known for the whole project
    assert {label["shapes"] for label in result.structured_content["labels"]} == {None}
    assert result.structured_content["splits"]["train"] == 0


async def test_quality_that_was_never_computed_is_no_good_news(connect, project):
    project.on("GET", ".*/enhanced-dataset-stats", stats(measured=0))
    async with connect() as client:
        result = await client.call_tool("describe_dataset", {"project_id": 1})
    found = result.structured_content
    assert found["quality"]["not_measured"] == 100 and found["quality"]["average"] is None
    assert "never computed for 100 images" in found["notes"][0]
    _, result = await problems(connect)
    assert any("never computed" in line for line in result.structured_content["not_checked"])


async def test_nothing_is_made_up_about_a_sound_dataset(connect, project):
    found, _ = await problems(connect)
    assert found == {}


async def test_problems_come_with_a_filter_that_finds_them(connect, project):
    project.on("GET", "/projects/1/labels/overview", used(Car=600, Bus=30))
    project.on(
        "GET",
        "/projects/1/explore/sidebar",
        lambda request: (
            facets(15, Car=15)
            if request.url.params.get("task_ids") == "2"
            else facets(300, Car=80, Bus=20, suggestions=3)
        ),
    )
    project.on("GET", ".*/enhanced-dataset-stats", stats(blur=30, duplicate=2))
    project.on("GET", "/tasks/1/jobs", [job(1, labelled=40), job(2, "in_progress", labelled=0)])
    project.on(
        "GET",
        "/tasks/2/jobs",
        [job(3, "completed", labelled=49), job(4, "rejected", reason="Too loose")],
    )
    found, result = await problems(connect)
    filters = {name: one["filter"] for name, one in found.items() if one["filter"]}
    assert filters == {
        "rare_labels": {"labels": ["Bus"]},
        "imbalance": {"labels": ["Bus"]},
        "unlabelled_in_finished_work": {"job_id": 3, "is_annotated": False},
        "returned_job": {"job_id": 4},
        "open_suggestions": {"has_suggestions": True},
        "small_validation_split": {"task_ids": [2]},
        "labels_missing_in_validation": {"task_ids": [1], "labels": ["Bus"]},
        "quality_blur": {"issues": ["blur"]},
        "quality_duplicate": {"issues": ["duplicate"]},
    }
    for one in filters.values():
        ImageFilter.model_validate(one)
    assert (
        found["unused_labels"]["filter"] is None and "Bottle" in found["unused_labels"]["evidence"]
    )
    assert all(found[name]["images"] == 10 for name in filters)
    assert "'Too loose'" in found["returned_job"]["evidence"]
    ranks = [one["severity"] for one in result.structured_content["findings"]]
    assert ranks == sorted(ranks, key=["high", "medium", "low"].index)


async def test_a_finding_without_images_is_dropped(connect, project):
    project.on("GET", "/tasks/.*/jobs", [job(1, labelled=40)])
    project.on(
        "GET",
        "/projects/1/explore",
        lambda request: {"images": [], "total": 0 if "is_annotated" in request.url.params else 100},
    )
    found, _ = await problems(connect)
    assert "unlabelled_in_finished_work" not in found


async def test_tasks_that_are_finished_share_one_finding(connect, project):
    project.on("GET", "/tasks/.*/jobs", [job(1, labelled=40), job(2)])
    found, _ = await problems(connect)
    assert found["unlabelled_in_finished_work"]["filter"] == {
        "task_ids": [1, 2],
        "is_annotated": False,
    }


async def test_the_same_image_in_training_and_validation(connect, project):
    project.on("GET", "/projects/1/explore", {"images": [], "total": 93})
    found, _ = await problems(connect)
    assert "up to 7 are in more than one split" in found["images_in_several_splits"]["evidence"]


async def test_labels_of_whole_images_are_not_called_unused(connect, project):
    project.on("GET", "/projects/1", {"annotation_types": ["classification"]})
    project.on("GET", "/projects/1/labels/overview", used())
    found, result = await problems(connect)
    assert "unused_labels" not in found and "nothing_labelled" not in found
    assert "whole images" in result.structured_content["not_checked"][0]


def picture(*boxes):
    return {
        "width": 1000,
        "height": 500,
        "annotation_summary": {
            "bboxes_truncated": False,
            "bboxes": [
                {
                    "label_id": LABELS[name],
                    "x_min": x,
                    "y_min": y,
                    "x_max": x + size,
                    "y_max": y + size,
                }
                for name, x, y, size in boxes
            ],
        },
    }


async def test_labels_are_compared_by_their_own_shapes(connect, project):
    images = [
        picture(("Car", 0.1, 0.8, 0.02), ("Bus", 0.2, 0.1, 0.5)),
        picture(("Car", 0.5, 0.9, 0.04)),
    ]
    project.on("GET", "/projects/1/explore", {"images": images, "total": 2})
    async with connect() as client:
        result = await client.call_tool("compare_labels", {"project_id": 1, "labels": ["car"]})
    [car] = result.structured_content["labels"]
    assert car["label"] == "Car" and car["shapes"] == 2
    assert car["width"] == 0.03 and car["pixels"] == "30 x 15" and car["small"] == 2
    assert car["top_to_bottom"][0] > 0.8
    # The boxes that come back already include the one around each outline
    asked = project.sent("GET", "/projects/1/explore")
    assert all(request.url.params["include_polygons"] == "false" for request in asked)


async def test_a_large_project_is_sampled_from_end_to_end(connect, project):
    project.on(
        "GET", "/projects/1/explore", {"images": [picture(("Car", 0, 0, 0.1))], "total": 5000}
    )
    async with connect() as client:
        result = await client.call_tool("compare_labels", {"project_id": 1})
    pages = [
        int(r.url.params["page"])
        for r in project.sent("GET", "/projects/1/explore")
        if "page" in r.url.params
    ]
    assert pages == [1, 21, 41, 60, 80, 100]
    assert "6 of 5000 images" in result.structured_content["notes"][0]


async def test_a_running_check_is_followed_and_a_finished_one_summed_up(connect, project):
    running = {"status": "processing", "processed": 40, "total": 100, "failed": 1}
    project.on("POST", "/projects/1/analytics/start-quality-job", {})
    project.on("GET", "/projects/1/analytics/quality-progress", running)
    async with connect() as client:
        result = await client.call_tool("start_quality_check", {"project_id": 1})
        found = result.structured_content
        assert (found["done"], found["total"], found["quality"]) == (40, 100, None)
        assert not project.sent("GET", ".*/enhanced-dataset-stats")
        project.on("GET", ".*/quality-progress", {**running, "status": "completed"})
        project.on("GET", ".*/enhanced-dataset-stats", stats(measured=99, blur=5))
        result = await client.call_tool("get_quality_progress", {"project_id": 1})
    found = result.structured_content
    assert found["quality"]["issues"] == {"blur": 5} and found["quality"]["not_measured"] == 1
    assert "start_quality_check" in found["next"]


async def test_a_label_of_whole_images_is_not_called_unused(connect, project):
    project.on("GET", "/projects/1/labels/overview", used(Car=100, Bus=100, Bottle=0))
    found, _ = await problems(connect)
    assert "Labels that nothing has: Bottle" in found["unused_labels"]["evidence"]
    project.on("POST", "/projects/1/exports/preview", {"class_counts": {"Bottle": 6}})
    found, _ = await problems(connect)
    assert "unused_labels" not in found
    # Bottle may be the second label of an image
    several = {
        "class_counts": {"Car": 1},
        "warnings": ["1 image has several classes and gets the first by name"],
    }
    project.on("POST", "/projects/1/exports/preview", several)
    found, _ = await problems(connect)
    assert "without any box or outline: Bottle" in found["unused_labels"]["evidence"]
    # Not everybody may ask for it
    project.on("POST", "/projects/1/exports/preview", "No", status=403)
    found, _ = await problems(connect)
    assert "without any box or outline: Bottle" in found["unused_labels"]["evidence"]
