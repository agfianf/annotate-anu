"""Repository layer for QC review: sessions, verdicts, consolidation and the rows under review."""

from collections.abc import Collection
from uuid import UUID

from sqlalchemy import (
    Column,
    Row,
    String,
    and_,
    any_,
    case,
    cast,
    delete,
    func,
    insert,
    or_,
    select,
    true,
    union_all,
    update,
)
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.rbac import ROLE_HIERARCHY
from app.models.annotation import detections, segmentations
from app.models.data_management import shared_images
from app.models.image import images
from app.models.job import jobs
from app.models.project import labels, project_members, projects
from app.models.qc import qc_consolidated, qc_sessions, qc_verdicts
from app.models.task import tasks
from app.models.user import users
from app.repositories.preview import PICTURE


def _is_annotated():
    """EXISTS clause: the image carries a shape a reviewer can judge."""
    return or_(
        select(segmentations.c.id).where(segmentations.c.image_id == images.c.id).exists(),
        select(detections.c.id).where(detections.c.image_id == images.c.id).exists(),
    )


def _in_scope(session: dict):
    """WHERE clause over ``images``: what the session covers, its job or else every job of its project.

    A session's job only counts while it belongs to the session's project.
    """
    project_jobs = (
        select(jobs.c.id)
        .join(tasks, jobs.c.task_id == tasks.c.id)
        .where(tasks.c.project_id == session["project_id"])
    )
    if session["job_id"] is not None:
        project_jobs = project_jobs.where(jobs.c.id == session["job_id"])
    return images.c.job_id.in_(project_jobs)


def _visible_to(query, user_id: UUID):
    """Limit a ``qc_sessions`` query to the sessions a non-admin may read.

    The SQL form of ``QCService.require_session``: the project's owner sees everything, a member with a known role sees it too, unless the membership is limited to tasks or jobs, in which case only the sessions on an allowed job.
    """
    member = project_members.c
    any_task = func.coalesce(func.cardinality(member.allowed_task_ids), 0) == 0
    any_job = func.coalesce(func.cardinality(member.allowed_job_ids), 0) == 0
    return (
        query.join(projects, projects.c.id == qc_sessions.c.project_id)
        .outerjoin(
            project_members,
            and_(member.project_id == qc_sessions.c.project_id, member.user_id == user_id),
        )
        .outerjoin(jobs, jobs.c.id == qc_sessions.c.job_id)
        .outerjoin(
            tasks,
            and_(tasks.c.id == jobs.c.task_id, tasks.c.project_id == qc_sessions.c.project_id),
        )
        .where(
            or_(
                projects.c.owner_id == user_id,
                and_(
                    member.role.in_(list(ROLE_HIERARCHY)),
                    or_(
                        and_(any_task, any_job),
                        and_(
                            tasks.c.id.isnot(None),
                            or_(any_task, tasks.c.id == any_(member.allowed_task_ids)),
                            or_(any_job, jobs.c.id == any_(member.allowed_job_ids)),
                        ),
                    ),
                ),
            )
        )
    )


def _reviewed_by(session_id: UUID | Column, reviewer_id: UUID, item_key):
    """EXISTS clause: this reviewer already has a verdict for ``item_key`` in this session.

    It stays in SQL so the queues can filter and LIMIT in one statement instead of materialising every row.
    """
    return (
        select(qc_verdicts.c.id)
        .where(
            qc_verdicts.c.session_id == session_id,
            qc_verdicts.c.reviewer_id == reviewer_id,
            qc_verdicts.c.item_key == item_key,
        )
        # The session can also be a column of a query further out, which would else be read as any session
        .correlate_except(qc_verdicts)
        .exists()
    )


def _segmentations_with_image_and_label():
    return segmentations.join(images, segmentations.c.image_id == images.c.id).outerjoin(
        labels, segmentations.c.label_id == labels.c.id
    )


async def _page(connection: AsyncConnection, query, limit: int) -> tuple[int, list[dict]]:
    """How many rows `query` matches, and the first `limit` of them."""
    total = await connection.execute(
        select(func.count()).select_from(query.order_by(None).subquery())
    )
    result = await connection.execute(query.limit(limit))
    return int(total.scalar() or 0), [dict(r) for r in result.mappings().all()]


