"""Repository for suggestions of models. A suggestion becomes a label by `accept` here or, one at a time, by saving a label that names it."""

from collections.abc import Iterable
from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import (
    ARRAY,
    ColumnElement,
    Integer,
    Select,
    Uuid,
    and_,
    any_,
    cast,
    delete,
    func,
    insert,
    literal,
    or_,
    select,
    text,
    update,
)
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.annotation import detections, segmentations
from app.models.image import images
from app.models.prediction import prediction_runs, predictions

LABEL_TABLES = {"detections": detections, "segmentations": segmentations}

#: Confidence in whole percent. The bit on top is for shares such as 0.29, which times 100 is a hair below 29.
PERCENT = cast(func.floor(predictions.c.confidence * 100 + 1e-6), Integer)


def among(column, ids: Iterable[UUID]) -> ColumnElement[bool]:
    """`column IN ids` with one parameter however many ids there are."""
    return column == any_(literal(list(ids), ARRAY(Uuid)))


def _open_in_job(
    job_id: int,
    min_percent: int | None = None,
    model_id: str | None = None,
    label_ids: list[UUID] | None = None,
    image_ids: list[UUID] | None = None,
) -> ColumnElement[bool]:
    conditions = [
        predictions.c.state == "open",
        predictions.c.image_id.in_(select(images.c.id).where(images.c.job_id == job_id)),
    ]
    if min_percent is not None:
        conditions.append(PERCENT >= min_percent)
    if model_id is not None:
        conditions.append(
            predictions.c.run_id.in_(
                select(prediction_runs.c.id).where(prediction_runs.c.model_id == model_id)
            )
        )
    if label_ids is not None:
        conditions.append(among(predictions.c.label_id, label_ids))
    if image_ids is not None:
        conditions.append(among(predictions.c.image_id, image_ids))
    return and_(*conditions)


def _has_label() -> ColumnElement[bool]:
    """Whether a label was made from the suggestion and is still there."""
    return or_(
        *(
            select(table.c.id).where(table.c.prediction_id == predictions.c.id).exists()
            for table in LABEL_TABLES.values()
        )
    )


def _decided(state: str, user_id: UUID | None) -> dict:
    return {
        "state": state,
        "decided_by": user_id if state != "open" else None,
        "decided_at": datetime.now(timezone.utc) if state != "open" else None,
    }


