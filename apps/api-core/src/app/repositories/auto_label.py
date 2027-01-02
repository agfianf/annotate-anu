"""Repository for models that look at many images on the server: the runs, and the images each still has to look at."""

from collections.abc import Collection
from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import (
    Integer,
    Select,
    Text,
    and_,
    case,
    cast,
    func,
    insert,
    literal,
    or_,
    select,
    update,
)
from sqlalchemy.dialects.postgresql import aggregate_order_by
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.annotation import detections, segmentations
from app.models.auto_label import auto_label_images, auto_label_runs
from app.models.data_management import project_images, shared_images
from app.models.image import images
from app.models.job import jobs
from app.models.prediction import prediction_runs, predictions
from app.models.project import labels, projects
from app.models.task import tasks
from app.models.user import users
from app.repositories.image_scope import ImageScopeRepository
from app.repositories.prediction import among
from app.repositories.project_image import has_any_annotation
from app.repositories.project_scope import in_job_or_tasks

#: Any number, as long as nothing else takes a lock with it. Whoever holds the lock is the one that works.
WORK_LOCK = 7_301_225

ACTIVE = ("waiting", "running")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _shared_scope(project_id: int, choice: dict) -> Select | None:
    """The pictures of the pool that a filter of Explore matches."""
    if choice["which"] != "chosen":
        return None
    scope = choice["scope"]
    return ImageScopeRepository.filtered_scope(project_id, scope.filters, scope.excluded_image_ids)


def _chosen_images(project_id: int, choice: dict) -> Select:
    """The job images of a choice, with those of approved jobs."""
    stmt = (
        select(images.c.id)
        .select_from(
            images.join(jobs, jobs.c.id == images.c.job_id).join(
                tasks, tasks.c.id == jobs.c.task_id
            )
        )
        .where(
            tasks.c.project_id == project_id,
            tasks.c.is_archived.is_(False),
            jobs.c.is_archived.is_(False),
        )
    )
    if choice["which"] == "unlabelled":
        stmt = stmt.where(~has_any_annotation())
    elif choice["which"] == "tasks":
        stmt = stmt.where(tasks.c.id.in_(choice["task_ids"]))
    elif (shared := _shared_scope(project_id, choice)) is not None:
        stmt = in_job_or_tasks(
            stmt.where(images.c.shared_image_id.in_(select(shared.subquery().c.id))),
            project_id,
            choice["scope"].filters,
        )
    return stmt


def _open_images(project_id: int, choice: dict) -> Select:
    return _chosen_images(project_id, choice).where(jobs.c.status != "approved")


_starter = users.alias("starter")
_stopper = users.alias("stopper")


def _name_of(person):
    return func.coalesce(func.nullif(person.c.full_name, ""), person.c.username)


def _runs() -> Select:
    """Runs with their numbers."""
    of_run = auto_label_images.c.run_id == auto_label_runs.c.id
    is_done = auto_label_images.c.state == "done"
    numbers = (
        select(
            func.count().label("total"),
            func.count().filter(is_done).label("done"),
            func.count().filter(auto_label_images.c.state == "failed").label("failed"),
            func.coalesce(func.sum(auto_label_images.c.found), 0).label("suggested"),
            func.coalesce(func.sum(auto_label_images.c.known), 0).label("known"),
            func.avg(auto_label_images.c.took_ms).filter(is_done).label("average_ms"),
        )
        .where(of_run)
        .lateral("numbers")
    )
    first = auto_label_runs.alias("first")
    ahead = (
        select(func.count())
        .where(first.c.status.in_(ACTIVE), first.c.queued_at < auto_label_runs.c.queued_at)
        .scalar_subquery()
    )
    return select(
        auto_label_runs,
        prediction_runs.c.project_id,
        prediction_runs.c.model_id,
        prediction_runs.c.model_name,
        prediction_runs.c.settings,
        prediction_runs.c.created_at,
        *numbers.c,
        case((auto_label_runs.c.status == "waiting", ahead)).label("ahead"),
        _name_of(_starter).label("created_by_name"),
        _name_of(_stopper).label("stopped_by_name"),
    ).select_from(
        auto_label_runs.join(prediction_runs, prediction_runs.c.id == auto_label_runs.c.id)
        .outerjoin(_starter, _starter.c.id == prediction_runs.c.created_by)
        .outerjoin(_stopper, _stopper.c.id == auto_label_runs.c.stopped_by)
        .join(numbers, literal(True))
    )


