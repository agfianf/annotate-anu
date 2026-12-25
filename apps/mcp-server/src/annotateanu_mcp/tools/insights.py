"""What is in a dataset, and what would hurt a model trained on it."""

import asyncio
from statistics import median, quantiles
from typing import Annotated, Any, Literal

from anyio import CapacityLimiter
from pydantic import BaseModel, Field

from ..client import Api
from ..filters import ImageFilter
from ..lookups import project_labels, whole_image_use
from ..pictures import AT_ONCE
from ..toolkit import ApiDep, Toolset

toolset = Toolset("insights")

ProjectId = Annotated[int, Field(description="From list_projects", ge=1)]

#: From how many boxes and outlines on a label is not called rare.
FEW_SHAPES = 50
#: How many times more than the rarest label the most used one may have.
IMBALANCE = 10
#: The least share of the images with a split that should be for validation.
SMALL_SHARE = 0.1
#: Fewer images than this make a poor split however small the dataset is.
FEW_IMAGES = 20
#: Share of the measured images from which a picture problem is more than a detail.
MANY_IMAGES = 0.1
#: The newest tasks whose jobs are looked at.
MAX_TASKS = 200
#: Findings about single jobs, for each kind of problem.
MAX_JOBS = 5
#: Labels listed one by one.
MAX_LABELS = 40

# As in `image_quality_service.py` of api-core, which does not tell them
ISSUES = {
    "blur": "blurred (sharpness under 0.15 of 1)",
    "low_brightness": "too dark (brightness under 0.15 of 1)",
    "high_brightness": "too bright (brightness over 0.85 of 1)",
    "low_contrast": "low in contrast (under 0.15 of 1)",
    "duplicate": "nearly the same as another image (over 90% alike)",
}
FINISHED = ("completed", "review", "curate", "approved")
SPLITS = ("train", "val", "test")


async def _count(api: Api, project_id: int, images: ImageFilter | dict[str, Any]) -> int:
    """How many images search_images finds with this filter."""
    query = await images.params(api, project_id) if isinstance(images, ImageFilter) else images
    found = await api.get(
        f"/projects/{project_id}/explore",
        **query,
        page_size=1,
        include_bboxes=False,
        include_polygons=False,
    )
    return found["total"]


class Range(BaseModel):
    min: int
    median: int
    max: int


class LabelUse(BaseModel):
    name: str
    images: int = Field(description="Images with a box or an outline of it")
    shapes: int | None = Field(
        description="Boxes and outlines with it. Only known without a filter"
    )


class Quality(BaseModel):
    measured: int = Field(description="Images whose quality was computed")
    not_measured: int
    failed: int = Field(description="Images that could not be measured. They are not tried again")
    average: float | None = Field(
        description="0 to 1, from sharpness, light, contrast and how much an image differs from the others"
    )
    issues: dict[str, int] = Field(
        description="Images per issue. An image can have several. The names work in filter.issues"
    )


class Dataset(BaseModel):
    images: int
    images_with_objects: int = Field(description="With at least one box or outline")
    images_without_objects: int
    images_with_suggestions: int = Field(description="Suggestions nobody has decided about")
    objects: int = Field(description="Boxes and outlines. Suggestions are not counted")
    objects_per_image: float = Field(description="On average, with the images that have none")
    objects_per_image_median: int
    images_by_objects: dict[str, int] = Field(
        description="How many images have that many boxes and outlines"
    )
    labels: list[LabelUse] = Field(description="The labels in use, most used first")
    labels_in_use: int = Field(description="Also those beyond the list")
    unused_labels: list[str] = Field(
        description="Without a box or an outline on these images, and on no image as a whole. With a filter, they may be in use on others"
    )
    label_ratio: float | None = Field(
        description="How many times more often the most used label occurs than the least used one in use. 1 is balanced. Counted in shapes, with a filter in images"
    )
    width: Range | None = Field(description="Pixels")
    height: Range | None = Field(description="Pixels")
    shapes_of_images: dict[str, int] = Field(description="Images by width against height")
    tags: dict[str, int] = Field(description="Images per tag, the 20 most used")
    splits: dict[str, int] | None = Field(
        description="Images in tasks of each split. One in several splits counts in each. Null when the filter names a job"
    )
    quality: Quality
    notes: list[str]