class PredictionRepository:
    @staticmethod
    async def run_of_project(
        connection: AsyncConnection, project_id: int, user_id: UUID, run: dict
    ) -> dict:
        """The run with this id, stored now if it is new. It may belong to another project or user, which the caller has to refuse."""
        await connection.execute(
            pg_insert(prediction_runs)
            .values(**run, project_id=project_id, created_by=user_id)
            .on_conflict_do_nothing(index_elements=["id"])
        )
        stmt = select(prediction_runs).where(prediction_runs.c.id == run["id"])
        return dict((await connection.execute(stmt)).mappings().one())

    @staticmethod
    async def create_many(
        connection: AsyncConnection, run_id: UUID, image_id: UUID, items: list[dict]
    ) -> list[UUID]:
        ids: list[UUID] = []
        for start in range(0, len(items), 500):
            rows = [
                {**item, "run_id": run_id, "image_id": image_id}
                for item in items[start : start + 500]
            ]
            stmt = insert(predictions).values(rows).returning(predictions.c.id)
            ids.extend((await connection.execute(stmt)).scalars())
        return ids

    @staticmethod
    async def open_of_images(
        connection: AsyncConnection, image_ids: list[UUID]
    ) -> dict[UUID, list[dict]]:
        """What is still open on these images, by image, the surest first. Images without any are left out."""
        stmt = (
            select(
                predictions,
                prediction_runs.c.model_id,
                prediction_runs.c.model_name,
                prediction_runs.c.created_at,
            )
            .join(prediction_runs, prediction_runs.c.id == predictions.c.run_id)
            .where(among(predictions.c.image_id, image_ids), predictions.c.state == "open")
            .order_by(predictions.c.confidence.desc().nullslast(), predictions.c.id)
        )
        rows: dict[UUID, list[dict]] = {}
        for row in (await connection.execute(stmt)).mappings():
            rows.setdefault(row["image_id"], []).append(dict(row))
        return rows

    @staticmethod
    async def shapes_of_image(
        connection: AsyncConnection, image_id: UUID, label_ids: set[UUID]
    ) -> list[dict]:
        """Everything with one of these labels that is on the image or was suggested for it, with `state` empty for labels. A corrected suggestion is left out once the label made from it is gone."""
        box = ("x_min", "y_min", "x_max", "y_max")

        def of(table, prefix="", **extra) -> Select:
            corners = [table.c[f"{prefix}{corner}"].label(corner) for corner in box]
            return select(table.c.label_id, *corners, *extra.values()).where(
                table.c.image_id == image_id, table.c.label_id.in_(label_ids)
            )

        shapes = []
        for stmt in (
            of(detections),
            of(segmentations, "bbox_", polygon=segmentations.c.polygon).where(
                segmentations.c.bbox_x_min.isnot(None)
            ),
            of(predictions, polygon=predictions.c.polygon, state=predictions.c.state).where(
                or_(predictions.c.state != "corrected", _has_label())
            ),
        ):
            for row in (await connection.execute(stmt)).mappings():
                shapes.append({"polygon": None, "state": None, **row})
        return shapes

    @staticmethod
    async def summary(connection: AsyncConnection, job_id: int) -> dict:
        is_open = _open_in_job(job_id)
        per_image = await connection.execute(
            select(predictions.c.image_id, func.count())
            .where(is_open)
            .group_by(predictions.c.image_id)
        )
        per_percent = await connection.execute(
            select(predictions.c.label_id, PERCENT, func.count())
            .where(is_open)
            .group_by(predictions.c.label_id, PERCENT)
        )
        per_model = await connection.execute(
            select(
                prediction_runs.c.model_id,
                func.max(prediction_runs.c.model_name).label("model_name"),
                func.count().label("open"),
            )
            .select_from(
                predictions.join(prediction_runs, prediction_runs.c.id == predictions.c.run_id)
            )
            .where(is_open)
            .group_by(prediction_runs.c.model_id)
            .order_by(func.count().desc(), prediction_runs.c.model_id)
        )
        without, labels = 0, {}
        for label_id, percent, count in per_percent:
            label = labels.setdefault(
                label_id, {"label_id": label_id, "open": 0, "by_percent": [0] * 101}
            )
            label["open"] += count
            if percent is None:
                without += count
            else:
                label["by_percent"][percent] = count
        counts = {image_id: count for image_id, count in per_image}
        return {
            "open": sum(counts.values()),
            "images": counts,
            "by_percent": [sum(at) for at in zip(*(x["by_percent"] for x in labels.values()))]
            or [0] * 101,
            "without_confidence": without,
            "labels": sorted(labels.values(), key=lambda label: -label["open"]),
            "models": [dict(row) for row in per_model.mappings()],
        }

    @staticmethod
    async def around(
        connection: AsyncConnection, job_id: int, percent: int, label_ids: list[UUID] | None, limit
    ) -> tuple[int, list[dict], list[dict]]:
        """On how many images there are open suggestions from this confidence up, and the nearest ones above and below it, each with the size of its image."""
        is_open = _open_in_job(job_id, label_ids=label_ids)
        count = select(func.count(predictions.c.image_id.distinct())).where(
            is_open, PERCENT >= percent
        )
        nearest = (
            select(predictions, images.c.width, images.c.height)
            .join(images, images.c.id == predictions.c.image_id)
            .where(is_open)
            .limit(limit)
        )
        confidence = predictions.c.confidence
        above = nearest.where(PERCENT >= percent).order_by(confidence, predictions.c.id)
        below = nearest.where(PERCENT < percent).order_by(confidence.desc(), predictions.c.id)
        return (
            (await connection.execute(count)).scalar_one(),
            [dict(row) for row in (await connection.execute(above)).mappings()],
            [dict(row) for row in (await connection.execute(below)).mappings()],
        )

    @staticmethod
    async def crop_source(
        connection: AsyncConnection, job_id: int, prediction_id: UUID
    ) -> dict | None:
        """One suggestion of the job and the file its pixels come from."""
        stmt = (
            select(predictions, images.c.width, images.c.height, images.c.s3_key)
            .join(images, images.c.id == predictions.c.image_id)
            .where(predictions.c.id == prediction_id, images.c.job_id == job_id)
        )
        row = (await connection.execute(stmt)).mappings().first()
        return dict(row) if row else None

    @staticmethod
    async def images_with_open(connection: AsyncConnection, job_id: int, **which) -> list[UUID]:
        stmt = select(predictions.c.image_id).where(_open_in_job(job_id, **which)).distinct()
        return list((await connection.execute(stmt)).scalars())

    @staticmethod
    async def decide(
        connection: AsyncConnection, job_id: int, state: str, user_id: UUID, **which
    ) -> dict[UUID, UUID]:
        """Give the open suggestions this state. Returns the image of each."""
        stmt = (
            update(predictions)
            .where(_open_in_job(job_id, **which))
            .values(**_decided(state, user_id))
            .returning(predictions.c.id, predictions.c.image_id)
        )
        return {row.id: row.image_id for row in await connection.execute(stmt)}

    @staticmethod
    async def make_labels(connection: AsyncConnection, ids: list[UUID], user_id: UUID) -> int:
        """Store these suggestions as labels, as the web app would have done one by one. Returns how many there are."""
        made = 0
        shared = {
            "image_id": predictions.c.image_id,
            "label_id": predictions.c.label_id,
            "confidence": predictions.c.confidence,
            "source": literal("model:") + func.left(prediction_runs.c.model_id, 44),
            "attributes": text("""'{"isAutoGenerated": true}'::jsonb"""),
            "prediction_id": predictions.c.id,
            "created_by": literal(user_id, Uuid),
        }
        box = {corner: predictions.c[corner] for corner in ("x_min", "y_min", "x_max", "y_max")}
        for table, is_kind, shape in (
            (detections, predictions.c.polygon.is_(None), box),
            (
                segmentations,
                predictions.c.polygon.isnot(None),
                {
                    "polygon": predictions.c.polygon,
                    **{f"bbox_{corner}": column for corner, column in box.items()},
                },
            ),
        ):
            values = shared | shape
            stmt = (
                select(*values.values())
                .select_from(
                    predictions.join(prediction_runs, prediction_runs.c.id == predictions.c.run_id)
                )
                .where(among(predictions.c.id, ids), is_kind)
            )
            made += (
                await connection.execute(insert(table).from_select(list(values), stmt))
            ).rowcount
        return made

    @staticmethod
    async def take_back(
        connection: AsyncConnection, job_id: int, ids: list[UUID], user_id: UUID
    ) -> tuple[dict[UUID, UUID], int]:
        """Open these suggestions of the job again and delete the labels made from them, except labels somebody has changed since and suggestions that somebody else decided about last. Returns the image of each, and how many labels were deleted."""
        is_edited = or_(
            *(
                select(table.c.id)
                .where(
                    table.c.prediction_id == predictions.c.id,
                    table.c.updated_at > table.c.created_at,
                )
                .exists()
                for table in LABEL_TABLES.values()
            )
        )
        stmt = (
            update(predictions)
            .where(
                among(predictions.c.id, ids),
                ~is_edited,
                predictions.c.image_id.in_(select(images.c.id).where(images.c.job_id == job_id)),
                predictions.c.state.in_(("accepted", "rejected")),
                predictions.c.decided_by == user_id,
            )
            .values(**_decided("open", None))
            .returning(predictions.c.id, predictions.c.image_id)
        )
        opened = {row.id: row.image_id for row in await connection.execute(stmt)}
        deleted = 0
        for table in LABEL_TABLES.values():
            stmt = delete(table).where(among(table.c.prediction_id, opened))
            deleted += (await connection.execute(stmt)).rowcount
        return opened, deleted

    @staticmethod
    async def linkable(
        connection: AsyncConnection, kind: str, image_id: UUID, ids: set[UUID]
    ) -> dict[UUID, UUID | None]:
        """Those of these suggestions that are on the image and can become this kind of label, each with the label already made from it.

        A suggested box may have become a polygon, when a part of it was cut off. A suggestion is one label at most, whatever its kind.
        """
        table = LABEL_TABLES[kind]
        (other,) = (other for name, other in LABEL_TABLES.items() if name != kind)
        stmt = (
            select(predictions.c.id, table.c.id.label("made"))
            .select_from(predictions.outerjoin(table, table.c.prediction_id == predictions.c.id))
            .where(
                predictions.c.image_id == image_id,
                predictions.c.id.in_(ids),
                or_(predictions.c.polygon.is_(None), kind != "detections"),
                ~select(other.c.id).where(other.c.prediction_id == predictions.c.id).exists(),
            )
        )
        return {row.id: row.made for row in await connection.execute(stmt)}

    @staticmethod
    async def by_ids(connection: AsyncConnection, ids: Iterable[UUID]) -> list[dict]:
        stmt = select(predictions).where(among(predictions.c.id, ids))
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def set_state(
        connection: AsyncConnection, ids: list[UUID], state: str, user_id: UUID | None
    ) -> None:
        """Leaves alone those that have the state, so that it stays known who decided and when."""
        if ids:
            await connection.execute(
                update(predictions)
                .where(among(predictions.c.id, ids), predictions.c.state != state)
                .values(**_decided(state, user_id))
            )

    @staticmethod
    async def reject_on_image(
        connection: AsyncConnection, image_id: UUID, ids: list[UUID], user_id: UUID | None
    ) -> int:
        """Reject those that are still open. One that a colleague accepted in the meantime stays accepted."""
        result = await connection.execute(
            update(predictions)
            .where(
                predictions.c.image_id == image_id,
                among(predictions.c.id, ids),
                predictions.c.state == "open",
            )
            .values(**_decided("rejected", user_id))
        )
        return result.rowcount

    @staticmethod
    async def reopen_on_image(connection: AsyncConnection, image_id: UUID, ids: list[UUID]) -> int:
        """Open them again, except those that a label was made from."""
        result = await connection.execute(
            update(predictions)
            .where(predictions.c.image_id == image_id, among(predictions.c.id, ids), ~_has_label())
            .values(**_decided("open", None))
        )
        return result.rowcount

    @staticmethod
    async def reject_labels(
        connection: AsyncConnection,
        kind: str,
        image_id: UUID,
        label_row_ids: list[UUID],
        user_id: UUID | None,
    ) -> None:
        """Somebody deletes these labels: the suggestions they were made from were wrong after all."""
        table = LABEL_TABLES[kind]
        made_from = select(table.c.prediction_id).where(
            table.c.image_id == image_id,
            among(table.c.id, label_row_ids),
            table.c.prediction_id.isnot(None),
        )
        await connection.execute(
            update(predictions)
            .where(predictions.c.id.in_(made_from))
            .values(**_decided("rejected", user_id))
        )

    @staticmethod
    async def compare_labels(
        connection: AsyncConnection, segmentation_ids: list[UUID], user_id: UUID | None
    ) -> None:
        """After these outlines got another label without going through a save: their suggestions count as corrected."""
        same = segmentations.c.label_id == predictions.c.label_id
        await connection.execute(
            update(predictions)
            .where(
                segmentations.c.prediction_id == predictions.c.id,
                among(segmentations.c.id, segmentation_ids),
                ~same,
                predictions.c.state != "corrected",
            )
            .values(**_decided("corrected", user_id))
        )