class QCSessionRepository:
    """QC sessions."""

    @staticmethod
    async def create(connection: AsyncConnection, data: dict) -> dict:
        result = await connection.execute(insert(qc_sessions).values(**data).returning(qc_sessions))
        return dict(result.mappings().first())

    @staticmethod
    async def get_by_id(connection: AsyncConnection, session_id: UUID) -> dict | None:
        result = await connection.execute(select(qc_sessions).where(qc_sessions.c.id == session_id))
        row = result.mappings().first()
        return dict(row) if row else None

    @staticmethod
    async def get_by_job(connection: AsyncConnection, job_id: int, mode: str) -> dict | None:
        result = await connection.execute(
            select(qc_sessions).where(qc_sessions.c.job_id == job_id, qc_sessions.c.mode == mode)
        )
        row = result.mappings().first()
        return dict(row) if row else None

    @staticmethod
    async def get_job_origin(connection: AsyncConnection, job_id: int) -> dict | None:
        """The project, task and sequence number a job belongs to."""
        result = await connection.execute(
            select(
                tasks.c.project_id,
                tasks.c.id.label("task_id"),
                tasks.c.name,
                jobs.c.sequence_number,
            )
            .select_from(jobs.join(tasks, jobs.c.task_id == tasks.c.id))
            .where(jobs.c.id == job_id)
        )
        row = result.mappings().first()
        return dict(row) if row else None

    @staticmethod
    async def list_newest_first(
        connection: AsyncConnection,
        project_id: int | None = None,
        visible_to: UUID | None = None,
        session_ids: Collection[UUID] | None = None,
    ) -> list[dict]:
        """Every session, or with `visible_to` only those that user may read, and with `session_ids` only those of them."""
        query = select(qc_sessions).order_by(qc_sessions.c.created_at.desc(), qc_sessions.c.id)
        if visible_to is not None:
            query = _visible_to(query, visible_to)
        if project_id is not None:
            query = query.where(qc_sessions.c.project_id == project_id)
        if session_ids is not None:
            query = query.where(qc_sessions.c.id.in_(session_ids))
        result = await connection.execute(query)
        return [dict(r) for r in result.mappings().all()]

    @staticmethod
    async def delete(connection: AsyncConnection, session_id: UUID) -> None:
        await connection.execute(delete(qc_sessions).where(qc_sessions.c.id == session_id))


