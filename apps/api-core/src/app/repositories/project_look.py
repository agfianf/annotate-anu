"""Finds annotations that are probably wrong, and reads what was found.

A look goes through a whole project in the background and writes its findings anew. They can be older than the annotations, so reading them joins the live rows: what was deleted, relabelled or changed since is not shown.
"""

from collections.abc import AsyncIterator, Collection, Sequence
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import (
    ARRAY,
    ColumnElement,
    Float,
    Row,
    Select,
    String,
    and_,
    case,
    cast,
    delete,
    func,
    insert,
    literal,
    null,
    or_,
    select,
    union_all,
    update,
)
from sqlalchemy.dialects.postgresql import aggregate_order_by
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.annotation import detections, segmentations
from app.models.data_management import shared_images
from app.models.image import images
from app.models.image_quality import image_quality_metrics
from app.models.job import jobs
from app.models.overview import look_findings, look_runs
from app.models.project import labels
from app.models.task import tasks
from app.repositories.dataset_version import DONE
from app.repositories.prediction import LABEL_TABLES, among
from app.repositories.project_image import has_any_annotation
from app.repositories.project_scope import project_jobs
from app.repositories.shape_filters import BOX_HEIGHT, BOX_WIDTH

#: With the id of the project the advisory lock of its look
LOOK_LOCK = 7_301_240

#: Groups of shapes that are in memory together
GROUPS_AT_ONCE = 2000

#: So many boxes or outlines of a label say what size is usual
ENOUGH_TO_COMPARE = 20
LARGE = 6.0
SPECK = 0.1
UNSURE = 0.4

#: The issues of the quality check that make an image a bad one, the first that applies is named
BAD = {
    "blur": "blurred",
    "low_brightness": "dark",
    "high_brightness": "bright",
    "duplicate": "duplicate",
}

#: A job says that its annotations changed a moment before the change can be seen
SLOW_SAVE = timedelta(seconds=10)

_found = look_findings.c
_CORNERS = ("x_min", "y_min", "x_max", "y_max")
#: The box of a shape, by its table
BOX = {
    "detections": [detections.c[name] for name in _CORNERS],
    "segmentations": [segmentations.c[f"bbox_{name}"] for name in _CORNERS],
}
#: The part of its image that an object covers, from 0 to 1. Null when nothing says so
SHARE = {"detections": BOX_WIDTH * BOX_HEIGHT, "segmentations": segmentations.c.area_share}
#: The same in pixels
AREA = {
    name: share * cast(images.c.width, Float) * images.c.height for name, share in SHARE.items()
}


def open_jobs(
    project_id: int, membership: dict | None = None, assignee_id: UUID | None = None
) -> Select:
    """The ids of the jobs of a project that are not archived, with a `membership` those that this member may open, and with an assignee only theirs."""
    found = project_jobs(project_id, membership).where(
        tasks.c.is_archived.is_(False), jobs.c.is_archived.is_(False)
    )
    return found if assignee_id is None else found.where(jobs.c.assignee_id == assignee_id)


async def sort_in_memory(connection: AsyncConnection) -> None:
    """Until the end of the transaction. With the usual 4 MB Postgres writes what it sorts for a large project to files, which takes half as long again."""
    await connection.execute(select(func.set_config("work_mem", "32MB", True)))


def _kind(name: str) -> ColumnElement[str]:
    return literal(name, String).label("kind")


def _nothing(name: str, column) -> ColumnElement:
    return cast(null(), column.type).label(name)


# ---------------------------------------------------------------- what is wrong


