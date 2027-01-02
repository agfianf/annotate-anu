"""Filters that people save under a name to use again."""

from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncConnection

from app.repositories.export import SavedFilterRepository
from app.schemas.export import SavedFilterCreate, SavedFilterUpdate


class SavedFilterService:
    @staticmethod
    async def get(connection: AsyncConnection, project_id: int, filter_id: UUID) -> dict:
        saved = await SavedFilterRepository.get_by_id(connection, filter_id)
        if not saved or saved["project_id"] != project_id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Saved filter not found"
            )
        return saved

    @staticmethod
    async def _require_free_name(
        connection: AsyncConnection, project_id: int, name: str, own_id: UUID | None = None
    ) -> None:
        existing = await SavedFilterRepository.get_by_name(connection, project_id, name)
        if existing and existing["id"] != own_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"There is already a filter called “{name}”. Choose another name",
            )

    @staticmethod
    async def create(
        connection: AsyncConnection, project_id: int, payload: SavedFilterCreate, user_id: UUID
    ) -> dict:
        await SavedFilterService._require_free_name(connection, project_id, payload.name)
        return await SavedFilterRepository.create(
            connection,
            project_id=project_id,
            name=payload.name,
            description=payload.description,
            filter_config=payload.filter_config.model_dump(mode="json"),
            user_id=user_id,
        )

    @staticmethod
    async def update(
        connection: AsyncConnection, project_id: int, filter_id: UUID, payload: SavedFilterUpdate
    ) -> dict:
        await SavedFilterService.get(connection, project_id, filter_id)

        data = payload.model_dump(exclude_unset=True, exclude={"filter_config"})
        if payload.filter_config:
            data["filter_config"] = payload.filter_config.model_dump(mode="json")
        if data.get("name") is None:
            data.pop("name", None)
        else:
            await SavedFilterService._require_free_name(
                connection, project_id, data["name"], own_id=filter_id
            )
        return await SavedFilterRepository.update(connection, filter_id, **data)

    @staticmethod
    async def delete(connection: AsyncConnection, project_id: int, filter_id: UUID) -> None:
        await SavedFilterService.get(connection, project_id, filter_id)
        await SavedFilterRepository.delete(connection, filter_id)
