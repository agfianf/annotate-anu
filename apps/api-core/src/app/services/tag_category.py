"""Transactional category removal; transaction ownership remains with the request."""

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncConnection

from app.repositories.tag import TagRepository
from app.repositories.tag_category import TagCategoryRepository


class TagCategoryService:
    @staticmethod
    async def delete(
        connection: AsyncConnection, category_id: UUID, project_id: int, delete_tags: bool = False
    ) -> bool:
        category = await TagCategoryRepository.get_by_id(connection, category_id, project_id)
        if not category:
            return False
        if category["name"] == "uncategorized":
            raise ValueError("The Uncategorized category cannot be removed.")
        if delete_tags:
            await TagCategoryRepository.delete_children(connection, category_id, project_id)
        else:
            target = await TagRepository.get_uncategorized_category(connection, project_id)
            if not target:
                target = await TagCategoryRepository.create(
                    connection,
                    project_id,
                    {"name": "uncategorized", "display_name": "Uncategorized", "color": "#6B7280"},
                )
            await TagCategoryRepository.move_children(
                connection, category_id, target["id"], project_id
            )
        return await TagCategoryRepository.delete(connection, category_id, project_id)
