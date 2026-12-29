"""Imports from a CVAT server. For admins who signed in with their password: the server calls the address they type, and writes what it gets to the file share."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.auth import get_signed_in_admin
from app.dependencies.database import TransactionConn, get_async_conn
from app.helpers.response_api import JsonResponse
from app.schemas.auth import UserBase
from app.schemas.cvat_import import (
    CvatImportDetails,
    CvatImportStart,
    CvatImportSummary,
    CvatProjects,
    CvatSignIn,
)
from app.services.cvat_import_run import CvatImportRunService

router = APIRouter(prefix="/api/v1/cvat-imports", tags=["Import from CVAT"])

Admin = Annotated[UserBase, Depends(get_signed_in_admin)]
#: The request's connection, which the service closes before it calls CVAT
ReleasedConn = Annotated[AsyncConnection, Depends(get_async_conn)]


@router.post("/projects", response_model=JsonResponse[CvatProjects, None])
async def list_cvat_projects(payload: CvatSignIn, _: Admin, connection: ReleasedConn):
    """The projects an account may see on a CVAT server. The sign-in is not kept."""
    result = await CvatImportRunService.projects(connection, payload)
    return JsonResponse(
        data=result, message=f"{len(result.projects)} project(s)", status_code=status.HTTP_200_OK
    )


@router.post("", response_model=JsonResponse[CvatImportDetails, None])
async def start_import(payload: CvatImportStart, admin: Admin, connection: ReleasedConn):
    """Check projects, or bring them over, in the background. The password is kept encrypted until that is over."""
    result = await CvatImportRunService.start(connection, payload, admin.id)
    return JsonResponse(
        data=result, message="It is in the line", status_code=status.HTTP_201_CREATED
    )


@router.get("", response_model=JsonResponse[list[CvatImportSummary], None])
async def list_imports(_: Admin, connection: TransactionConn):
    """The latest checks and imports."""
    result = await CvatImportRunService.latest(connection)
    return JsonResponse(
        data=result, message=f"{len(result)} import(s)", status_code=status.HTTP_200_OK
    )


@router.get("/{import_id}", response_model=JsonResponse[CvatImportDetails, None])
async def get_import(import_id: UUID, _: Admin, connection: TransactionConn):
    result = await CvatImportRunService.get(connection, import_id)
    return JsonResponse(data=result, message="Import found", status_code=status.HTTP_200_OK)


@router.post("/{import_id}/stop", response_model=JsonResponse[CvatImportDetails, None])
async def stop_import(import_id: UUID, _: Admin, connection: TransactionConn):
    """Stop it. Projects that came over stay."""
    result = await CvatImportRunService.stop(connection, import_id)
    return JsonResponse(data=result, message="Stopped", status_code=status.HTTP_200_OK)