def _quality(stats: dict[str, Any]) -> Quality:
    # An image that was never queued has no status at all, so what is missing follows from the total
    status = stats["quality_status_counts"]
    average = (stats["quality_averages"] or {}).get("overall_quality")
    return Quality(
        measured=status["completed"],
        not_measured=stats["total_images"] - status["completed"] - status["failed"],
        failed=status["failed"],
        average=None if average is None else round(average, 2),
        issues={name: count for name, count in stats["issue_breakdown"].items() if count},
    )


def _quality_note(quality: Quality) -> str | None:
    missing = quality.not_measured + quality.failed
    if not missing:
        return None
    many = "Quality was never computed" if not quality.measured else "Quality is unknown"
    way = " start_quality_check computes it" if quality.not_measured else ""
    return f"{many} for {missing} images. They match no filter on issues or quality, so finding none there does not mean they are fine.{way}"


async def _split_tasks(
    api: Api, project_id: int
) -> tuple[list[dict[str, Any]], dict[str, list[int]]]:
    """Every task, and the ids of those of each split. Archived ones belong to it: exports and filters count them as well."""
    tasks = await api.get(f"/projects/{project_id}/tasks", include_archived=True)
    of_split: dict[str, list[int]] = {}
    for task in tasks:
        if task["split"] and task["total_images"]:
            of_split.setdefault(task["split"], []).append(task["id"])
    return tasks, of_split


@toolset.tool("Describe a dataset", "read")
async def describe_dataset(
    api: ApiDep,
    project_id: ProjectId,
    filter: Annotated[ImageFilter | None, Field(description="Left out, every image")] = None,
) -> Dataset:
    """The numbers of a dataset in one call: how much is labelled, how often each label occurs, image sizes, splits and picture quality. find_problems says what is wrong with it, compare_labels how large objects are and where."""
    path = f"/projects/{project_id}"
    query = await (filter or ImageFilter()).params(api, project_id)
    stats, objects, facets, used, (_, of_split), whole = await asyncio.gather(
        api.get(f"{path}/analytics/enhanced-dataset-stats", **query),
        api.get(f"{path}/analytics/annotation-analysis", **query),
        api.get(f"{path}/explore/sidebar", **query),
        api.get(f"{path}/labels/overview", examples=0),
        _split_tasks(api, project_id),
        whole_image_use(api, project_id),
    )

    in_whole = whole.images if whole else {}
    # The overview has no filter. The facets do, but count images only
    shapes = {} if query else {row["label_id"]: row["annotation_count"] for row in used}
    labels = [
        LabelUse(name=row["name"], images=row["count"], shapes=shapes.get(row["id"]))
        for row in facets["labels"]
    ]
    in_use = sorted(
        (label for label in labels if label.images),
        key=lambda label: (label.shapes or label.images, label.images),
        reverse=True,
    )
    amounts = [label.shapes or label.images for label in in_use]

    splits = None
    if "job_id" not in query:
        among = query.get("task_ids")
        tasks_of = {
            split: [task for task in of_split.get(split, []) if not among or task in among]
            for split in SPLITS
        }
        with_split = [task for tasks in tasks_of.values() for task in tasks]

        async def images_in(tasks: list[int]) -> int:
            # An empty list would mean no limit
            return await _count(api, project_id, {**query, "task_ids": tasks}) if tasks else 0

        *counts, any_split = await asyncio.gather(
            *(images_in(tasks_of[split]) for split in SPLITS), images_in(with_split)
        )
        splits = {
            **dict(zip(SPLITS, counts, strict=True)),
            "none": stats["total_images"] - any_split,
        }

    quality = _quality(stats)
    notes = [note for note in [_quality_note(quality)] if note]
    if whole is None:
        notes.append(
            "Your role does not allow to count labels of whole images, so unused_labels can name some that are in use there"
        )
    elif not whole.is_all:
        notes.append(
            "Some images have several labels as a whole and count for only one of them, so unused_labels can name some that are in use there"
        )
    if len(in_use) > MAX_LABELS:
        notes.append(f"Only the {MAX_LABELS} most used of {len(in_use)} labels are listed")

    def span(side: str) -> Range | None:
        values = [stats[f"{part}_{side}"] for part in ("min", "median", "max")]
        return Range(min=values[0], median=values[1], max=values[2]) if values[2] else None

    return Dataset(
        images=stats["total_images"],
        images_with_objects=objects["annotated_images"],
        images_without_objects=objects["unannotated_images"],
        images_with_suggestions=facets["images_with_suggestions"],
        objects=objects["total_objects"],
        objects_per_image=objects["avg_objects_per_image"],
        objects_per_image_median=objects["median_objects_per_image"],
        images_by_objects={
            row["bucket"]: row["count"] for row in objects["density_histogram"] if row["count"]
        },
        labels=in_use[:MAX_LABELS],
        labels_in_use=len(in_use),
        unused_labels=[
            label.name for label in labels if not label.images and label.name not in in_whole
        ][:MAX_LABELS],
        label_ratio=round(amounts[0] / amounts[-1], 1) if amounts else None,
        width=span("width"),
        height=span("height"),
        shapes_of_images={
            row["bucket"]: row["count"]
            for row in stats["aspect_ratio_distribution"]
            if row["count"]
        },
        tags={row["name"]: row["count"] for row in stats["tag_distribution"][:20]},
        splits=splits,
        quality=quality,
        notes=notes,
    )


