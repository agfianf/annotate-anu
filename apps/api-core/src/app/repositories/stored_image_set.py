"""Reads and writes the temporary sets of a project."""

from collections.abc import Collection, Sequence
from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import cast, delete, func, insert, select, update
from sqlalchemy.dialects.postgresql import insert as upsert
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.image_set import (
    image_set_additions,
    image_set_images,
    image_set_limits,
    image_set_opened,
    image_sets,
)
from app.models.user import users
from app.repositories.prediction import among


class StoredImageSetRepository:
    @staticmethod
    async def of_project(
        connection: AsyncConnection, project_id: int, user_id: UUID, set_id: UUID | None = None
    ) -> list[dict]:
        """The sets of a project, or this one of it, with who made them and how many images this user opened."""
        opened = (
            select(func.count())
            .select_from(image_set_opened)
            .where(
                image_set_opened.c.set_id == image_sets.c.id,
                image_set_opened.c.user_id == user_id,
            )
            .correlate(image_sets)
            .scalar_subquery()
        )
        stmt = (
            select(
                image_sets,
                func.coalesce(func.nullif(users.c.full_name, ""), users.c.username).label(
                    "made_by"
                ),
                opened.label("opened_count"),
            )
            .select_from(image_sets.outerjoin(users, users.c.id == image_sets.c.created_by))
            .where(image_sets.c.project_id == project_id)
            .order_by(image_sets.c.created_at.desc(), image_sets.c.id)
        )
        if set_id is not None:
            stmt = stmt.where(image_sets.c.id == set_id)
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def count(connection: AsyncConnection, project_id: int) -> int:
        stmt = select(func.count()).where(image_sets.c.project_id == project_id)
        return await connection.scalar(stmt) or 0

    @staticmethod
    async def limit(connection: AsyncConnection, project_id: int) -> int | None:
        """The number that a maintainer chose, if any did."""
        stmt = select(image_set_limits.c.max_sets).where(
            image_set_limits.c.project_id == project_id
        )
        return await connection.scalar(stmt)

    @staticmethod
    async def set_limit(connection: AsyncConnection, project_id: int, max_sets: int) -> None:
        stmt = upsert(image_set_limits).values(project_id=project_id, max_sets=max_sets)
        await connection.execute(
            stmt.on_conflict_do_update(
                index_elements=[image_set_limits.c.project_id], set_={"max_sets": max_sets}
            )
        )

    @staticmethod
    async def lock(connection: AsyncConnection, project_id: int, set_id: UUID) -> dict | None:
        """The set, which nobody else can change until this transaction ends."""
        stmt = (
            select(image_sets)
            .where(image_sets.c.id == set_id, image_sets.c.project_id == project_id)
            .with_for_update()
        )
        row = (await connection.execute(stmt)).mappings().first()
        return dict(row) if row else None

    @staticmethod
    async def create(connection: AsyncConnection, **values) -> UUID:
        stmt = insert(image_sets).values(**values).returning(image_sets.c.id)
        return (await connection.execute(stmt)).scalar_one()

    @staticmethod
    async def update(connection: AsyncConnection, set_id: UUID, **values) -> None:
        await connection.execute(
            update(image_sets).where(image_sets.c.id == set_id).values(**values)
        )

    @staticmethod
    async def makers(
        connection: AsyncConnection, project_id: int, set_ids: Collection[UUID]
    ) -> dict[UUID, dict]:
        """The names of those of these sets that are in the project, and who made them. Nobody else can change them until this transaction ends."""
        stmt = (
            select(image_sets.c.id, image_sets.c.name, image_sets.c.created_by)
            .where(image_sets.c.project_id == project_id, among(image_sets.c.id, set_ids))
            .order_by(image_sets.c.id)
            .with_for_update()
        )
        return {row["id"]: dict(row) for row in (await connection.execute(stmt)).mappings()}

    @staticmethod
    async def delete(connection: AsyncConnection, set_ids: Collection[UUID]) -> None:
        await connection.execute(delete(image_sets).where(among(image_sets.c.id, set_ids)))

    @staticmethod
    async def content(connection: AsyncConnection, set_id: UUID) -> list[dict]:
        """Each image of each addition, in the order in which they came. An image that was asked for twice is there twice."""
        stmt = (
            select(
                image_set_images.c.addition_id,
                image_set_images.c.image_id,
                image_set_images.c.matches,
                image_set_additions.c.why,
            )
            .select_from(
                image_set_images.join(
                    image_set_additions,
                    image_set_additions.c.id == image_set_images.c.addition_id,
                )
            )
            .where(image_set_additions.c.set_id == set_id)
            .order_by(image_set_images.c.addition_id, image_set_images.c.position)
        )
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def left_out(connection: AsyncConnection, set_id: UUID) -> dict:
        stmt = select(
            *(
                func.coalesce(func.sum(image_set_additions.c[name]), 0).label(name)
                for name in ("without_job", "over_limit")
            )
        ).where(image_set_additions.c.set_id == set_id)
        return dict((await connection.execute(stmt)).mappings().one())

    @staticmethod
    async def add(
        connection: AsyncConnection, images: Sequence[tuple[UUID, list[UUID]]], **values
    ) -> int:
        """Stores an addition with its images and the matches on each. Returns its ID."""
        stmt = insert(image_set_additions).values(**values).returning(image_set_additions.c.id)
        addition_id = (await connection.execute(stmt)).scalar_one()
        rows = [
            {
                "addition_id": addition_id,
                "image_id": image_id,
                "position": position,
                "matches": matches,
            }
            for position, (image_id, matches) in enumerate(images)
        ]
        await connection.execute(insert(image_set_images), rows)
        return addition_id

    @staticmethod
    async def additions(connection: AsyncConnection, set_id: UUID) -> list[dict]:
        """The oldest first."""
        stmt = (
            select(image_set_additions)
            .where(image_set_additions.c.set_id == set_id)
            .order_by(image_set_additions.c.id)
        )
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def remove_addition(connection: AsyncConnection, addition_id: int) -> None:
        await connection.execute(
            delete(image_set_additions).where(image_set_additions.c.id == addition_id)
        )

    @staticmethod
    async def opened(connection: AsyncConnection, set_id: UUID, user_id: UUID) -> list[UUID]:
        stmt = select(image_set_opened.c.image_id).where(
            image_set_opened.c.set_id == set_id, image_set_opened.c.user_id == user_id
        )
        return list((await connection.execute(stmt)).scalars())

    @staticmethod
    async def mark_opened(
        connection: AsyncConnection, set_id: UUID, user_id: UUID, image_ids: Sequence[UUID]
    ) -> None:
        """Counts those of these images that are in the set."""
        inside = (
            select(image_set_images.c.image_id)
            .select_from(
                image_set_images.join(
                    image_set_additions,
                    image_set_additions.c.id == image_set_images.c.addition_id,
                )
            )
            .where(
                image_set_additions.c.set_id == set_id,
                among(image_set_images.c.image_id, image_ids),
            )
            .distinct()
            .subquery()
        )
        values = {"set_id": set_id, "user_id": user_id}
        columns = [image_set_opened.c[name] for name in values]
        rows = select(
            *(
                cast(value, column.type)
                for value, column in zip(values.values(), columns, strict=True)
            ),
            inside.c.image_id,
        )
        await connection.execute(
            upsert(image_set_opened)
            .from_select([*values, "image_id"], rows)
            .on_conflict_do_nothing()
        )

    @staticmethod
    async def forget_opened(
        connection: AsyncConnection, set_id: UUID, image_ids: Collection[UUID]
    ) -> None:
        await connection.execute(
            delete(image_set_opened).where(
                image_set_opened.c.set_id == set_id,
                among(image_set_opened.c.image_id, list(image_ids)),
            )
        )

    @staticmethod
    async def touch(connection: AsyncConnection, set_id: UUID, unused_since: datetime) -> None:
        """Somebody is in the set. One in the archive stays there, also when it went there by itself."""
        await connection.execute(
            update(image_sets)
            .where(
                image_sets.c.id == set_id,
                image_sets.c.archived_at.is_(None),
                image_sets.c.used_at > unused_since,
            )
            .values(used_at=datetime.now(timezone.utc))
        )