class QCVerdictRepository:
    """Raw verdicts and the consolidated row kept beside them."""

    @staticmethod
    async def upsert(connection: AsyncConnection, rows: list[dict]) -> None:
        """Store votes, replacing a reviewer's earlier vote on the same item. No two rows may name the same item."""
        stmt = pg_insert(qc_verdicts).values(rows)
        await connection.execute(
            stmt.on_conflict_do_update(
                constraint="uq_qc_verdicts_reviewer_item",
                set_={
                    "verdict": stmt.excluded.verdict,
                    "tag": stmt.excluded.tag,
                    "corrected_label_id": stmt.excluded.corrected_label_id,
                    "note": stmt.excluded.note,
                    "updated_at": func.now(),
                },
            )
        )

    @staticmethod
    async def list_for_items(
        connection: AsyncConnection, session_id: UUID, item_keys: list[str]
    ) -> list[dict]:
        """Every vote on these items, the first cast first. A vote that is replaced keeps its place, which matters because the first of two equal sides counts."""
        result = await connection.execute(
            select(qc_verdicts)
            .where(qc_verdicts.c.session_id == session_id, qc_verdicts.c.item_key.in_(item_keys))
            .order_by(qc_verdicts.c.created_at, qc_verdicts.c.id)
        )
        return [dict(r) for r in result.mappings().all()]

    @staticmethod
    async def delete(
        connection: AsyncConnection, session_id: UUID, item_key: str, reviewer_id: UUID
    ) -> None:
        await connection.execute(
            delete(qc_verdicts).where(
                qc_verdicts.c.session_id == session_id,
                qc_verdicts.c.item_key == item_key,
                qc_verdicts.c.reviewer_id == reviewer_id,
            )
        )

    @staticmethod
    async def upsert_consolidated(connection: AsyncConnection, rows: list[dict]) -> None:
        stmt = pg_insert(qc_consolidated).values(rows)
        await connection.execute(
            stmt.on_conflict_do_update(
                constraint="uq_qc_consolidated_item",
                set_={
                    "verdict": stmt.excluded.verdict,
                    "tag": stmt.excluded.tag,
                    "n_votes": stmt.excluded.n_votes,
                    "agreement": stmt.excluded.agreement,
                    "consensus": stmt.excluded.consensus,
                    "settled": stmt.excluded.settled,
                    "votes": stmt.excluded.votes,
                    "updated_at": func.now(),
                },
            )
        )

    @staticmethod
    async def delete_consolidated(
        connection: AsyncConnection, session_id: UUID, item_key: str
    ) -> None:
        await connection.execute(
            delete(qc_consolidated).where(
                qc_consolidated.c.session_id == session_id,
                qc_consolidated.c.item_key == item_key,
            )
        )

    @staticmethod
    async def list_consolidated(connection: AsyncConnection, session_id: UUID) -> list[dict]:
        result = await connection.execute(
            select(qc_consolidated).where(qc_consolidated.c.session_id == session_id)
        )
        return [dict(r) for r in result.mappings().all()]

    @staticmethod
    async def count_by_verdict(
        connection: AsyncConnection, session_ids: list[UUID]
    ) -> dict[UUID, dict[str, int]]:
        """Consolidated items per verdict, for each session that has any."""
        result = await connection.execute(
            select(qc_consolidated.c.session_id, qc_consolidated.c.verdict, func.count().label("n"))
            .where(qc_consolidated.c.session_id.in_(session_ids))
            .group_by(qc_consolidated.c.session_id, qc_consolidated.c.verdict)
        )
        counts: dict[UUID, dict[str, int]] = {}
        for row in result.all():
            counts.setdefault(row.session_id, {})[row.verdict] = row.n
        return counts

    @staticmethod
    async def totals(connection: AsyncConnection, session_ids: list[UUID]) -> dict[UUID, dict]:
        """Reviewed and settled item counts and the mean agreement, for each session that has any."""
        result = await connection.execute(
            select(
                qc_consolidated.c.session_id,
                func.count().label("reviewed"),
                func.count().filter(qc_consolidated.c.settled).label("settled"),
                func.avg(qc_consolidated.c.agreement).label("avg_agreement"),
            )
            .where(qc_consolidated.c.session_id.in_(session_ids))
            .group_by(qc_consolidated.c.session_id)
        )
        return {row["session_id"]: dict(row) for row in result.mappings().all()}

    @staticmethod
    async def page_by_verdict(
        connection: AsyncConnection,
        session_id: UUID,
        verdicts: Collection[str],
        tag: str | None,
        limit: int,
        offset: int,
    ) -> tuple[int, list[dict]]:
        """How many items were consolidated to one of `verdicts`, and with a `tag` to that too, and one page of them, the first judged first."""
        chosen = [
            qc_consolidated.c.session_id == session_id,
            qc_consolidated.c.verdict.in_(verdicts),
        ]
        if tag is not None:
            chosen.append(qc_consolidated.c.tag == tag)
        query = (
            select(qc_consolidated)
            .where(*chosen)
            .order_by(qc_consolidated.c.updated_at, qc_consolidated.c.id)
            .offset(offset)
        )
        total = await connection.execute(select(func.count()).where(*chosen))
        result = await connection.execute(query.limit(limit))
        return int(total.scalar() or 0), [dict(r) for r in result.mappings().all()]

    @staticmethod
    async def count_by_tag(
        connection: AsyncConnection, session_id: UUID, verdicts: Collection[str]
    ) -> list[dict]:
        """The tags of the items consolidated to one of `verdicts` with their numbers, the most frequent first. Items without one are left out."""
        tag, count = qc_consolidated.c.tag, func.count().label("count")
        result = await connection.execute(
            select(tag, count)
            .where(
                qc_consolidated.c.session_id == session_id,
                qc_consolidated.c.verdict.in_(verdicts),
                tag.is_not(None),
            )
            .group_by(tag)
            .order_by(count.desc(), tag)
        )
        return [dict(row) for row in result.mappings()]

    @staticmethod
    async def list_refine(connection: AsyncConnection, session: dict) -> list[dict]:
        """Items consolidated as refine, with the image each one belongs to, if the session covers it."""
        result = await connection.execute(
            select(
                qc_consolidated.c.item_key,
                qc_consolidated.c.image_id,
                qc_consolidated.c.n_votes,
                qc_consolidated.c.agreement,
                images.c.filename,
                images.c.s3_key,
                images.c.job_id,
            )
            .select_from(
                qc_consolidated.outerjoin(
                    images, and_(qc_consolidated.c.image_id == images.c.id, _in_scope(session))
                )
            )
            .where(
                qc_consolidated.c.session_id == session["id"],
                qc_consolidated.c.verdict == "refine",
            )
        )
        return [dict(r) for r in result.mappings().all()]