Severity = Literal["high", "medium", "low"]


class Finding(BaseModel):
    problem: str
    severity: Severity
    evidence: str
    images: int | None = Field(description="How many images `filter` finds")
    filter: dict[str, Any] | None = Field(
        description="Finds these images: give it as `filter` to search_images, view_images or create_export. Null when no filter can"
    )
    what_helps: str


class Problems(BaseModel):
    images: int = Field(description="Images in the project")
    findings: list[Finding] = Field(description="Most serious first. Empty means none was found")
    thresholds: list[str] = Field(description="From where on something counts as a problem")
    not_checked: list[str] = Field(description="What is unknown, so not proven fine")


def _some(names: list[str], most: int = 12) -> str:
    rest = f" and {len(names) - most} more" if len(names) > most else ""
    return ", ".join(names[:most]) + rest


@toolset.tool("Find problems in a dataset", "read")
async def find_problems(api: ApiDep, project_id: ProjectId) -> Problems:
    """What would hurt a model trained on this project, most serious first, with the numbers, a filter that finds the images, and what helps. Checks labels, unfinished work, splits and picture quality from what is stored; for labels that are drawn wrong use check_annotations."""
    path = f"/projects/{project_id}"
    project, stats, facets, used, (tasks, of_split) = await asyncio.gather(
        api.get(path),
        api.get(f"{path}/analytics/enhanced-dataset-stats"),
        api.get(f"{path}/explore/sidebar"),
        api.get(f"{path}/labels/overview", examples=0),
        _split_tasks(api, project_id),
    )
    total = stats["total_images"]
    findings: list[Finding] = []
    not_checked: list[str] = []
    limiter = CapacityLimiter(AT_ONCE)

    async def add(
        problem: str,
        severity: Severity,
        evidence: str,
        what_helps: str,
        images: ImageFilter | None = None,
        least: int = 1,
    ) -> None:
        """Keep a finding. The count comes from the filter itself, so the two always agree; `{n}` in the evidence stands for it."""
        count = None
        if images is not None:
            async with limiter:
                count = await _count(api, project_id, images)
            if count < least:
                return
        findings.append(
            Finding(
                problem=problem,
                severity=severity,
                evidence=evidence.replace("{n}", str(count)),
                images=count,
                filter=images.model_dump(mode="json", exclude_defaults=True) if images else None,
                what_helps=what_helps,
            )
        )

    checks = []

    # Labels
    names = {row["id"]: row["name"] for row in facets["labels"]}
    shapes = {
        names[row["label_id"]]: row["annotation_count"] for row in used if row["label_id"] in names
    }
    with_shapes = {name: count for name, count in shapes.items() if count}
    draws_shapes = {"detection", "segmentation"} & set(project["annotation_types"])
    if not draws_shapes and not with_shapes:
        not_checked.append(
            "How often labels are used: this project labels whole images, and only boxes and outlines are counted. preview_export with classification_csv counts those"
        )
    elif not with_shapes:
        if total:
            await add(
                "nothing_labelled",
                "high",
                f"None of the {total} images has a box or an outline",
                "start_auto_label_run, auto_label_job or find_objects suggest labels for people to accept",
            )
    else:
        idle = [name for name, count in shapes.items() if not count]
        whole = await whole_image_use(api, project_id) if idle else None
        if unused := [name for name in idle if not whole or name not in whole.images]:
            is_sure = whole and whole.is_all
            without = "that nothing has" if is_sure else "without any box or outline"
            await add(
                "unused_labels",
                "medium",
                f"Labels {without}: {_some(unused)}. A model cannot learn them, yet exports list them as classes",
                "Look for such objects with find_objects or auto_label_job, or delete_label if they are not needed",
            )
        rare = sorted(
            (name for name, count in with_shapes.items() if count < FEW_SHAPES),
            key=with_shapes.__getitem__,
        )
        if rare:
            counts = _some([f"{name} {with_shapes[name]}" for name in rare])
            checks.append(
                add(
                    "rare_labels",
                    "high",
                    f"Labels with fewer than {FEW_SHAPES} boxes and outlines: {counts}. Images with them: {{n}}",
                    "Add images with these objects through create_task, or find missed ones with find_objects",
                    ImageFilter(labels=rare[:MAX_LABELS]),
                )
            )
        most = max(with_shapes, key=with_shapes.__getitem__)
        behind = sorted(
            (name for name, count in with_shapes.items() if count * IMBALANCE <= with_shapes[most]),
            key=with_shapes.__getitem__,
        )
        if behind:
            ratio = with_shapes[most] / with_shapes[behind[0]]
            checks.append(
                add(
                    "imbalance",
                    "medium",
                    f"{most} has {with_shapes[most]} boxes and outlines, {ratio:.0f} times as many as {behind[0]} with {with_shapes[behind[0]]}. At least {IMBALANCE} times behind: {_some(behind)}. Images with those: {{n}}",
                    "Label more of the rare ones, or weight the classes in training",
                    ImageFilter(labels=behind[:MAX_LABELS]),
                )
            )

    # Work that is not done, although it may look so
    active = [task for task in tasks if not task["is_archived"] and task["total_images"]]
    if len(active) > MAX_TASKS:
        not_checked.append(f"Jobs of {len(active) - MAX_TASKS} older tasks")

    async def jobs_of(task: dict[str, Any]) -> list[dict[str, Any]]:
        async with limiter:
            return await api.get(f"/tasks/{task['id']}/jobs", include_archived=True)

    jobs = await asyncio.gather(*(jobs_of(task) for task in active[:MAX_TASKS]))
    done_tasks, single, returned = [], [], []
    for task, its_jobs in zip(active, jobs, strict=False):
        lacking = [
            job
            for job in its_jobs
            if job["status"] in FINISHED and job["annotated_images"] < job["total_images"]
        ]
        if lacking and all(job["status"] in FINISHED for job in its_jobs):
            done_tasks.append(task["id"])
        else:
            single += [job for job in lacking if not job["is_archived"]]
        returned += [
            job for job in its_jobs if job["status"] == "rejected" and not job["is_archived"]
        ]
    look = "Look with view_images: either nothing is there, or it was missed. Exports hold them as images without objects"
    if done_tasks:
        checks.append(
            add(
                "unlabelled_in_finished_work",
                "high",
                f"Images with no label at all: {{n}}, although every job of their tasks is finished (tasks {_some([str(task) for task in done_tasks])})",
                look,
                ImageFilter(task_ids=done_tasks, is_annotated=False),
            )
        )
    single.sort(key=lambda job: job["annotated_images"] - job["total_images"])
    for job in single[:MAX_JOBS]:
        checks.append(
            add(
                "unlabelled_in_finished_work",
                "high",
                f"Job {job['id']} is {job['status']}, but of its {job['total_images']} images {{n}} lack any label",
                look,
                ImageFilter(job_id=job["id"], is_annotated=False),
            )
        )
    for job in returned[:MAX_JOBS]:
        reason = f": {job['rejection_reason'][:200]!r}" if job["rejection_reason"] else ""
        checks.append(
            add(
                "returned_job",
                "high",
                f"A reviewer sent job {job['id']} (images: {{n}}) back{reason}. Its labels are in exports all the same",
                "Correct the labels, then change_job to hand it in again",
                ImageFilter(job_id=job["id"]),
            )
        )
    for kind, rest in (("finished with unlabelled images", single), ("sent back", returned)):
        if len(rest) > MAX_JOBS:
            others = _some([str(job["id"]) for job in rest[MAX_JOBS:]], 30)
            not_checked.append(f"More jobs that are {kind}: {others}")
    if waiting := facets["images_with_suggestions"]:
        checks.append(
            add(
                "open_suggestions",
                "medium" if waiting >= MANY_IMAGES * total else "low",
                "Images with suggestions nobody has decided about: {n}. Suggestions count as no label and are in no export",
                "Let the user decide: view_suggestions, then decide_suggestions or open_review",
                ImageFilter(has_suggestions=True),
            )
        )

    if with_shapes:
        checks.append(
            add(
                "unlabelled_images",
                "medium",
                f"Images with no label at all: {{n}} of {total}. An export holds them as images where nothing is to be found, and a model learns that",
                "Label them, or export with the filter is_annotated=true. Leave them in only if really nothing is there",
                ImageFilter(is_annotated=False),
                least=int(MANY_IMAGES * total) + 1,
            )
        )

    # Splits
    if not of_split:
        if total:
            await add(
                "no_splits",
                "medium",
                "No task has a split, so an export has only training images and nothing is left to test a model on",
                "Give a task with images that no other task has the split val: a new one with create_task, or an existing one in the web app. The same image in train and val makes the scores look better than they are",
            )
    else:
        checks += await _split_checks(api, project_id, of_split, facets["labels"], add)

    # Pictures
    quality = _quality(stats)
    if note := _quality_note(quality):
        not_checked.append(note)
    if quality.measured > 1:
        not_checked.append(
            "Near-duplicates among images that were measured at different times: only images of the same batch are compared"
        )
    for issue, count in quality.issues.items():
        twice = issue == "duplicate" and len(of_split) > 1
        checks.append(
            add(
                f"quality_{issue}",
                "medium" if twice or count >= MANY_IMAGES * quality.measured else "low",
                f"Of {quality.measured} measured images, {{n}} count as {ISSUES[issue]}",
                "Look with view_images. Copies in training and validation make scores too good: keep them in one split"
                if issue == "duplicate"
                else "Look with view_images. Fine if the model will meet such pictures, otherwise give them a tag and leave it out with filter.without_tags in create_export",
                ImageFilter(issues=[issue]),
            )
        )

    await asyncio.gather(*checks)
    rank = {"high": 0, "medium": 1, "low": 2}
    findings.sort(key=lambda one: (rank[one.severity], -(one.images or 0), one.problem))
    return Problems(
        images=total,
        findings=findings,
        thresholds=[
            f"Rare label: fewer than {FEW_SHAPES} boxes and outlines",
            f"Imbalance: {IMBALANCE} times fewer than the most used label",
            f"Small split: under {FEW_IMAGES} images, for validation also under {SMALL_SHARE:.0%} of those with a split",
            f"Suggestions and picture quality: medium from {MANY_IMAGES:.0%} of the images, below that low",
        ],
        not_checked=not_checked,
    )


