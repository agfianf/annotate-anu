"""The classes of a whole image, as somebody who works on a job gives them."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, status

from app.dependencies.auth import get_current_active_user
from app.dependencies.database import TransactionConn
from app.dependencies.rbac import annotation_image_permission
from app.helpers.response_api import JsonResponse
from app.schemas.auth import UserBase
from app.schemas.image_class import (
    ClassAnswerSet,
    ClassificationOutcome,
    ClassQuestion,
    ModelClassification,
    SuggestionDecision,
)
from app.services.image_class import ImageClassService

router = APIRouter(prefix="/api/v1/images/{image_id}", tags=["Image classes"])

CurrentUser = Annotated[UserBase, Depends(get_current_active_user)]
JobImage = Annotated[dict, Depends(annotation_image_permission)]


@router.get("/classes", response_model=JsonResponse[list[ClassQuestion], None])
async def list_questions(image: JobImage, connection: TransactionConn):
    """The questions of the project, with what this image was given and what models suggest for it."""
    questions = await ImageClassService.questions(connection, image)
    return JsonResponse(
        data=questions,
        message=f"{len(questions)} question(s)",
        status_code=status.HTTP_200_OK,
    )


@router.put("/classes/{category_id}", response_model=JsonResponse[list[ClassQuestion], None])
async def answer(
    category_id: UUID,
    payload: ClassAnswerSet,
    image: JobImage,
    current_user: CurrentUser,
    connection: TransactionConn,
):
    """Give the image a class, in place of the one it had for this question, or none."""
    questions = await ImageClassService.answer(
        connection, image, category_id, payload.tag_id, current_user.id
    )
    return JsonResponse(
        data=questions, message="The class is saved", status_code=status.HTTP_200_OK
    )


@router.post("/class-suggestions", response_model=JsonResponse[ClassificationOutcome, None])
async def suggest(
    payload: ModelClassification,
    image: JobImage,
    current_user: CurrentUser,
    connection: TransactionConn,
):
    """Keep the answer of a model as a suggestion, which takes the place of its earlier one."""
    result = await ImageClassService.take_in(connection, image, payload, current_user.id)
    return JsonResponse(data=result, message=result["outcome"], status_code=status.HTTP_200_OK)


@router.post(
    "/class-suggestions/{suggestion_id}", response_model=JsonResponse[list[ClassQuestion], None]
)
async def decide(
    suggestion_id: UUID,
    payload: SuggestionDecision,
    image: JobImage,
    current_user: CurrentUser,
    connection: TransactionConn,
):
    """Accept a suggestion, which makes it the class of the image, or reject it."""
    questions = await ImageClassService.decide(
        connection, image, suggestion_id, payload.action, current_user.id
    )
    return JsonResponse(
        data=questions, message=f"The suggestion is {payload.action}ed", status_code=200
    )
