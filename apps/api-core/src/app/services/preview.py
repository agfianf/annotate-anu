"""A few pictures of each project, task or job, for the lists that show them, and the pictures of job images."""

from collections import defaultdict
from collections.abc import Mapping
from typing import Literal
from uuid import UUID

from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.rbac import allows_job, has_role, is_restricted, resolve_projects_access
from app.repositories.annotation import AnnotationSummaryRepository
from app.repositories.job import JobRepository
from app.repositories.preview import PreviewRepository
from app.schemas.auth import UserBase
from app.schemas.image_filters import AnnotationSummaryWithTruncation
from app.schemas.preview import PreviewPicture
from app.services.project_image import thumbnail_url

#: Shapes sent with one picture, boxes and outlines together
MAX_SHAPES = 60
#: Outlines are thinned to about this many points, which is plenty at the size of a card
MAX_POINTS = 50


def _size(points: list[list[float]]) -> float:
    xs, ys = zip(*points)
    return (max(xs) - min(xs)) * (max(ys) - min(ys))


def _largest_shapes(summary: dict) -> AnnotationSummaryWithTruncation:
    """The `MAX_SHAPES` largest shapes of a summary that was made with this cap for each kind, with coordinates cut to four decimals. The counts stay exact."""
    shapes = []
    for box in summary["bboxes"]:
        corners = {corner: round(box[corner], 4) for corner in ("x_min", "y_min", "x_max", "y_max")}
        size = (corners["x_max"] - corners["x_min"]) * (corners["y_max"] - corners["y_min"])
        shapes.append((size, "bboxes", box | corners))
    for outline in summary["polygons"]:
        # Nothing checks that a stored point has two numbers
        points = [
            [round(point[0], 4), round(point[1], 4)]
            for point in outline["points"]
            if len(point) >= 2
        ]
        if points:
            shapes.append((_size(points), "polygons", outline | {"points": points}))
    shapes.sort(key=lambda shape: shape[0], reverse=True)
    del shapes[MAX_SHAPES:]
    kept = {"bboxes": [], "polygons": []}
    for _, kind, shape in shapes:
        kept[kind].append(shape)

    # One cap for both kinds, so it can have cost either of them some
    is_cut = summary["detection_count"] + summary["segmentation_count"] > MAX_SHAPES
    return AnnotationSummaryWithTruncation(
        detection_count=summary["detection_count"],
        segmentation_count=summary["segmentation_count"],
        bboxes=kept["bboxes"] or None,
        polygons=kept["polygons"] or None,
        bboxes_truncated=is_cut,
        polygons_truncated=is_cut,
    )


def _preview(picture, summary: dict) -> PreviewPicture:
    """`picture` has the id, file name, file path and size of a picture in the shared pool."""
    return PreviewPicture(
        id=picture.id,
        filename=picture.filename,
        width=picture.width,
        height=picture.height,
        thumbnail_url=thumbnail_url(picture.file_path),
        annotation_summary=_largest_shapes(summary),
    )


async def previews_of_job_images(
    connection: AsyncConnection, pictures: Mapping[UUID, Row]
) -> dict[UUID, PreviewPicture]:
    """The pictures of these job images, each with what is drawn on that image and not in another job on the same picture. The caller answers for who may see them."""
    summaries = await AnnotationSummaryRepository.get_summary_for_images(
        connection,
        None,
        list(pictures),
        max_bboxes_per_image=MAX_SHAPES,
        max_polygons_per_image=MAX_SHAPES,
        max_points_per_polygon=MAX_POINTS,
        largest_first=True,
    )
    return {
        image_id: _preview(picture, summaries[image_id]) for image_id, picture in pictures.items()
    }


async def list_previews(
    connection: AsyncConnection,
    kind: Literal["projects", "tasks", "jobs"],
    ids: list[int],
    limit: int,
    user: UserBase,
) -> dict[int, list[PreviewPicture]]:
    """At most `limit` pictures for each id, annotated ones first.

    An id is left out when it has no pictures, does not exist, is archived or is closed to the caller, and the answer does not tell which. Pictures and annotations come only from jobs the caller may open.
    """
    jobs = await JobRepository.list_within(connection, kind, ids)
    project_ids = set(ids) if kind == "projects" else {job.project_id for job in jobs}
    memberships = {
        project_id: membership
        for project_id, (role, membership) in (
            await resolve_projects_access(connection, project_ids, user)
        ).items()
        if has_role(role, "viewer")
    }
    jobs = [
        job
        for job in jobs
        if job.project_id in memberships
        and allows_job(memberships[job.project_id], job.task_id, job.id)
    ]
    pictures = await PreviewRepository.of_jobs(
        connection, {job.id: job.owner_id for job in jobs}, limit
    )
    project_of = {job.owner_id: job.project_id for job in jobs}

    if kind == "projects":
        # Pictures can wait in the pool without being in a job. Like Explore, that is closed to a member limited to some tasks or jobs.
        short = [
            project_id
            for project_id, membership in memberships.items()
            if not is_restricted(membership) and len(pictures.get(project_id, ())) < limit
        ]
        for project_id, pool in (
            await PreviewRepository.of_pools(connection, short, 2 * limit)
        ).items():
            chosen = {picture.id: picture for picture in pictures.get(project_id, ())}
            chosen |= {picture.id: picture for picture in pool if picture.id not in chosen}
            pictures[project_id] = list(chosen.values())[:limit]
            project_of[project_id] = project_id

    shown_in = defaultdict(set)
    for owner_id, found in pictures.items():
        shown_in[project_of[owner_id]].update(picture.id for picture in found)
    summaries = {
        project_id: await AnnotationSummaryRepository.get_summary_for_images(
            connection,
            project_id,
            list(picture_ids),
            max_bboxes_per_image=MAX_SHAPES,
            max_polygons_per_image=MAX_SHAPES,
            max_points_per_polygon=MAX_POINTS,
            membership=memberships[project_id],
            largest_first=True,
        )
        for project_id, picture_ids in shown_in.items()
    }
    return {
        owner_id: [
            _preview(picture, summaries[project_of[owner_id]][picture.id]) for picture in found
        ]
        for owner_id, found in pictures.items()
    }