class AutoLabelRepository:
    # ------------------------------------------------------------ choosing images

    @staticmethod
    async def count(connection: AsyncConnection, project_id: int, choice: dict) -> dict:
        """How many images a choice comes to, and how many are left out for which reason."""
        chosen = _chosen_images(project_id, choice).add_columns(jobs.c.status).subquery()
        is_approved = chosen.c.status == "approved"
        both = await connection.execute(
            select(func.count().filter(~is_approved), func.count().filter(is_approved)).select_from(
                chosen
            )
        )
        count, approved = both.one()
        outside = 0
        if choice["which"] != "tasks":
            in_a_job = (
                select(images.c.id)
                .select_from(
                    images.join(jobs, jobs.c.id == images.c.job_id).join(
                        tasks, tasks.c.id == jobs.c.task_id
                    )
                )
                .where(
                    images.c.shared_image_id == project_images.c.shared_image_id,
                    tasks.c.project_id == project_id,
                )
                .exists()
            )
            pool = select(func.count()).where(project_images.c.project_id == project_id, ~in_a_job)
            if (shared := _shared_scope(project_id, choice)) is not None:
                pool = pool.where(
                    project_images.c.shared_image_id.in_(select(shared.subquery().c.id))
                )
            outside = (await connection.execute(pool)).scalar_one()
        return {"count": count, "in_approved_jobs": approved, "in_no_task": outside}

    @staticmethod
    async def samples(
        connection: AsyncConnection, project_id: int, choice: dict, seed: str, limit: int
    ) -> list[dict]:
        """A few images of a choice, always the same ones for a seed."""
        ids = _open_images(project_id, choice).subquery()
        stmt = (
            select(
                images.c.id,
                images.c.filename,
                images.c.width,
                images.c.height,
                images.c.s3_key,
            )
            .where(images.c.id.in_(select(ids.c.id)))
            .order_by(func.md5(cast(images.c.id, Text) + seed))
            .limit(limit)
        )
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def is_in_project(connection: AsyncConnection, image_id: UUID, project_id: int) -> bool:
        stmt = (
            select(images.c.id)
            .join(jobs, jobs.c.id == images.c.job_id)
            .join(tasks, tasks.c.id == jobs.c.task_id)
            .where(images.c.id == image_id, tasks.c.project_id == project_id)
        )
        return (await connection.execute(stmt)).first() is not None

    # ------------------------------------------------------------ runs

    @staticmethod
    async def create(
        connection: AsyncConnection,
        *,
        project_id: int,
        user_id: UUID,
        model_id: str,
        model_name: str,
        name: str,
        settings: dict,
        choice: dict,
    ) -> tuple[UUID, int]:
        """A run that waits, with its images. Returns its id and how many images it has."""
        run_id = (
            await connection.execute(
                insert(prediction_runs)
                .values(
                    project_id=project_id,
                    model_id=model_id,
                    model_name=model_name,
                    settings=settings,
                    created_by=user_id,
                )
                .returning(prediction_runs.c.id)
            )
        ).scalar_one()
        await connection.execute(
            insert(auto_label_runs).values(id=run_id, name=name, acts_for=user_id)
        )
        order = func.row_number().over(
            order_by=(tasks.c.id, jobs.c.sequence_number, images.c.sequence_number, images.c.id)
        )
        chosen = _open_images(project_id, choice).with_only_columns(
            literal(run_id, auto_label_images.c.run_id.type), images.c.id, cast(order, Integer)
        )
        result = await connection.execute(
            insert(auto_label_images).from_select(["run_id", "image_id", "position"], chosen)
        )
        return run_id, result.rowcount

    @staticmethod
    async def get(
        connection: AsyncConnection, run_id: UUID, project_id: int | None = None
    ) -> dict | None:
        stmt = _runs().where(auto_label_runs.c.id == run_id)
        if project_id is not None:
            stmt = stmt.where(prediction_runs.c.project_id == project_id)
        row = (await connection.execute(stmt)).mappings().first()
        return dict(row) if row else None

    @staticmethod
    async def list_for_project(
        connection: AsyncConnection,
        project_id: int,
        *,
        is_active: bool,
        search: str | None,
        model_name: str | None,
        person_id: UUID | None,
        limit: int | None = None,
        offset: int = 0,
    ) -> tuple[list[dict], int]:
        """The runs that work or wait, or those that do not, and how many there are of them."""
        conditions = [prediction_runs.c.project_id == project_id]
        is_in_line = auto_label_runs.c.status.in_(ACTIVE)
        conditions.append(is_in_line if is_active else ~is_in_line)
        if search:
            conditions.append(auto_label_runs.c.name.icontains(search, autoescape=True))
        if model_name:
            conditions.append(prediction_runs.c.model_name == model_name)
        if person_id:
            conditions.append(prediction_runs.c.created_by == person_id)
        in_line = (auto_label_runs.c.queued_at, auto_label_runs.c.id)
        newest = (prediction_runs.c.created_at.desc(), auto_label_runs.c.id)
        stmt = _runs().where(*conditions).order_by(*(in_line if is_active else newest))
        rows = await connection.execute(stmt.limit(limit).offset(offset))
        total = await connection.execute(
            select(func.count())
            .select_from(
                auto_label_runs.join(prediction_runs, prediction_runs.c.id == auto_label_runs.c.id)
            )
            .where(*conditions)
        )
        return [dict(row) for row in rows.mappings()], total.scalar_one()

    @staticmethod
    async def model_names(connection: AsyncConnection, project_id: int) -> list[str]:
        stmt = (
            select(prediction_runs.c.model_name)
            .join(auto_label_runs, auto_label_runs.c.id == prediction_runs.c.id)
            .where(prediction_runs.c.project_id == project_id)
            .distinct()
            .order_by(prediction_runs.c.model_name)
        )
        return list((await connection.execute(stmt)).scalars())

    @staticmethod
    async def starters(connection: AsyncConnection, project_id: int) -> list[dict]:
        name = _name_of(users).label("name")
        started = (
            select(prediction_runs.c.created_by)
            .join(auto_label_runs, auto_label_runs.c.id == prediction_runs.c.id)
            .where(prediction_runs.c.project_id == project_id)
        )
        stmt = select(users.c.id, name).where(users.c.id.in_(started)).order_by(name, users.c.id)
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def stop(connection: AsyncConnection, run_id: UUID, user_id: UUID) -> bool:
        """False when it neither works nor waits any more."""
        result = await connection.execute(
            update(auto_label_runs)
            .where(auto_label_runs.c.id == run_id, auto_label_runs.c.status.in_(ACTIVE))
            .values(status="stopped", stopped_by=user_id, finished_at=_now())
        )
        return result.rowcount > 0

    @staticmethod
    async def go_on(
        connection: AsyncConnection, run_id: UUID, user_id: UUID, retry_failed: bool
    ) -> bool:
        """Put a run back at the end of the line. False when it is in the line already or has nothing left to do."""
        # Locked, so that of two people who press the button only one has an effect
        status = await connection.execute(
            select(auto_label_runs.c.status).where(auto_label_runs.c.id == run_id).with_for_update()
        )
        if status.scalar_one() in ACTIVE:
            return False
        if retry_failed:
            await connection.execute(
                update(auto_label_images)
                .where(auto_label_images.c.run_id == run_id, auto_label_images.c.state == "failed")
                .values(state="waiting", error=None, finished_at=None)
            )
        is_left = (
            select(auto_label_images.c.image_id)
            .where(auto_label_images.c.run_id == run_id, auto_label_images.c.state == "waiting")
            .exists()
        )
        result = await connection.execute(
            update(auto_label_runs)
            .where(auto_label_runs.c.id == run_id, is_left)
            .values(
                status="waiting",
                error=None,
                acts_for=user_id,
                stopped_by=None,
                queued_at=_now(),
                finished_at=None,
            )
        )
        return result.rowcount > 0

    # ------------------------------------------------------------ working

    @staticmethod
    async def take_lock(connection: AsyncConnection) -> bool:
        return (await connection.execute(select(func.pg_try_advisory_lock(WORK_LOCK)))).scalar_one()

    @staticmethod
    async def give_lock_back(connection: AsyncConnection) -> None:
        await connection.execute(select(func.pg_advisory_unlock(WORK_LOCK)))

    @staticmethod
    async def next_in_line(connection: AsyncConnection) -> UUID | None:
        """The run to work on: one that a worker had begun, else the one that waits longest."""
        stmt = (
            select(auto_label_runs.c.id)
            .where(auto_label_runs.c.status.in_(ACTIVE))
            .order_by(
                (auto_label_runs.c.status == "waiting"),
                auto_label_runs.c.queued_at,
                auto_label_runs.c.id,
            )
            .limit(1)
        )
        return (await connection.execute(stmt)).scalar()

    @staticmethod
    async def begin(connection: AsyncConnection, run_id: UUID) -> bool:
        """False when somebody stopped it in the meantime."""
        result = await connection.execute(
            update(auto_label_runs)
            .where(auto_label_runs.c.id == run_id, auto_label_runs.c.status.in_(ACTIVE))
            .values(
                status="running", started_at=func.coalesce(auto_label_runs.c.started_at, _now())
            )
        )
        return result.rowcount > 0

    @staticmethod
    async def end(
        connection: AsyncConnection, run_id: UUID, status: str, error: str | None = None
    ) -> None:
        """Only while it works: whoever stopped it has the last word."""
        await connection.execute(
            update(auto_label_runs)
            .where(auto_label_runs.c.id == run_id, auto_label_runs.c.status == "running")
            .values(status=status, error=error and error[:500], finished_at=_now())
        )

    @staticmethod
    async def is_running(connection: AsyncConnection, run_id: UUID) -> bool:
        stmt = select(auto_label_runs.c.status).where(auto_label_runs.c.id == run_id)
        return (await connection.execute(stmt)).scalar() == "running"

    @staticmethod
    async def next_image(connection: AsyncConnection, run_id: UUID) -> dict | None:
        stmt = (
            select(images.c.id, images.c.filename, images.c.s3_key, jobs.c.status)
            .select_from(
                auto_label_images.join(images, images.c.id == auto_label_images.c.image_id).join(
                    jobs, jobs.c.id == images.c.job_id
                )
            )
            .where(auto_label_images.c.run_id == run_id, auto_label_images.c.state == "waiting")
            .order_by(auto_label_images.c.position)
            .limit(1)
        )
        row = (await connection.execute(stmt)).mappings().first()
        return dict(row) if row else None

    @staticmethod
    async def finish_image(
        connection: AsyncConnection, run_id: UUID, image_id: UUID, state: str, **values
    ) -> None:
        if error := values.get("error"):
            values["error"] = error[:300]
        await connection.execute(
            update(auto_label_images)
            .where(auto_label_images.c.run_id == run_id, auto_label_images.c.image_id == image_id)
            .values(state=state, finished_at=_now(), **values)
        )

    @staticmethod
    async def reset_images(
        connection: AsyncConnection, run_id: UUID, image_ids: Collection[UUID]
    ) -> None:
        """Those failed because of the model and not because of themselves, so they are still to do."""
        await connection.execute(
            update(auto_label_images)
            .where(
                auto_label_images.c.run_id == run_id,
                among(auto_label_images.c.image_id, image_ids),
            )
            .values(state="waiting", error=None, finished_at=None)
        )

    @staticmethod
    async def allowed_models(connection: AsyncConnection, project_id: int) -> list[str] | None:
        """The models the project is limited to; None when it may use all."""
        stmt = select(projects.c.allowed_model_ids).where(projects.c.id == project_id)
        return (await connection.execute(stmt)).scalar() or None

    @staticmethod
    async def model_settings(connection: AsyncConnection, project_id: int, model_id: str) -> dict:
        """What the project says about one model."""
        stmt = select(projects.c.model_settings[model_id]).where(projects.c.id == project_id)
        return (await connection.execute(stmt)).scalar() or {}

    # ------------------------------------------------------------ what came of it

    @staticmethod
    async def outcomes(connection: AsyncConnection, run_id: UUID) -> list[dict]:
        """Per label, what became of the suggestions of a run."""
        made = or_(
            *(
                select(table.c.id)
                .where(
                    table.c.prediction_id == predictions.c.id,
                    table.c.label_id == predictions.c.label_id,
                )
                .exists()
                for table in (detections, segmentations)
            )
        )
        state = predictions.c.state
        # One that got another label when it was corrected was wrong, one that only got another shape was not
        is_right = or_(state == "accepted", and_(state == "corrected", made))

        def of(condition, name):
            return func.count().filter(condition).label(name)

        stmt = (
            select(
                predictions.c.label_id,
                labels.c.name,
                labels.c.color,
                func.count().label("suggested"),
                of(state == "accepted", "accepted"),
                of(state == "corrected", "corrected"),
                of(state == "rejected", "rejected"),
                of(state == "open", "open"),
                of(is_right, "right"),
            )
            .join(labels, labels.c.id == predictions.c.label_id)
            .where(predictions.c.run_id == run_id)
            .group_by(predictions.c.label_id, labels.c.name, labels.c.color)
            .order_by(func.count().desc(), labels.c.name)
        )
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def jobs_to_review(
        connection: AsyncConnection, run_id: UUID, limit: int
    ) -> tuple[list[dict], int]:
        """The jobs with the most open suggestions of a run, each with its first image that has one, and how many jobs there are."""
        stmt = (
            select(
                jobs.c.id.label("job_id"),
                jobs.c.sequence_number,
                tasks.c.name.label("task_name"),
                func.count().label("open"),
                func.array_agg(aggregate_order_by(images.c.id, images.c.sequence_number))[1].label(
                    "image_id"
                ),
                func.count().over().label("job_count"),
            )
            .select_from(
                predictions.join(images, images.c.id == predictions.c.image_id)
                .join(jobs, jobs.c.id == images.c.job_id)
                .join(tasks, tasks.c.id == jobs.c.task_id)
            )
            .where(predictions.c.run_id == run_id, predictions.c.state == "open")
            .group_by(jobs.c.id, tasks.c.name)
            .order_by(func.count().desc(), jobs.c.id)
            .limit(limit)
        )
        rows = [dict(row) for row in (await connection.execute(stmt)).mappings()]
        return rows, rows[0]["job_count"] if rows else 0

    @staticmethod
    async def failures(connection: AsyncConnection, run_id: UUID, limit: int) -> list[dict]:
        stmt = (
            select(images.c.filename, auto_label_images.c.error)
            .join(images, images.c.id == auto_label_images.c.image_id)
            .where(auto_label_images.c.run_id == run_id, auto_label_images.c.state == "failed")
            .order_by(auto_label_images.c.position)
            .limit(limit)
        )
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def remove_open(connection: AsyncConnection, run_id: UUID) -> list[UUID]:
        """Delete the suggestions nobody has decided on. Returns the images they were on."""
        return list(
            (
                await connection.execute(
                    predictions.delete()
                    .where(predictions.c.run_id == run_id, predictions.c.state == "open")
                    .returning(predictions.c.image_id)
                )
            ).scalars()
        )

    @staticmethod
    async def runs_of_project(
        connection: AsyncConnection, project_id: int, run_ids: Collection[UUID]
    ) -> list[UUID]:
        stmt = select(prediction_runs.c.id).where(
            prediction_runs.c.project_id == project_id, prediction_runs.c.id.in_(run_ids)
        )
        return list((await connection.execute(stmt)).scalars())

    @staticmethod
    async def pictures(
        connection: AsyncConnection, run_ids: Collection[UUID], limit: int
    ) -> list[dict]:
        """The images each run looked at last, those with a find first; before it found anything, its first ones."""
        looked_at = (
            select(auto_label_images)
            .where(auto_label_images.c.run_id == auto_label_runs.c.id)
            .order_by(
                func.coalesce(auto_label_images.c.found, 0) == 0,
                auto_label_images.c.finished_at.desc().nullslast(),
                auto_label_images.c.position,
            )
            .limit(limit)
            .lateral("looked_at")
        )
        stmt = (
            select(
                looked_at.c.run_id,
                images.c.id,
                images.c.filename,
                images.c.width,
                images.c.height,
                func.coalesce(shared_images.c.file_path, images.c.s3_key).label("file_path"),
            )
            .select_from(
                auto_label_runs.join(looked_at, literal(True))
                .join(images, images.c.id == looked_at.c.image_id)
                .outerjoin(shared_images, shared_images.c.id == images.c.shared_image_id)
            )
            .where(auto_label_runs.c.id.in_(run_ids))
            .order_by(looked_at.c.run_id, looked_at.c.position)
        )
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def largest_shapes(
        connection: AsyncConnection, run_ids: Collection[UUID], image_ids: Collection[UUID], limit
    ) -> list[dict]:
        """The largest suggestions of these runs on each of these images, without rejected ones."""
        size = (predictions.c.x_max - predictions.c.x_min) * (
            predictions.c.y_max - predictions.c.y_min
        )
        ranked = (
            select(
                predictions,
                labels.c.color.label("label_color"),
                labels.c.name.label("label_name"),
                func.row_number()
                .over(
                    partition_by=(predictions.c.run_id, predictions.c.image_id),
                    order_by=size.desc(),
                )
                .label("place"),
            )
            .join(labels, labels.c.id == predictions.c.label_id)
            .where(
                predictions.c.run_id.in_(run_ids),
                among(predictions.c.image_id, image_ids),
                predictions.c.state != "rejected",
            )
            .subquery()
        )
        stmt = select(ranked).where(ranked.c.place <= limit)
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]