async def _split_checks(
    api: Api,
    project_id: int,
    of_split: dict[str, list[int]],
    all_labels: list[dict[str, Any]],
    add: Any,
) -> list[Any]:
    """Checks on the split of images over training, validation and test, to be awaited."""
    path = f"/projects/{project_id}"

    async def facets_of(split: str) -> dict[str, Any]:
        if split not in of_split:
            return {"filtered_images": 0, "labels": []}
        return await api.get(f"{path}/explore/sidebar", task_ids=of_split[split])

    everything = [task for tasks in of_split.values() for task in tasks]
    train, val, test, together = await asyncio.gather(
        *(facets_of(split) for split in SPLITS),
        _count(api, project_id, {"task_ids": everything}),
    )
    images = {
        split: found["filtered_images"]
        for split, found in zip(SPLITS, (train, val, test), strict=True)
    }
    checks = []
    if shared := sum(images.values()) - together:
        checks.append(
            add(
                "images_in_several_splits",
                "high",
                f"The splits hold {sum(images.values())} images, but only {together} different ones: up to {shared} are in more than one split, so a model is tested on what it was trained on",
                "Compare the tasks of each split (list_tasks) and take the images out of one of them. No filter finds them",
            )
        )
    for split, name in (("train", "training"), ("val", "validation")):
        if not images[split]:
            checks.append(
                add(
                    f"no_{name}_images",
                    "high",
                    f"No image is in a task with the split {split}",
                    f"create_task with split {split}",
                )
            )
    for split, name in (("val", "validation"), ("test", "test")):
        if 0 < images[split] < max(FEW_IMAGES, SMALL_SHARE * together if split == "val" else 0):
            checks.append(
                add(
                    f"small_{name}_split",
                    "medium",
                    f"The {name} split has {{n}} of the {together} images with a split, so its scores say little",
                    f"create_task with split {split} and images that are in no training task",
                    ImageFilter(task_ids=of_split[split]),
                )
            )
    if images["train"] and images["val"]:
        in_val = {row["id"]: row["count"] for row in val["labels"]}
        in_train = {row["id"]: row["count"] for row in train["labels"]}
        missing = [
            row["name"]
            for row in all_labels
            if in_train.get(row["id"]) and not in_val.get(row["id"])
        ]
        if missing:
            checks.append(
                add(
                    "labels_missing_in_validation",
                    "high",
                    f"Validation has no {_some(missing)}, so nothing tells how well a model finds them. Training images with them: {{n}}",
                    "Put images with these labels in a task with split val instead of train",
                    ImageFilter(task_ids=of_split["train"], labels=missing[:MAX_LABELS]),
                )
            )
        untrained = [
            row["name"]
            for row in all_labels
            if in_val.get(row["id"]) and not in_train.get(row["id"])
        ]
        if untrained:
            checks.append(
                add(
                    "labels_missing_in_training",
                    "high",
                    f"Training has no {_some(untrained)}, but validation does. Images with them: {{n}}",
                    "Put images with these labels in a task with split train",
                    ImageFilter(task_ids=of_split["val"], labels=untrained[:MAX_LABELS]),
                )
            )
    return checks


