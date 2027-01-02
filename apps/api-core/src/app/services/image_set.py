"""Finds what goes into a set: images out of any tasks and jobs of a project, put together for a while to look at them or to correct them.

Keeping sets is the work of `stored_image_set`. Their annotations are those of the jobs.
"""

from collections import defaultdict
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.rbac import may_annotate
from app.repositories.annotation import AnnotationSummaryRepository
from app.repositories.image_scope import ImageScopeRepository
from app.repositories.image_set import ImageSetRepository
from app.repositories.project import LabelRepository
from app.repositories.shape_filters import ask_of_objects
from app.schemas.image_filters import FilterScope
from app.schemas.image_set import (
    ObjectId,
    ResolvedSet,
    SetJob,
    SetRequest,
    SetSkipped,
)
from app.schemas.project import LabelResponse

#: Rows of images, the matches on them as pairs of job image and object, how many images there are, and what is left out
Found = tuple[list[dict], list[tuple[UUID, UUID]], int, SetSkipped]


def by_image(matches: list[tuple[UUID, UUID]]) -> dict[UUID, list[UUID]]:
    found = defaultdict(list)
    for job_image, object_id in matches:
        found[job_image].append(object_id)
    return found


async def _by_filters(
    connection: AsyncConnection, project_id: int, scope: FilterScope, limit: int
) -> Found:
    filters = scope.filters
    found = await ImageScopeRepository.keep_scope(
        connection,
        ImageScopeRepository.filtered_scope(project_id, filters, scope.excluded_image_ids),
    )
    rows, total = await ImageSetRepository.of_filters(connection, project_id, filters, found, limit)
    matches = await ImageSetRepository.matches(
        connection, project_id, filters, [row["id"] for row in rows]
    )
    without_job = 0
    # A filter about a job, a task or an object finds only images that are in a job
    if filters.job_id is None and not filters.task_ids and not ask_of_objects(project_id, filters):
        without_job = await ImageSetRepository.count_without_job(connection, project_id, found)
    return rows, matches, total, SetSkipped(without_job=without_job)


async def _by_objects(
    connection: AsyncConnection, project_id: int, keys: list[ObjectId], limit: int
) -> Found:
    ids = defaultdict(set)
    for key in keys:
        ids[key.kind].add(key.id)
    places = await ImageSetRepository.places_of_objects(connection, project_id, ids)
    rows, total = await ImageSetRepository.of_ids(
        connection, project_id, list({job_image for job_image, _ in places}), limit
    )
    gone = sum(map(len, ids.values())) - len(places)
    return rows, places, total, SetSkipped(gone=gone)


async def _by_job_images(
    connection: AsyncConnection, project_id: int, job_image_ids: list[UUID], limit: int
) -> Found:
    wanted = set(job_image_ids)
    rows, total = await ImageSetRepository.of_ids(connection, project_id, list(wanted), limit)
    return rows, [], total, SetSkipped(gone=len(wanted) - total)


class ImageSetService:
    @staticmethod
    async def find(connection: AsyncConnection, project_id: int, payload: SetRequest) -> Found:
        """The job images behind a request."""
        limit = payload.limit
        if payload.scope is not None:
            return await _by_filters(connection, project_id, payload.scope, limit)
        if payload.object_ids is not None:
            return await _by_objects(connection, project_id, payload.object_ids, limit)
        return await _by_job_images(connection, project_id, payload.job_image_ids, limit)

    @staticmethod
    async def describe(
        connection: AsyncConnection,
        project: dict,
        rows: list[dict],
        on_image: dict[UUID, dict],
        total: int,
        skipped: SetSkipped,
    ) -> dict:
        """The fields of :class:`ResolvedSet` for these images. `on_image` has what a set knows of each."""
        counts = await AnnotationSummaryRepository.get_counts_for_images(
            connection, None, [row["id"] for row in rows]
        )
        jobs = await ImageSetRepository.jobs_of(connection, {row["job_id"] for row in rows})
        labels = await LabelRepository.list_for_project(connection, project["id"])
        return {
            "images": [
                {
                    **row,
                    "annotation_count": sum(counts[row["id"]].values()),
                    **on_image.get(row["id"], {}),
                }
                for row in rows
            ],
            "jobs": [
                SetJob(**job, can_edit=may_annotate(project["_user_role"], job["status"]))
                for job in jobs
            ],
            "labels": [LabelResponse(**label) for label in labels],
            "allowed_model_ids": project.get("allowed_model_ids"),
            "model_settings": project["model_settings"],
            "total": total,
            "skipped": skipped,
        }

    @staticmethod
    async def resolve(
        connection: AsyncConnection, project: dict, payload: SetRequest
    ) -> ResolvedSet:
        """The images of a set as they are now. `project` is what `ProjectPermission` returned, so it knows the role of the caller."""
        rows, matches, total, skipped = await ImageSetService.find(
            connection, project["id"], payload
        )
        on_image = {image_id: {"matches": found} for image_id, found in by_image(matches).items()}
        return ResolvedSet(
            **await ImageSetService.describe(connection, project, rows, on_image, total, skipped)
        )
