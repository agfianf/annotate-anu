"""Router for taking points out of the polygons of a set, a job, a task or a whole project."""

from typing import Annotated

from fastapi import APIRouter, Depends, status

from app.dependencies.auth import only_reads
from app.dependencies.database import TransactionConn
from app.dependencies.rbac import ProjectPermission
from app.helpers.response_api import JsonResponse
from app.schemas.polygon_simplify import (
    SimplifyPart,
    SimplifyPreview,
    SimplifyPreviewRequest,
    SimplifyRequest,
    SimplifyUndone,
    SimplifyUndoRequest,
)
from app.services.polygon_simplify import PolygonSimplifyService

router = APIRouter(prefix="/api/v1/projects", tags=["Polygons"])

#: A member who is limited to some tasks or jobs may use it too, and reaches only these
Annotator = Annotated[dict, Depends(ProjectPermission("annotator"))]


@router.post(
    "/{project_id}/polygons/simplify/preview", response_model=JsonResponse[SimplifyPreview, None]
)
@only_reads
async def preview_simplifying(
    payload: SimplifyPreviewRequest, project: Annotator, connection: TransactionConn
):
    """How many points the polygons have, and how many they would have with each tolerance. Only reads."""
    data = await PolygonSimplifyService.preview(connection, project, payload)
    return JsonResponse(
        data=data, message=f"{data.polygons} polygon(s)", status_code=status.HTTP_200_OK
    )


@router.post("/{project_id}/polygons/simplify", response_model=JsonResponse[SimplifyPart, None])
async def simplify_polygons(
    payload: SimplifyRequest, project: Annotator, connection: TransactionConn
):
    """Take out the points that hardly change the outlines, for a part of the polygons. Repeat it with `next` as `after` and the same `run_id` until `next` is null.

    Approved jobs are left out, unless `include_approved` is set by somebody who may approve them. The run can be undone for 30 days.
    """
    data = await PolygonSimplifyService.simplify(connection, project, payload)
    return JsonResponse(
        data=data, message=f"Simplified {data.polygons} polygon(s)", status_code=status.HTTP_200_OK
    )


@router.post(
    "/{project_id}/polygons/simplify/undo", response_model=JsonResponse[SimplifyUndone, None]
)
async def undo_simplifying(
    payload: SimplifyUndoRequest, project: Annotator, connection: TransactionConn
):
    """Undo your own run. Polygons that somebody has edited since stay as they are. Repeat it until `is_done`."""
    data = await PolygonSimplifyService.undo(connection, project, payload.run_id)
    return JsonResponse(
        data=data, message=f"Restored {data.restored} polygon(s)", status_code=status.HTTP_200_OK
    )
