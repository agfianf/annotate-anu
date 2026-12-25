"""Models that look at many images on the server. What they find waits as suggestions."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, status

from app.dependencies.auth import get_current_active_user, only_reads
from app.dependencies.database import TransactionConn
from app.dependencies.previews import PreviewLimit, SessionPreviewIds
from app.dependencies.rbac import ProjectPermission
from app.helpers.response_api import JsonResponse
from app.schemas.auth import UserBase
from app.schemas.auto_label import (
    AutoLabelDetails,
    AutoLabelRun,
    AutoLabelRuns,
    AutoLabelStart,
    ContinueRequest,
    RemovedSuggestions,
    SelectionRequest,
    SelectionResponse,
    TryRequest,
    TryResponse,
)
from app.schemas.preview import PreviewPicture
from app.services.auto_label import AutoLabelService

router = APIRouter(prefix="/api/v1/projects/{project_id}/auto-label", tags=["Auto-label"])

CurrentUser = Annotated[UserBase, Depends(get_current_active_user)]
# A run goes over the whole project, so nobody who is limited to some of its jobs sees or starts one
Viewer = Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))]
Maintainer = Annotated[dict, Depends(ProjectPermission("maintainer", whole_project=True))]


@router.post("/selection", response_model=JsonResponse[SelectionResponse, None])
@only_reads
async def select_images(
    payload: SelectionRequest, project: Maintainer, connection: TransactionConn
):
    """How many images a choice comes to, which are left out, and five of them to try a model on."""
    result = await AutoLabelService.select(connection, project["id"], payload.images, payload.seed)
    return JsonResponse(
        data=result, message=f"{result['count']} image(s)", status_code=status.HTTP_200_OK
    )


@router.post("/try", response_model=JsonResponse[TryResponse, None])
async def try_model(
    payload: TryRequest, project: Maintainer, connection: TransactionConn, request: Request
):
    """What a model finds on one image. Nothing is kept."""
    result = await AutoLabelService.try_out(
        connection,
        request.state.inference_proxy,
        project["id"],
        payload,
        request.headers.get("authorization"),
    )
    return JsonResponse(
        data=result, message=f"Found {len(result['shapes'])}", status_code=status.HTTP_200_OK
    )


@router.post("/runs", response_model=JsonResponse[AutoLabelRun, None])
async def start_run(
    payload: AutoLabelStart,
    project: Maintainer,
    current_user: CurrentUser,
    connection: TransactionConn,
    request: Request,
):
    """Send a model over many images in the background."""
    run = await AutoLabelService.start(
        connection, request.state.inference_proxy, project["id"], payload, current_user.id
    )
    return JsonResponse(
        data=run, message="The run is in the line", status_code=status.HTTP_201_CREATED
    )


@router.get("/runs", response_model=JsonResponse[AutoLabelRuns, None])
async def list_runs(
    project: Viewer,
    connection: TransactionConn,
    search: Annotated[str | None, Query(max_length=200)] = None,
    model: Annotated[str | None, Query(max_length=255, description="Name of the model")] = None,
    person: Annotated[UUID | None, Query(description="Who started it")] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    """All runs that work or wait, and a page of the earlier ones."""
    result = await AutoLabelService.list_runs(
        connection, project["id"], search, model, person, limit, offset
    )
    return JsonResponse(
        data=result,
        message=f"{len(result['active']) + result['total_earlier']} run(s)",
        status_code=status.HTTP_200_OK,
    )


@router.get("/runs/previews", response_model=JsonResponse[dict[UUID, list[PreviewPicture]], None])
async def list_run_pictures(
    ids: SessionPreviewIds, project: Viewer, connection: TransactionConn, limit: PreviewLimit = 3
):
    """The last pictures of each run, with what it suggests on them."""
    pictures = await AutoLabelService.pictures(connection, project["id"], ids, limit)
    return JsonResponse(
        data=pictures, message=f"{len(pictures)} run(s)", status_code=status.HTTP_200_OK
    )


@router.get("/runs/{run_id}", response_model=JsonResponse[AutoLabelRun, None])
async def get_run(run_id: UUID, project: Viewer, connection: TransactionConn):
    run = await AutoLabelService.get(connection, project["id"], run_id)
    return JsonResponse(data=run, message="Run found", status_code=status.HTTP_200_OK)


@router.get("/runs/{run_id}/details", response_model=JsonResponse[AutoLabelDetails, None])
async def get_details(run_id: UUID, project: Viewer, connection: TransactionConn):
    """What came of a run: what people decided about its suggestions, and what is still open."""
    details = await AutoLabelService.details(connection, project["id"], run_id)
    return JsonResponse(
        data=details, message=f"{details.open} open", status_code=status.HTTP_200_OK
    )


@router.post("/runs/{run_id}/stop", response_model=JsonResponse[AutoLabelRun, None])
async def stop_run(
    run_id: UUID, project: Maintainer, current_user: CurrentUser, connection: TransactionConn
):
    """Stop after the image it is looking at. What it found so far stays."""
    run = await AutoLabelService.stop(connection, project["id"], run_id, current_user.id)
    return JsonResponse(data=run, message="Stopped", status_code=status.HTTP_200_OK)


@router.post("/runs/{run_id}/continue", response_model=JsonResponse[AutoLabelRun, None])
async def continue_run(
    run_id: UUID,
    payload: ContinueRequest,
    project: Maintainer,
    current_user: CurrentUser,
    connection: TransactionConn,
):
    """Let a run go on with the images that are left, at the end of the line."""
    run = await AutoLabelService.go_on(
        connection, project["id"], run_id, current_user.id, payload.retry_failed
    )
    return JsonResponse(data=run, message="The run is in the line", status_code=status.HTTP_200_OK)


@router.delete("/runs/{run_id}/open", response_model=JsonResponse[RemovedSuggestions, None])
async def remove_open_suggestions(run_id: UUID, project: Maintainer, connection: TransactionConn):
    """Delete the suggestions of a run that nobody has decided on yet."""
    removed = await AutoLabelService.remove_open(connection, project["id"], run_id)
    return JsonResponse(
        data=RemovedSuggestions(removed=removed),
        message=f"Removed {removed} suggestion(s)",
        status_code=status.HTTP_200_OK,
    )
