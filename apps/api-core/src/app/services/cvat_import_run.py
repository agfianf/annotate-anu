"""Imports from CVAT that are started in the app: what is on the server, starting, following and stopping."""

from collections import Counter
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncConnection

from app.helpers.errors import RefusalError
from app.integrations.cvat_api import CvatApi
from app.repositories.cvat_import import CvatImportRepository
from app.repositories.cvat_import_run import CvatImportRunRepository
from app.schemas.cvat_import import (
    CvatImportDetails,
    CvatImportStart,
    CvatImportSummary,
    CvatProject,
    CvatProjects,
    CvatSignIn,
)
from app.services.cvat_import import find_here
from app.services.storage_s3 import encrypt_secret
from app.services.task_queue import commit_and_queue

SHOWN = 20


def _api(sign_in: CvatSignIn) -> CvatApi:
    return CvatApi(sign_in.address, sign_in.username, sign_in.password.get_secret_value())


def _described(row: dict, projects: list[dict]) -> dict:
    return {
        **row,
        "started_by": row["started_by_name"],
        "project_count": len(projects),
        "states": Counter(project["state"] for project in projects),
    }


class CvatImportRunService:
    @staticmethod
    async def projects(connection: AsyncConnection, sign_in: CvatSignIn) -> CvatProjects:
        """What the account may see on the CVAT server. Closes the connection, because CVAT can take minutes and nothing is read any more."""
        known = await CvatImportRepository.imported_projects(connection)
        await connection.close()
        try:
            async with _api(sign_in) as api:
                found, address = await api.projects(), api.address
        except RefusalError as refused:
            raise HTTPException(400, str(refused)) from None
        here = {project["id"]: find_here(known, project, address) for project in found}
        return CvatProjects(
            address=address,
            projects=[
                CvatProject(
                    id=project["id"],
                    name=project["name"],
                    tasks=project["tasks"],
                    images=project["images"],
                    updated_at=project["updated_date"],
                    project_id=there["id"] if (there := here[project["id"]]) else None,
                )
                for project in found
            ],
        )

    @staticmethod
    async def start(
        connection: AsyncConnection, payload: CvatImportStart, user_id: UUID
    ) -> CvatImportDetails:
        """Sign in to CVAT to see that it works, and put the import in the line. Closes the connection while CVAT answers, and takes another one afterwards."""
        await connection.close()
        try:
            async with _api(payload) as api:
                await api.sign_in()
                address = api.address
        except RefusalError as refused:
            raise HTTPException(400, str(refused)) from None
        async with connection.engine.connect() as connection:
            import_id = await CvatImportRunRepository.create(
                connection,
                {
                    "address": address,
                    "username": payload.username,
                    "secret": encrypt_secret(payload.password.get_secret_value()),
                    "is_check": payload.is_check,
                    "allow_missing_files": payload.allow_missing_files,
                    "started_by": user_id,
                },
                [{"cvat_id": project.id, "name": project.name} for project in payload.projects],
            )
            from app.tasks.cvat_import import work_on_cvat_imports

            if not await commit_and_queue(connection, work_on_cvat_imports):
                await CvatImportRunRepository.finish(
                    connection, import_id, "failed", "The background workers cannot be reached"
                )
                await connection.commit()
            return await CvatImportRunService.get(connection, import_id)

    @staticmethod
    async def get(connection: AsyncConnection, import_id: UUID) -> CvatImportDetails:
        row = await CvatImportRunRepository.get(connection, import_id)
        if not row:
            raise HTTPException(404, "Import not found")
        projects = await CvatImportRunRepository.projects(connection, [import_id])
        return CvatImportDetails(**_described(row, projects), projects=projects)

    @staticmethod
    async def latest(connection: AsyncConnection) -> list[CvatImportSummary]:
        rows = await CvatImportRunRepository.latest(connection, SHOWN)
        projects = await CvatImportRunRepository.projects(connection, [row["id"] for row in rows])
        return [
            CvatImportSummary(
                **_described(row, [one for one in projects if one["import_id"] == row["id"]])
            )
            for row in rows
        ]

    @staticmethod
    async def stop(connection: AsyncConnection, import_id: UUID) -> CvatImportDetails:
        """Stop it. Projects that came over stay, and so do the pictures, for the next try."""
        await CvatImportRunRepository.finish(connection, import_id, "stopped")
        return await CvatImportRunService.get(connection, import_id)