def same_label(project_id: int) -> Select:
    """The shapes of each label on each image that has more than one of them, the oldest first, as lists of the same length."""
    parts = []
    for name, table in LABEL_TABLES.items():
        corners = [column.label(corner) for corner, column in zip(_CORNERS, BOX[name])]
        # Only a box can be turned
        rotation = table.c.rotation if name == "detections" else cast(null(), Float)
        parts.append(
            select(
                table.c.image_id,
                table.c.label_id,
                table.c.id,
                _kind(name),
                table.c.created_at,
                images.c.width,
                images.c.height,
                rotation.label("rotation"),
                *corners,
            )
            .join(images, images.c.id == table.c.image_id)
            .where(
                images.c.job_id.in_(open_jobs(project_id)),
                *(column.is_not(None) for column in BOX[name]),
            )
        )
    shape = union_all(*parts).subquery("shape").c
    listed = ("id", "kind", "rotation", *_CORNERS)
    return (
        select(
            shape.image_id,
            shape.label_id,
            func.min(shape.width).label("width"),
            func.min(shape.height).label("height"),
            *(
                func.array_agg(
                    aggregate_order_by(shape[name], shape.created_at, shape.id),
                    type_=ARRAY(shape[name].type),
                ).label(name)
                for name in listed
            ),
        )
        .group_by(shape.image_id, shape.label_id)
        .having(func.count() > 1)
    )


def odd_sizes(project_id: int) -> Select:
    """Objects much larger or smaller than is usual for their label in this project.

    Boxes are compared with boxes and outlines with outlines, because people often use one for near objects and the other for far ones. And by the part of the image that they cover, because photos of different cameras have different numbers of pixels.
    """
    sized = union_all(
        *(
            select(
                literal(name, String).label("object_kind"),
                table.c.id,
                table.c.image_id,
                table.c.label_id,
                SHARE[name].label("share"),
            )
            .join(images, images.c.id == table.c.image_id)
            .where(images.c.job_id.in_(open_jobs(project_id)))
            for name, table in LABEL_TABLES.items()
        )
    ).cte("sized")
    middle = func.percentile_cont(0.5).within_group(sized.c.share)
    usual = (
        select(sized.c.label_id, sized.c.object_kind, middle.label("share"))
        .group_by(sized.c.label_id, sized.c.object_kind)
        .having(func.count(sized.c.share) >= ENOUGH_TO_COMPARE, middle > 0)
        .subquery("usual")
    )
    times = sized.c.share / usual.c.share
    return (
        select(
            case((times > LARGE, "large"), else_="speck").label("kind"),
            sized.c.image_id,
            sized.c.object_kind,
            sized.c.id.label("object_id"),
            sized.c.label_id,
            times.label("value"),
            _nothing("detail", _found.detail),
        )
        .join(
            usual,
            and_(usual.c.label_id == sized.c.label_id, usual.c.object_kind == sized.c.object_kind),
        )
        .where(or_(times > LARGE, times < SPECK))
    )


def unsure(project_id: int, name: str) -> Select:
    """Objects of one table that a model made without being sure, and that nobody confirmed.

    Somebody confirmed one that they accepted as a suggestion, that they changed, or that was good in a quality review.
    """
    table = LABEL_TABLES[name]
    stmt = (
        select(
            _kind("unsure"),
            table.c.image_id,
            literal(name, String).label("object_kind"),
            table.c.id.label("object_id"),
            table.c.label_id,
            table.c.confidence.label("value"),
            _nothing("detail", _found.detail),
        )
        .join(images, images.c.id == table.c.image_id)
        .where(
            images.c.job_id.in_(open_jobs(project_id)),
            table.c.confidence < UNSURE,
            table.c.source.startswith("model:"),
            table.c.prediction_id.is_(None),
            table.c.updated_at <= table.c.created_at,
            images.c.qc_verdict.is_distinct_from("good"),
        )
    )
    if "qc_verdict" in table.c:
        stmt = stmt.where(table.c.qc_verdict.is_distinct_from("good"))
    return stmt


def _is_empty() -> ColumnElement[bool]:
    """Whether the work on an image is said to be done, and nothing is on it."""
    return and_(jobs.c.status.in_((*DONE, "approved")), ~has_any_annotation())


def _about_images(kind: str, detail: ColumnElement) -> Select:
    return select(
        _kind(kind),
        images.c.id.label("image_id"),
        _nothing("object_kind", _found.object_kind),
        _nothing("object_id", _found.object_id),
        _nothing("label_id", _found.label_id),
        _nothing("value", _found.value),
        detail.label("detail"),
    )


def empty(project_id: int) -> Select:
    return (
        _about_images("empty", _nothing("detail", _found.detail))
        .join(jobs, jobs.c.id == images.c.job_id)
        .where(jobs.c.id.in_(open_jobs(project_id)), _is_empty())
    )


