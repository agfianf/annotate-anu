"""Suggestions of models, which count as labels only once a person accepts them."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from fastapi.responses import FileResponse

from app.dependencies.auth import get_current_active_user
from app.dependencies.database import TransactionConn
from app.dependencies.rbac import JobPermission, annotation_image_permission, require_open
from app.helpers.response_api import JsonResponse
from app.repositories.prediction import PredictionRepository
from app.schemas.auth import UserBase
from app.schemas.prediction import (
    PredictionDecision,
    PredictionExamples,
    PredictionReopen,
    PredictionsCreate,
    PredictionsCreated,
    PredictionsDecided,
    PredictionSummary,
)
from app.services.prediction import PredictionService

router = APIRouter(prefix="/api/v1", tags=["Predictions"])

CurrentUser = Annotated[UserBase, Depends(get_current_active_user)]


@router.post(
    "/images/{image_id}/predictions", response_model=JsonResponse[PredictionsCreated, None]
)
async def suggest(
    payload: PredictionsCreate,
    image: Annotated[dict, Depends(annotation_image_permission)],
    current_user: CurrentUser,
    connection: TransactionConn,
):
    """Store what a model found on an image as suggestions. The open ones come back with the annotations of the image."""
    result = await PredictionService.suggest(connection, image, payload, current_user.id)
    return JsonResponse(
        data=result,
        message=f"Stored {len(result['predictions'])} suggestion(s)",
        status_code=status.HTTP_201_CREATED,
    )


@router.get("/jobs/{job_id}/predictions", response_model=JsonResponse[PredictionSummary, None])
async def summarize(
    job: Annotated[dict, Depends(JobPermission("viewer"))], connection: TransactionConn
):
    """How many suggestions of a job are still open: per image, per percent of confidence and per model."""
    summary = await PredictionRepository.summary(connection, job["id"])
    return JsonResponse(
        data=summary,
        message=f"{summary['open']} open suggestion(s)",
        status_code=status.HTTP_200_OK,
    )


@router.get(
    "/jobs/{job_id}/predictions/examples", response_model=JsonResponse[PredictionExamples, None]
)
async def examples(
    job: Annotated[dict, Depends(JobPermission("viewer"))],
    connection: TransactionConn,
    min_percent: Annotated[int, Query(ge=0, le=100, description="Confidence in whole percent")],
    label_id: Annotated[
        list[UUID] | None, Query(description="Only these labels; can be given several times")
    ] = None,
):
    """On how many images there are suggestions from this confidence up, and those just above and just below it."""
    result = await PredictionService.examples(connection, job, min_percent, label_id)
    return JsonResponse(
        data=result,
        message=f"{len(result['above']) + len(result['below'])} example(s)",
        status_code=status.HTTP_200_OK,
    )


@router.get("/jobs/{job_id}/predictions/{prediction_id}/crop")
async def crop(
    prediction_id: UUID,
    job: Annotated[dict, Depends(JobPermission("viewer"))],
    connection: TransactionConn,
):
    """The part of the picture around one suggestion, as a square."""
    path = await PredictionService.crop(connection, job, prediction_id)
    return FileResponse(
        path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=3600"}
    )


@router.post(
    "/jobs/{job_id}/predictions/decide", response_model=JsonResponse[PredictionsDecided, None]
)
async def decide(
    payload: PredictionDecision,
    job: Annotated[dict, Depends(JobPermission("annotator"))],
    current_user: CurrentUser,
    connection: TransactionConn,
):
    """Accept or reject many open suggestions of a job at once. The answer names them, so that the decision can be taken back."""
    result = await PredictionService.decide(connection, require_open(job), payload, current_user.id)
    return JsonResponse(
        data=result,
        message=f"{payload.action.capitalize()}ed {len(result['ids'])} suggestion(s)",
        status_code=status.HTTP_200_OK,
    )


@router.post(
    "/jobs/{job_id}/predictions/reopen", response_model=JsonResponse[PredictionsDecided, None]
)
async def reopen(
    payload: PredictionReopen,
    job: Annotated[dict, Depends(JobPermission("annotator"))],
    current_user: CurrentUser,
    connection: TransactionConn,
):
    """Take back your own decision. Labels made from these suggestions are deleted, except those that somebody has changed since. Suggestions that somebody else decided about in the meantime stay as they are."""
    result = await PredictionService.take_back(
        connection, require_open(job), payload.ids, current_user.id
    )
    return JsonResponse(
        data=result,
        message=f"Opened {len(result['ids'])} suggestion(s) again",
        status_code=status.HTTP_200_OK,
    )
