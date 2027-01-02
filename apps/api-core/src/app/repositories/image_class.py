"""Repository for the classes of whole images: tags by category, and what models suggest for them."""

from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import delete, insert, select, update
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.class_suggestion import class_suggestions
from app.models.data_management import shared_image_tags, shared_images, tag_categories, tags
from app.models.prediction import prediction_runs
from app.models.user import users


def _on(table, project_id: int, shared_image_id: UUID, category_id: UUID | None = None):
    conditions = [table.c.project_id == project_id, table.c.shared_image_id == shared_image_id]
    if category_id:
        conditions.append(table.c.category_id == category_id)
    return conditions


class ImageClassRepository:
    @staticmethod
    async def lock(connection: AsyncConnection, shared_image_id: UUID) -> bool:
        """Hold the image until the transaction ends, so that two answers for it follow each other. False when it is gone."""
        stmt = (
            select(shared_images.c.id)
            .where(shared_images.c.id == shared_image_id)
            .with_for_update(key_share=True)
        )
        return (await connection.execute(stmt)).scalar() is not None

    @staticmethod
    async def choices(
        connection: AsyncConnection, project_id: int, category_id: UUID | None = None
    ) -> list[dict]:
        """The questions of a project with a row for each possible answer, and one without for a question that has none."""
        stmt = (
            select(
                tag_categories.c.id.label("category_id"),
                tag_categories.c.name.label("category_name"),
                tag_categories.c.display_name,
                tags.c.id,
                tags.c.name,
                tags.c.color,
            )
            .select_from(tag_categories.outerjoin(tags, tags.c.category_id == tag_categories.c.id))
            .where(
                tag_categories.c.project_id == project_id,
                tag_categories.c.is_uncategorized.is_(False),
            )
            .order_by(tag_categories.c.sidebar_order, tag_categories.c.name, tags.c.name)
        )
        if category_id:
            stmt = stmt.where(tag_categories.c.id == category_id)
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def answers(
        connection: AsyncConnection, project_id: int, shared_image_id: UUID
    ) -> list[dict]:
        """The tags of an image with who gave them, the newest first."""
        link = shared_image_tags
        stmt = (
            select(
                link.c.category_id,
                link.c.tag_id,
                users.c.full_name.label("by"),
                prediction_runs.c.model_name,
                class_suggestions.c.confidence,
            )
            .select_from(
                link.outerjoin(users, users.c.id == link.c.created_by)
                .outerjoin(class_suggestions, class_suggestions.c.id == link.c.suggestion_id)
                .outerjoin(prediction_runs, prediction_runs.c.id == class_suggestions.c.run_id)
            )
            .where(*_on(link, project_id, shared_image_id))
            .order_by(link.c.created_at.desc(), link.c.id)
        )
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def open_suggestions(
        connection: AsyncConnection, project_id: int, shared_image_id: UUID
    ) -> list[dict]:
        stmt = (
            select(class_suggestions, prediction_runs.c.model_name)
            .join(prediction_runs, prediction_runs.c.id == class_suggestions.c.run_id)
            .where(
                *_on(class_suggestions, project_id, shared_image_id),
                class_suggestions.c.state == "open",
            )
            .order_by(class_suggestions.c.confidence.desc().nulls_last(), class_suggestions.c.id)
        )
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def was_turned_down(
        connection: AsyncConnection,
        project_id: int,
        shared_image_id: UUID,
        tag_id: UUID,
        model_id: str,
    ) -> bool:
        """Whether somebody decided against this answer of this model before."""
        stmt = (
            select(class_suggestions.c.id)
            .where(
                *_on(class_suggestions, project_id, shared_image_id),
                class_suggestions.c.tag_id == tag_id,
                class_suggestions.c.model_id == model_id,
                class_suggestions.c.state.in_(("rejected", "corrected")),
            )
            .limit(1)
        )
        return (await connection.execute(stmt)).first() is not None

    @staticmethod
    async def suggest(connection: AsyncConnection, values: dict) -> None:
        """Store an open suggestion. An earlier one of the same model has to be gone."""
        await connection.execute(insert(class_suggestions).values(**values))

    @staticmethod
    async def remove_open(
        connection: AsyncConnection,
        project_id: int,
        shared_image_id: UUID,
        category_id: UUID,
        model_id: str,
    ) -> None:
        """Forget what this model suggested before, because it answers differently now."""
        await connection.execute(
            delete(class_suggestions).where(
                *_on(class_suggestions, project_id, shared_image_id, category_id),
                class_suggestions.c.model_id == model_id,
                class_suggestions.c.state == "open",
            )
        )

    @staticmethod
    async def set_state(
        connection: AsyncConnection, ids: list[UUID], state: str, user_id: UUID
    ) -> None:
        await connection.execute(
            update(class_suggestions)
            .where(class_suggestions.c.id.in_(ids))
            .values(state=state, decided_by=user_id, decided_at=datetime.now(timezone.utc))
        )

    @staticmethod
    async def answer(
        connection: AsyncConnection,
        project_id: int,
        shared_image_id: UUID,
        category_id: UUID,
        tag_id: UUID | None,
        user_id: UUID,
        suggestion_id: UUID | None = None,
    ) -> None:
        """Make this the only tag of the category on the image. None takes the answer away."""
        here = _on(shared_image_tags, project_id, shared_image_id, category_id)
        await connection.execute(delete(shared_image_tags).where(*here))
        if tag_id is None:
            return
        await connection.execute(
            insert(shared_image_tags).values(
                project_id=project_id,
                shared_image_id=shared_image_id,
                category_id=category_id,
                tag_id=tag_id,
                created_by=user_id,
                suggestion_id=suggestion_id,
            )
        )
