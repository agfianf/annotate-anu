"""Router for who did what in a project."""

from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query, status

from app.dependencies.database import TransactionConn
from app.dependencies.rbac import ProjectPermission
from app.helpers.response_api import JsonResponse
from app.schemas.history import HistoryKind, HistoryPage
from app.services.project_history import ProjectHistoryService

router = APIRouter(prefix="/api/v1/projects", tags=["History"])


@router.get("/{project_id}/history", response_model=JsonResponse[HistoryPage, None])
async def read_history(
    project: Annotated[dict, Depends(ProjectPermission("viewer"))],
    connection: TransactionConn,
    kind: Annotated[
        HistoryKind | None,
        Query(description="work: tasks and jobs, data: everything else but annotations"),
    ] = None,
    mine: Annotated[
        bool, Query(description="Only what the caller did, and what happened to their jobs")
    ] = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
    before: Annotated[str | None, Query(description="`next` of the page before")] = None,
    time_zone: Annotated[
        ZoneInfo, Query(description="Where a day begins and ends, such as Asia/Jakarta")
    ] = ZoneInfo("UTC"),
):
    """Who did what, the latest first. Work on annotations is one entry for a person, a job and a day; how much it was is for that person and for maintainers.

    A member limited to some tasks or jobs gets what is about those, and nothing of the kind `data`.
    """
    page = await ProjectHistoryService.page(
        connection,
        project,
        kind=kind,
        mine=mine,
        limit=limit,
        before=before,
        time_zone=time_zone,
    )
    return JsonResponse(
        data=page, message=f"Found {len(page.entries)} entries", status_code=status.HTTP_200_OK
    )
