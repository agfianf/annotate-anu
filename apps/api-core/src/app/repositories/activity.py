"""Repository layer for reading the raw entries of a project's history. :mod:`app.repositories.history` writes them, and reads them for people."""

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.activity import project_activity


class ProjectActivityRepository:
    """Async repository for project activity operations."""

    @staticmethod
    async def list_for_project(
        connection: AsyncConnection,
        project_id: int,
        limit: int = 365,
        offset: int = 0,
    ) -> list[dict]:
        """List activity for a project, ordered by most recent first."""
        query = (
            select(project_activity)
            .where(project_activity.c.project_id == project_id)
            .order_by(project_activity.c.created_at.desc(), project_activity.c.id.desc())
            .limit(limit)
            .offset(offset)
        )
        result = await connection.execute(query)
        return [dict(row._mapping) for row in result.fetchall()]

    @staticmethod
    async def count_for_project(
        connection: AsyncConnection,
        project_id: int,
    ) -> int:
        """Count total activity entries for a project."""
        query = select(func.count()).where(project_activity.c.project_id == project_id)
        result = await connection.execute(query)
        return result.scalar() or 0