def bad_images(project_id: int) -> Select:
    issues = image_quality_metrics.c.issues
    has = {issue: issues.contains([issue]) for issue in BAD}
    return (
        _about_images("bad_image", case(*((has[issue], word) for issue, word in BAD.items())))
        .join(
            image_quality_metrics,
            image_quality_metrics.c.shared_image_id == images.c.shared_image_id,
        )
        .where(
            images.c.job_id.in_(open_jobs(project_id)),
            image_quality_metrics.c.status == "completed",
            or_(*has.values()),
        )
    )


# ---------------------------------------------------------------- what is still so


def _live(
    project_id: int, looked_at: datetime, membership: dict | None, assignee_id: UUID | None
) -> Select:
    """The findings of a project that still hold, in the jobs that somebody may see."""
    source = look_findings.join(images, images.c.id == _found.image_id).join(
        jobs, jobs.c.id == images.c.job_id
    )
    still_there = []
    for which in ("object", "other"):
        kind, id_ = _found[f"{which}_kind"], _found[f"{which}_id"]
        rows = []
        for name, table in LABEL_TABLES.items():
            row = table.alias(f"{which}_{name}")
            # Somebody worked on it, and the next look will tell whether it is right now. Not by the shape alone: making outlines simpler changes them all without changing their jobs, and then no look follows
            changed = and_(row.c.updated_at > looked_at, jobs.c.updated_at > looked_at)
            source = source.outerjoin(
                row,
                and_(
                    kind == name,
                    row.c.id == id_,
                    row.c.image_id == _found.image_id,
                    row.c.label_id == _found.label_id,
                    ~changed,
                ),
            )
            rows.append(row.c.id.is_not(None))
        still_there.append(or_(id_.is_(None), *rows))
    return (
        select(
            _found.id,
            _found.kind,
            _found.image_id,
            _found.object_id,
            _found.value,
            jobs.c.status.label("job_status"),
            # The lower, the worse
            case((_found.kind.in_(("speck", "unsure")), _found.value), else_=-_found.value).label(
                "badness"
            ),
        )
        .select_from(source)
        .where(
            _found.project_id == project_id,
            jobs.c.id.in_(open_jobs(project_id, membership, assignee_id)),
            *still_there,
            or_(_found.kind != "empty", _is_empty()),
        )
    )