class QCItemRepository:
    """The images and annotations under review."""

    @staticmethod
    async def first_images(
        connection: AsyncConnection,
        session_ids: Collection[UUID],
        limit: int,
        waiting_for: UUID | None = None,
    ) -> dict[UUID, list[Row]]:
        """The first images of each of these sessions that carry something to judge, in the order of the queue, at most `limit` a session and each picture of the shared pool once. With `waiting_for` only those on which this reviewer has not judged everything.

        Job images outside the shared pool are left out: nothing tells whether a file belongs to them.
        """
        outline = segmentations.c.image_id == images.c.id
        crop, frame = select(segmentations.c.id).where(outline), _is_annotated()
        if waiting_for is not None:

            def judged(item):
                return _reviewed_by(qc_sessions.c.id, waiting_for, cast(item, String))

            crop = crop.where(~judged(segmentations.c.id))
            frame = and_(frame, ~judged(images.c.id))
        # The first ones of each job are enough to find the first ones of a session over many jobs. A picture could be in a job twice, so there are some to spare.
        first = (
            select(
                images.c.id,
                images.c.shared_image_id,
                images.c.sequence_number,
                images.c.created_at,
            )
            .where(
                images.c.job_id == jobs.c.id,
                images.c.shared_image_id.is_not(None),
                case((qc_sessions.c.mode == "roi", crop.exists()), else_=frame),
            )
            .order_by(images.c.sequence_number)
            .limit(2 * limit)
            .lateral()
        )
        found = (
            select(
                qc_sessions.c.id.label("session_id"),
                first,
                func.row_number()
                .over(
                    partition_by=(qc_sessions.c.id, first.c.shared_image_id),
                    order_by=(first.c.sequence_number, first.c.created_at, first.c.id),
                )
                .label("copy"),
            )
            .select_from(
                qc_sessions.join(tasks, tasks.c.project_id == qc_sessions.c.project_id)
                .join(
                    jobs,
                    and_(
                        jobs.c.task_id == tasks.c.id,
                        or_(
                            qc_sessions.c.job_id.is_(None),
                            qc_sessions.c.job_id == jobs.c.id,
                        ),
                    ),
                )
                .join(first, true())
            )
            .where(qc_sessions.c.id.in_(session_ids))
            .subquery()
        )
        ranked = (
            select(
                found.c.session_id,
                found.c.id,
                found.c.shared_image_id,
                func.row_number()
                .over(
                    partition_by=found.c.session_id,
                    order_by=(found.c.sequence_number, found.c.created_at, found.c.id),
                )
                .label("position"),
            )
            .where(found.c.copy == 1)
            .subquery()
        )
        stmt = (
            select(ranked.c.session_id, ranked.c.id.label("image_id"), *PICTURE)
            .join(shared_images, shared_images.c.id == ranked.c.shared_image_id)
            .where(ranked.c.position <= limit)
            .order_by(ranked.c.session_id, ranked.c.position)
        )
        first_of: dict[UUID, list[Row]] = {}
        for row in await connection.execute(stmt):
            first_of.setdefault(row.session_id, []).append(row)
        return first_of

    @staticmethod
    async def pictures_of(
        connection: AsyncConnection, image_ids: Collection[UUID]
    ) -> dict[UUID, Row]:
        """The pictures in the shared pool behind these job images, without those that have none."""
        result = await connection.execute(
            select(images.c.id.label("image_id"), *PICTURE)
            .join(shared_images, shared_images.c.id == images.c.shared_image_id)
            .where(images.c.id.in_(image_ids))
        )
        return {row.image_id: row for row in result}

    @staticmethod
    async def annotators_of(
        connection: AsyncConnection, image_ids: Collection[UUID]
    ) -> dict[UUID, dict]:
        """The account that made most of the boxes and outlines on each of these images, where that is known. The job can be somebody else's by now."""
        made = union_all(
            *(
                select(shapes.c.image_id, shapes.c.created_by).where(
                    shapes.c.image_id.in_(image_ids), shapes.c.created_by.is_not(None)
                )
                for shapes in (detections, segmentations)
            )
        ).subquery()
        result = await connection.execute(
            select(made.c.image_id, users.c.username, users.c.full_name)
            .ext(distinct_on(made.c.image_id))
            .join(users, users.c.id == made.c.created_by)
            .group_by(made.c.image_id, users.c.id)
            .order_by(made.c.image_id, func.count().desc(), users.c.id)
        )
        return {row["image_id"]: dict(row) for row in result.mappings()}

    @staticmethod
    async def count_reviewable_by_project(
        connection: AsyncConnection, project_ids: list[int]
    ) -> dict[int, int]:
        """Annotated images in each of the projects that has any."""
        result = await connection.execute(
            select(tasks.c.project_id, func.count().label("n"))
            .select_from(
                images.join(jobs, images.c.job_id == jobs.c.id).join(
                    tasks, jobs.c.task_id == tasks.c.id
                )
            )
            .where(tasks.c.project_id.in_(project_ids), _is_annotated())
            .group_by(tasks.c.project_id)
        )
        return {row.project_id: row.n for row in result.all()}

    @staticmethod
    async def count_reviewable_by_job(
        connection: AsyncConnection, job_ids: list[int]
    ) -> dict[tuple[int, int], int]:
        """Annotated images in each of the jobs that has any, keyed by (project id, job id)."""
        result = await connection.execute(
            select(tasks.c.project_id, images.c.job_id, func.count().label("n"))
            .select_from(
                images.join(jobs, images.c.job_id == jobs.c.id).join(
                    tasks, jobs.c.task_id == tasks.c.id
                )
            )
            .where(images.c.job_id.in_(job_ids), _is_annotated())
            .group_by(tasks.c.project_id, images.c.job_id)
        )
        return {(row.project_id, row.job_id): row.n for row in result.all()}

    @staticmethod
    async def count_crops(
        connection: AsyncConnection, project_ids: Collection[int], job_ids: Collection[int]
    ) -> dict[tuple[int, int], int]:
        """The crops in every job of these projects and in these jobs that has any, keyed by (project id, job id)."""
        result = await connection.execute(
            select(tasks.c.project_id, images.c.job_id, func.count().label("n"))
            .select_from(
                segmentations.join(images, segmentations.c.image_id == images.c.id)
                .join(jobs, images.c.job_id == jobs.c.id)
                .join(tasks, jobs.c.task_id == tasks.c.id)
            )
            .where(or_(tasks.c.project_id.in_(project_ids), jobs.c.id.in_(job_ids)))
            .group_by(tasks.c.project_id, images.c.job_id)
        )
        return {(row.project_id, row.job_id): row.n for row in result}

    @staticmethod
    async def image_queue(
        connection: AsyncConnection,
        session: dict,
        reviewer_id: UUID,
        limit: int,
        include_reviewed: bool,
        annotated_only: bool,
        only: Collection[UUID] | None = None,
    ) -> tuple[int, list[dict]]:
        """How many images there are to review, and the first of them. With `only` just those of these images that the session covers."""
        query = (
            select(images)
            .where(_in_scope(session))
            .order_by(images.c.sequence_number, images.c.created_at, images.c.id)
        )
        if only is not None:
            query = query.where(images.c.id.in_(only))
        # QC is about judging annotations, so unannotated frames are not reviewable
        if annotated_only:
            query = query.where(_is_annotated())
        if not include_reviewed:
            item_key = cast(images.c.id, String)
            query = query.where(~_reviewed_by(session["id"], reviewer_id, item_key))
        return await _page(connection, query, limit)

    @staticmethod
    async def polygons_for_images(connection: AsyncConnection, image_ids: list[UUID]) -> list[dict]:
        result = await connection.execute(
            select(
                segmentations.c.id,
                segmentations.c.image_id,
                segmentations.c.label_id,
                segmentations.c.polygon,
                segmentations.c.confidence,
                labels.c.name.label("label_name"),
                labels.c.color.label("label_color"),
            )
            .select_from(segmentations.outerjoin(labels, segmentations.c.label_id == labels.c.id))
            .where(segmentations.c.image_id.in_(image_ids))
        )
        return [dict(r) for r in result.mappings().all()]

    @staticmethod
    async def boxes_for_images(connection: AsyncConnection, image_ids: list[UUID]) -> list[dict]:
        result = await connection.execute(
            select(
                detections.c.id,
                detections.c.image_id,
                detections.c.label_id,
                detections.c.x_min,
                detections.c.y_min,
                detections.c.x_max,
                detections.c.y_max,
                detections.c.confidence,
                labels.c.name.label("label_name"),
                labels.c.color.label("label_color"),
            )
            .select_from(detections.outerjoin(labels, detections.c.label_id == labels.c.id))
            .where(detections.c.image_id.in_(image_ids))
        )
        return [dict(r) for r in result.mappings().all()]

    @staticmethod
    async def roi_queue(
        connection: AsyncConnection,
        session: dict,
        reviewer_id: UUID,
        limit: int,
        label_id: UUID | None,
        include_reviewed: bool,
        only: Collection[UUID] | None = None,
    ) -> tuple[int, list[dict]]:
        """Segmentations to review as crops, most confident first. With `only` just those of these that the session covers."""
        query = (
            select(
                segmentations.c.id,
                segmentations.c.image_id,
                segmentations.c.label_id,
                segmentations.c.bbox_x_min,
                segmentations.c.bbox_y_min,
                segmentations.c.bbox_x_max,
                segmentations.c.bbox_y_max,
                segmentations.c.confidence,
                images.c.s3_key,
                images.c.filename,
                labels.c.name.label("label_name"),
                labels.c.color.label("label_color"),
            )
            .select_from(_segmentations_with_image_and_label())
            .where(_in_scope(session))
            .order_by(segmentations.c.confidence.desc().nullslast(), segmentations.c.id)
        )
        if only is not None:
            query = query.where(segmentations.c.id.in_(only))
        if label_id is not None:
            query = query.where(segmentations.c.label_id == label_id)
        if not include_reviewed:
            item_key = cast(segmentations.c.id, String)
            query = query.where(~_reviewed_by(session["id"], reviewer_id, item_key))
        return await _page(connection, query, limit)

    @staticmethod
    async def class_counts(connection: AsyncConnection, session: dict) -> list[dict]:
        """Segmentations per label, most frequent first."""
        result = await connection.execute(
            select(
                segmentations.c.label_id,
                labels.c.name.label("label_name"),
                labels.c.color.label("label_color"),
                func.count().label("n"),
            )
            .select_from(_segmentations_with_image_and_label())
            .where(_in_scope(session))
            .group_by(segmentations.c.label_id, labels.c.name, labels.c.color)
            .order_by(func.count().desc())
        )
        return [dict(r) for r in result.mappings().all()]

    @staticmethod
    async def images_of(
        connection: AsyncConnection, session: dict, item_ids: list[UUID]
    ) -> dict[UUID, dict]:
        """The image behind each item that the session covers: the item itself, or in roi mode the image its segmentation is on."""
        if session["mode"] == "roi":
            key, source = (
                segmentations.c.id,
                segmentations.join(images, segmentations.c.image_id == images.c.id),
            )
        else:
            key, source = images.c.id, images
        result = await connection.execute(
            select(
                key.label("item_id"),
                images.c.id.label("image_id"),
                images.c.job_id,
                images.c.filename,
                images.c.s3_key,
            )
            .select_from(source)
            .where(key.in_(item_ids), _in_scope(session))
        )
        return {row["item_id"]: dict(row) for row in result.mappings().all()}

    @staticmethod
    async def crop_source(connection: AsyncConnection, annotation_id: UUID) -> dict | None:
        """Geometry of one segmentation and the file its pixels come from."""
        result = await connection.execute(
            select(
                segmentations.c.bbox_x_min,
                segmentations.c.bbox_y_min,
                segmentations.c.bbox_x_max,
                segmentations.c.bbox_y_max,
                segmentations.c.polygon,
                images.c.s3_key,
            )
            .select_from(segmentations.join(images, segmentations.c.image_id == images.c.id))
            .where(segmentations.c.id == annotation_id)
        )
        row = result.mappings().first()
        return dict(row) if row else None

    @staticmethod
    async def images_in_scope(
        connection: AsyncConnection, session: dict, image_ids: list[UUID]
    ) -> set[UUID]:
        """Those of `image_ids` that the session covers."""
        result = await connection.execute(
            select(images.c.id).where(images.c.id.in_(image_ids), _in_scope(session))
        )
        return set(result.scalars().all())

    @staticmethod
    async def labels_of_project(
        connection: AsyncConnection, project_id: int, label_ids: list[UUID]
    ) -> set[UUID]:
        """Those of `label_ids` that belong to the project."""
        result = await connection.execute(
            select(labels.c.id).where(labels.c.id.in_(label_ids), labels.c.project_id == project_id)
        )
        return set(result.scalars().all())

    @staticmethod
    async def set_image_verdict(
        connection: AsyncConnection, session: dict, image_ids: list[UUID], verdict: str
    ) -> None:
        await connection.execute(
            update(images)
            .where(images.c.id.in_(image_ids), _in_scope(session))
            .values(qc_verdict=verdict)
        )

    @staticmethod
    async def list_corrections(connection: AsyncConnection, session: dict) -> list[dict]:
        """Every vote that names the label of the session's project that the crop actually is."""
        result = await connection.execute(
            select(qc_verdicts.c.item_key, qc_verdicts.c.verdict, qc_verdicts.c.corrected_label_id)
            .select_from(qc_verdicts.join(labels, qc_verdicts.c.corrected_label_id == labels.c.id))
            .where(
                qc_verdicts.c.session_id == session["id"],
                labels.c.project_id == session["project_id"],
            )
        )
        return [dict(r) for r in result.mappings().all()]

    @staticmethod
    async def segmentation_labels(
        connection: AsyncConnection, session: dict, segmentation_ids: list[UUID]
    ) -> dict[UUID, dict]:
        """Current and pre-QC label of each segmentation that the session covers, and its job with the status."""
        result = await connection.execute(
            select(
                segmentations.c.id,
                segmentations.c.label_id,
                segmentations.c.qc_original_label_id,
                jobs.c.id.label("job_id"),
                jobs.c.status.label("job_status"),
            )
            .select_from(
                segmentations.join(images, segmentations.c.image_id == images.c.id).join(
                    jobs, images.c.job_id == jobs.c.id
                )
            )
            .where(segmentations.c.id.in_(segmentation_ids), _in_scope(session))
        )
        return {row["id"]: dict(row) for row in result.mappings().all()}

    @staticmethod
    async def update_segmentations(
        connection: AsyncConnection, segmentation_ids: list[UUID], values: dict
    ) -> None:
        await connection.execute(
            update(segmentations).where(segmentations.c.id.in_(segmentation_ids)).values(**values)
        )
