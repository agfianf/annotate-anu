"""Router for registered Moondream models.

Which model is asked follows from `model_id` alone. Its address and key come from the registry, so that nobody can have this server call an address of their choice, and no key goes through a browser. Tags for an image come from `/api/v1/inference/query`, as with every other model that answers questions.
"""

from collections.abc import Awaitable
from dataclasses import dataclass
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.auth import get_current_active_user
from app.dependencies.database import get_async_conn
from app.helpers.response_api import JsonResponse
from app.routers.inference import MODEL_FAILURES, get_model_by_id, model_failure
from app.schemas.inference.moondream import (
    CaptionData,
    ConnectionTestData,
    DetectData,
    PointData,
    QueryData,
    SegmentData,
)
from app.schemas.models.base import ModelBase
from app.services.moondream_proxy import MoondreamProxyService, OcrMode, speaks_moondream

router = APIRouter(
    prefix="/api/v1/moondream",
    tags=["Moondream"],
    dependencies=[Depends(get_current_active_user)],
)


async def _moondream_model(
    request: Request,
    model_id: Annotated[str, Form(description="Model ID (UUID of a Moondream model)")],
    connection: Annotated[AsyncConnection, Depends(get_async_conn)],
) -> ModelBase:
    model = await get_model_by_id(model_id, request, connection)
    if not speaks_moondream(model):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Model {model.name} is not a Moondream model",
        )
    # An answer can take minutes, and nothing is read from the database any more
    await connection.close()
    return model


MoondreamModel = Annotated[ModelBase, Depends(_moondream_model)]


@dataclass(frozen=True)
class Subject:
    """A model, the image it is asked about, and the service that asks."""

    model: ModelBase
    image: bytes
    service: MoondreamProxyService


async def _subject(
    request: Request,
    model: MoondreamModel,
    image: Annotated[UploadFile, File(description="Image file to analyze")],
) -> Subject:
    image_bytes = await image.read()
    if not image_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Empty image file received"
        )
    return Subject(model, image_bytes, request.state.inference_proxy.moondream)


Asked = Annotated[Subject, Depends(_subject)]
ObjectName = Annotated[
    str, Form(min_length=1, max_length=2000, description="Name or description of the object")
]


async def _answer(asked: Subject, question: Awaitable[BaseModel], message: str) -> JsonResponse:
    """Wait for the model, and say in words what went wrong with it."""
    try:
        data = await question
    except MODEL_FAILURES as error:
        raise model_failure(asked.model, error) from error
    return JsonResponse(data=data, message=message, status_code=status.HTTP_200_OK)


@router.post("/detect", response_model=JsonResponse[DetectData, None])
async def detect_objects(asked: Asked, object_name: ObjectName):
    """Find every object that fits the name. Boxes are in shares of the upright image, from 0 to 1."""
    question = asked.service.detect(asked.model, asked.image, object_name)
    return await _answer(asked, question, "Detection completed successfully")


@router.post("/segment", response_model=JsonResponse[SegmentData, None])
async def segment_object(asked: Asked, object_name: ObjectName):
    """Outline one object that fits the name. The SVG path is in shares of the box, which is in shares of the upright image."""
    question = asked.service.segment(asked.model, asked.image, object_name)
    return await _answer(asked, question, "Segmentation completed successfully")


@router.post("/point", response_model=JsonResponse[PointData, None])
async def point_objects(asked: Asked, object_name: ObjectName):
    """Find the centre of every object that fits the name, in shares of the upright image, from 0 to 1."""
    question = asked.service.point(asked.model, asked.image, object_name)
    return await _answer(asked, question, "Point detection completed successfully")


@router.post("/query", response_model=JsonResponse[QueryData, None])
async def query_image(
    asked: Asked,
    question: Annotated[
        str, Form(min_length=1, max_length=2000, description="Question about the image")
    ],
):
    """Answer a question about the image, word for word as the model says it."""
    answer = asked.service.query(asked.model, asked.image, question)
    return await _answer(asked, answer, "Query completed successfully")


@router.post("/caption", response_model=JsonResponse[CaptionData, None])
async def caption_image(
    asked: Asked,
    length: Annotated[Literal["short", "long"], Form(description="Caption length")] = "short",
):
    """Describe the image."""
    question = asked.service.caption(asked.model, asked.image, length)
    return await _answer(asked, question, "Caption generated successfully")


@router.post("/ocr", response_model=JsonResponse[QueryData, None])
async def extract_text(
    asked: Asked,
    mode: Annotated[
        OcrMode, Form(description="All text, in natural reading order, or as a table")
    ] = "all",
    question: Annotated[
        str,
        Form(max_length=2000, description="Question about the text, asked instead of the mode"),
    ] = "",
):
    """Read the text in the image."""
    answer = asked.service.ocr(asked.model, asked.image, mode, question)
    return await _answer(asked, answer, "Text recognition completed successfully")


@router.post("/test-connection", response_model=JsonResponse[ConnectionTestData, None])
async def test_connection(request: Request, model: MoondreamModel):
    """Ask the model a question about a tiny image, to see whether it can be reached and takes its key."""
    result = await request.state.inference_proxy.moondream.test_connection(model)
    return JsonResponse(
        data=result, message="Connection test completed", status_code=status.HTTP_200_OK
    )