class LookRepository:
    # ------------------------------------------------------------ runs

    @staticmethod
    async def run(connection: AsyncConnection, project_id: int) -> dict | None:
        """The last look at a project, with the time of the database as `now`."""
        stmt = select(look_runs, func.clock_timestamp().label("now")).where(
            look_runs.c.project_id == project_id
        )
        row = (await connection.execute(stmt)).mappings().first()
        return dict(row) if row else None

    @staticmethod
    async def has_changed(connection: AsyncConnection, project_id: int, since: datetime) -> bool:
        """Whether the annotations, the state of a job or what the quality check says can be others than at that moment. Every save changes its job."""
        since -= SLOW_SAVE
        of_project = tasks.c.project_id == project_id
        work = select(
            or_(
                select(tasks.c.id).where(of_project, tasks.c.updated_at > since).exists(),
                select(jobs.c.id)
                .join(tasks, tasks.c.id == jobs.c.task_id)
                .where(of_project, jobs.c.updated_at > since)
                .exists(),
            )
        )
        if (await connection.execute(work)).scalar_one():
            return True
        quality = image_quality_metrics.c
        checks = select(
            select(images.c.id)
            .join(image_quality_metrics, quality.shared_image_id == images.c.shared_image_id)
            .where(images.c.job_id.in_(open_jobs(project_id)), quality.updated_at > since)
            .exists()
        )
        return (await connection.execute(checks)).scalar_one()

    @staticmethod
    async def request(connection: AsyncConnection, project_id: int, seen: dict | None) -> bool:
        """Ask for a look. False when somebody else did since this run was `seen`."""
        now = func.clock_timestamp()
        stmt = pg_insert(look_runs).values(project_id=project_id, requested_at=now)
        if seen is None:
            stmt = stmt.on_conflict_do_nothing()
        else:
            stmt = stmt.on_conflict_do_update(
                index_elements=["project_id"],
                set_={
                    "requested_at": now,
                    "error": None,
                    # After a failure it counts as running at once, also when none has ended yet
                    "started_at": case(
                        (look_runs.c.error.is_not(None), now), else_=look_runs.c.started_at
                    ),
                },
                where=look_runs.c.requested_at == seen["requested_at"],
            )
        asked = await connection.execute(stmt.returning(look_runs.c.project_id))
        return asked.first() is not None

    @staticmethod
    async def take_lock(connection: AsyncConnection, project_id: int) -> bool:
        """Until `give_lock_back`, or until the connection is gone."""
        stmt = select(func.pg_try_advisory_lock(LOOK_LOCK, project_id))
        return (await connection.execute(stmt)).scalar_one()

    @staticmethod
    async def give_lock_back(connection: AsyncConnection, project_id: int) -> None:
        await connection.execute(select(func.pg_advisory_unlock(LOOK_LOCK, project_id)))

    @staticmethod
    async def start(connection: AsyncConnection, project_id: int) -> bool:
        """False when nobody waits for a look any more."""
        run = look_runs.c
        result = await connection.execute(
            update(look_runs)
            .where(
                run.project_id == project_id,
                or_(run.finished_at.is_(None), run.finished_at < run.requested_at),
            )
            .values(started_at=func.clock_timestamp(), error=None)
        )
        return result.rowcount > 0

    @staticmethod
    async def finish(connection: AsyncConnection, project_id: int) -> None:
        await connection.execute(
            update(look_runs)
            .where(look_runs.c.project_id == project_id)
            .values(finished_at=func.clock_timestamp(), error=None)
        )

    @staticmethod
    async def fail(connection: AsyncConnection, project_id: int, message: str) -> None:
        await connection.execute(
            update(look_runs).where(look_runs.c.project_id == project_id).values(error=message)
        )

    # ------------------------------------------------------------ findings

    @staticmethod
    async def same_label(
        connection: AsyncConnection, project_id: int
    ) -> AsyncIterator[Sequence[Row]]:
        """See `same_label`. In parts, because a project can have very many."""
        async with connection.stream(
            same_label(project_id), execution_options={"yield_per": GROUPS_AT_ONCE}
        ) as found:
            async for groups in found.partitions():
                yield groups

    @staticmethod
    async def replace(connection: AsyncConnection, project_id: int, twice: Sequence[dict]) -> None:
        """Write the findings of a project anew, in the transaction of the caller. Only `twice` is not for Postgres to find."""
        await connection.execute(delete(look_findings).where(_found.project_id == project_id))
        if twice:
            await connection.execute(
                insert(look_findings),
                [{"project_id": project_id, "kind": "twice", **finding} for finding in twice],
            )
        names = ("kind", "image_id", "object_kind", "object_id", "label_id", "value", "detail")
        for stmt in (
            odd_sizes(project_id),
            *(unsure(project_id, name) for name in LABEL_TABLES),
            empty(project_id),
            bad_images(project_id),
        ):
            rows = stmt.add_columns(literal(project_id).label("project_id"))
            await connection.execute(
                insert(look_findings).from_select([*names, "project_id"], rows)
            )

    @staticmethod
    async def worst(
        connection: AsyncConnection,
        project_id: int,
        looked_at: datetime,
        membership: dict | None,
        assignee_id: UUID | None,
        limit: int,
    ) -> list[Row]:
        """The `limit` worst findings of each kind, from different images as far as there are, each with how many `objects` and `images` its kind has in all."""
        live = _live(project_id, looked_at, membership, assignee_id).subquery("live").c
        one = {"partition_by": (live.kind, live.image_id)}
        ranked = select(
            live,
            func.row_number().over(**one, order_by=(live.badness, live.id)).label("nth"),
            # An image on which somebody pasted everything again is worse than one shape
            case((live.kind == "twice", -func.count().over(**one)), else_=0).label("fewer"),
        ).subquery("ranked")
        row = ranked.c
        placed = select(
            row.id,
            row.kind,
            row.value,
            func.count(row.object_id).over(partition_by=row.kind).label("objects"),
            func.count().filter(row.nth == 1).over(partition_by=row.kind).label("images"),
            func.row_number()
            .over(partition_by=row.kind, order_by=(row.nth, row.fewer, row.badness, row.id))
            .label("place"),
        ).subquery("placed")
        stmt = select(placed).where(placed.c.place <= limit).order_by(placed.c.place)
        return list(await connection.execute(stmt))

    @staticmethod
    async def images_of(
        connection: AsyncConnection,
        project_id: int,
        looked_at: datetime,
        membership: dict | None,
        assignee_id: UUID | None,
        kind: str,
        limit: int,
        *,
        only_approved: bool = False,
    ) -> list[Row]:
        """The images with findings of one kind, in the order of `worst`, with the ids of the objects."""
        findings = _live(project_id, looked_at, membership, assignee_id).where(_found.kind == kind)
        if only_approved:
            findings = findings.where(jobs.c.status == "approved")
        live = findings.subquery("live").c
        worst = func.min(live.badness)
        order = (func.count().desc(), worst) if kind == "twice" else (worst,)
        objects = func.array_agg(aggregate_order_by(live.object_id, live.badness, live.id))
        found = (
            select(
                live.image_id,
                func.array_remove(objects, None).label("object_ids"),
                func.row_number().over(order_by=(*order, func.min(live.id))).label("place"),
            )
            .group_by(live.image_id)
            .order_by("place")
            .limit(limit)
            .subquery("found")
        )
        stmt = (
            select(found.c.image_id, images.c.shared_image_id, found.c.object_ids)
            .join(images, images.c.id == found.c.image_id)
            .order_by(found.c.place)
        )
        return list(await connection.execute(stmt))

    @staticmethod
    async def count_twice_approved(
        connection: AsyncConnection, project_id: int, looked_at: datetime
    ) -> int:
        live = (
            _live(project_id, looked_at, None, None)
            .where(_found.kind == "twice", jobs.c.status == "approved")
            .subquery()
        )
        return (await connection.execute(select(func.count()).select_from(live))).scalar_one()

    @staticmethod
    async def described(connection: AsyncConnection, ids: Collection[int]) -> dict[int, dict]:
        """These findings with their image, its job and the ids of their shapes."""
        stmt = (
            select(
                look_findings,
                images.c.shared_image_id,
                func.coalesce(shared_images.c.width, images.c.width).label("width"),
                func.coalesce(shared_images.c.height, images.c.height).label("height"),
                jobs.c.id.label("job_id"),
                tasks.c.id.label("task_id"),
                tasks.c.name.label("task_name"),
            )
            .select_from(
                look_findings.join(images, images.c.id == _found.image_id)
                .join(jobs, jobs.c.id == images.c.job_id)
                .join(tasks, tasks.c.id == jobs.c.task_id)
                .outerjoin(shared_images, shared_images.c.id == images.c.shared_image_id)
            )
            .where(_found.id.in_(ids))
        )
        return {row["id"]: dict(row) for row in (await connection.execute(stmt)).mappings()}

    @staticmethod
    async def shapes(connection: AsyncConnection, ids: Collection[UUID]) -> dict[UUID, dict]:
        """Boxes and outlines by id, with their label."""
        outline = segmentations.c
        # Needed only where nothing else says where it is
        polygon = case((outline.bbox_x_min.is_(None), outline.polygon))
        found = {}
        for name, table, *more in (
            ("detections", detections, detections.c.rotation, null().label("polygon")),
            ("segmentations", segmentations, null().label("rotation"), polygon.label("polygon")),
        ):
            corners = [column.label(corner) for corner, column in zip(_CORNERS, BOX[name])]
            stmt = (
                select(table.c.id, table.c.label_id, labels.c.name, labels.c.color, *corners, *more)
                .join(labels, labels.c.id == table.c.label_id)
                .where(among(table.c.id, ids))
            )
            for row in (await connection.execute(stmt)).mappings():
                found[row["id"]] = dict(row)
        return found