#: compare_labels reads this many pages of this many images.
PAGES, PER_PAGE = 6, 50
#: COCO calls an object below 32 by 32 pixels small.
SMALL_AREA = 32 * 32


class LabelShape(BaseModel):
    label: str
    shapes: int = Field(description="Boxes and outlines that were read")
    width: float = Field(description="Median, as a share of the image")
    height: float = Field(description="Median, as a share of the image")
    pixels: str = Field(description="Median width and height in pixels")
    small: int = Field(description="Below 32 by 32 pixels, which detectors often miss")
    left_to_right: tuple[float, float] = Field(
        description="Half of the centers lie between these. 0 is the left edge, 1 the right"
    )
    top_to_bottom: tuple[float, float] = Field(description="The same. 0 is the top, 1 the bottom")


class LabelShapes(BaseModel):
    labels: list[LabelShape] = Field(description="Most shapes first")
    images_read: int
    images_with_objects: int = Field(description="Images there are to read")
    notes: list[str]


def _middle_half(values: list[float]) -> tuple[float, float]:
    if len(values) < 2:
        return round(values[0], 2), round(values[0], 2)
    low, _, high = quantiles(values, n=4, method="inclusive")
    return round(low, 2), round(high, 2)


@toolset.tool("Compare labels", "read")
async def compare_labels(
    api: ApiDep,
    project_id: ProjectId,
    labels: Annotated[
        list[str] | None, Field(max_length=MAX_LABELS, description="Name or id. Left out, all")
    ] = None,
) -> LabelShapes:
    """How large the objects of each label are and where in the image they sit, such as always small and at the bottom. For choosing the image size for training, and for noticing that a dataset shows something in one place only. Reads up to 300 images, spread over the project."""
    known = await project_labels(api, project_id)
    wanted = {known.id_of(name) for name in labels or []}
    query = {"labels": sorted(wanted)} if wanted else {"object_count_min": 1}
    path = f"/projects/{project_id}/explore"
    total = await _count(api, project_id, query)
    last = -(-total // PER_PAGE)
    # Evenly spread: the images come by name, so the first pages would be one shoot or one camera
    pages = sorted({1 + round(step * (last - 1) / (PAGES - 1)) for step in range(PAGES)})
    answers = await asyncio.gather(
        *(
            api.get(
                path,
                **query,
                page=page,
                page_size=PER_PAGE,
                max_bboxes_per_image=500,
                include_polygons=False,
            )
            for page in pages
            if total
        )
    )

    found: dict[str, list[tuple[float, float, float, float, float, float]]] = {}
    images = [image for answer in answers for image in answer["images"]]
    cut = 0
    for image in images:
        summary = image["annotation_summary"] or {}
        cut += bool(summary.get("bboxes_truncated"))
        wide, high = image["width"] or 0, image["height"] or 0
        # The box around each outline is among them
        for shape in summary.get("bboxes") or []:
            if wanted and shape["label_id"] not in wanted:
                continue
            width, height = shape["x_max"] - shape["x_min"], shape["y_max"] - shape["y_min"]
            found.setdefault(shape["label_id"], []).append(
                (
                    width,
                    height,
                    width * wide,
                    height * high,
                    shape["x_min"] + width / 2,
                    shape["y_min"] + height / 2,
                )
            )

    rows = []
    for label_id, shapes in found.items():
        widths, heights, wides, highs, xs, ys = zip(*shapes, strict=True)
        rows.append(
            LabelShape(
                label=known.name_of(label_id),
                shapes=len(shapes),
                width=round(median(widths), 3),
                height=round(median(heights), 3),
                pixels=f"{median(wides):.0f} x {median(highs):.0f}",
                small=sum(w * h < SMALL_AREA for w, h in zip(wides, highs, strict=True)),
                left_to_right=_middle_half(list(xs)),
                top_to_bottom=_middle_half(list(ys)),
            )
        )
    rows.sort(key=lambda row: -row.shapes)
    notes = []
    if len(images) < total:
        notes.append(f"A sample: {len(images)} of {total} images, evenly spread by file name")
    if cut:
        notes.append(f"{cut} images have more shapes than can be read, so some are left out")
    if len(rows) > MAX_LABELS:
        notes.append(f"Only the first {MAX_LABELS} of {len(rows)} labels are listed")
    return LabelShapes(
        labels=rows[:MAX_LABELS], images_read=len(images), images_with_objects=total, notes=notes
    )


class QualityProgress(BaseModel):
    status: str = Field(
        description="idle, pending, processing, completed, failed or cancelled. Of the running check, or else the last"
    )
    done: int
    total: int = Field(description="Images this check has to measure")
    failed: int
    quality: Quality | None = Field(description="Of the whole project. Null while a check runs")
    next: str


async def _progress(api: Api, project_id: int) -> QualityProgress:
    path = f"/projects/{project_id}/analytics"
    now = await api.get(f"{path}/quality-progress")
    quality = None
    if now["status"] in ("pending", "processing"):
        advice = "Call get_quality_progress again in half a minute"
    else:
        quality = _quality(await api.get(f"{path}/enhanced-dataset-stats"))
        advice = (
            "start_quality_check measures the images that are left"
            if quality.not_measured
            else "find_problems weighs what was found. search_images and view_images take the names in quality.issues as filter.issues"
        )
    return QualityProgress(
        status=now["status"],
        done=now["processed"],
        total=now["total"],
        failed=now["failed"],
        quality=quality,
        next=advice,
    )


@toolset.tool("Check the picture quality", "write", idempotent=True)
async def start_quality_check(api: ApiDep, project_id: ProjectId) -> QualityProgress:
    """Measure sharpness, light, contrast and near-duplicates of every image that was not measured yet. Runs in the background and changes no label; needed before filtering by issues or quality. Follow it with get_quality_progress."""
    # Near-duplicates are only found among images of the same batch, so the largest one there is
    await api.post(f"/projects/{project_id}/analytics/start-quality-job", batch_size=200)
    return await _progress(api, project_id)


@toolset.tool("Follow the quality check", "read")
async def get_quality_progress(api: ApiDep, project_id: ProjectId) -> QualityProgress:
    """How far start_quality_check is, and once it is done how many images are blurred, dark or doubled."""
    return await _progress(api, project_id)
