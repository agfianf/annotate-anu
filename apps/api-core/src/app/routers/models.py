"""Router for model registry endpoints.

All projects share the registered models, and images are sent to the address of the chosen one. So everybody who is signed in may list, use and check them, and only admins add, change or delete them.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.auth import get_admin_user, get_current_active_user
from app.dependencies.database import TransactionConn, get_async_conn
from app.helpers.response_api import JsonResponse
from app.schemas.models import ModelCreatePayload, ModelUpdatePayload
from app.schemas.models.payload import ModelAddress, ModelTryPayload
from app.schemas.models.response import (
    ModelHealthResponse,
    ModelListResponse,
    ModelResponse,
    ModelTryResponse,
)
from app.schemas.models.standard import ModelInfo
from app.services.models import ModelService

router = APIRouter(
    prefix="/api/v1/models",
    tags=["Model Registry"],
    dependencies=[Depends(get_current_active_user)],
)


@router.get("", response_model=JsonResponse[ModelListResponse, None])
async def list_models(
    request: Request,
    include_inactive: bool = False,
    connection: Annotated[AsyncConnection, Depends(get_async_conn)] = None,
):
    """List all registered models.

    Parameters
    ----------
    request : Request
        FastAPI request object
    include_inactive : bool
        Include inactive models in the list
    connection : AsyncConnection
        Database connection from dependency

    Returns
    -------
    JsonResponse[ModelListResponse, None]
        List of models with total count
    """
    service: ModelService = request.state.model_service

    models = await service.get_all(connection, include_inactive)

    response_data = ModelListResponse(models=models, total=len(models))

    return JsonResponse(
        data=response_data,
        message=f"Retrieved {len(models)} models",
        status_code=status.HTTP_200_OK,
    )


@router.post(
    "",
    response_model=JsonResponse[ModelResponse, None],
    dependencies=[Depends(get_admin_user)],
)
async def create_model(
    request: Request,
    payload: ModelCreatePayload,
    connection: TransactionConn = None,
):
    """Register a new model. Admins only.

    Parameters
    ----------
    request : Request
        FastAPI request object
    payload : ModelCreatePayload
        Model registration data
    connection : AsyncConnection
        Database connection with transaction

    Returns
    -------
    JsonResponse[ModelResponse, None]
        Created model
    """
    service: ModelService = request.state.model_service

    model = await service.create(connection, payload)

    return JsonResponse(
        data=model,
        message=f"Model '{model.name}' registered successfully",
        status_code=status.HTTP_201_CREATED,
    )


@router.post(
    "/look",
    response_model=JsonResponse[ModelInfo, None],
    dependencies=[Depends(get_admin_user)],
)
async def look_at_model(
    request: Request,
    payload: ModelAddress,
    connection: Annotated[AsyncConnection, Depends(get_async_conn)] = None,
):
    """Ask a model that follows the standard what it says about itself, before it is registered or changed. Admins only."""
    service: ModelService = request.state.model_service
    token = await service.token_for(connection, payload)
    await connection.close()
    info = await service.look(payload.endpoint_url, token)
    return JsonResponse(data=info, message=f"{info.name} answers", status_code=status.HTTP_200_OK)


@router.post(
    "/try",
    response_model=JsonResponse[ModelTryResponse, None],
    dependencies=[Depends(get_admin_user)],
)
async def try_model(
    request: Request,
    image: UploadFile = File(...),
    model: str = Form(..., description="The model as it would be registered, as JSON"),
    threshold: float | None = Form(None, ge=0.0, le=1.0),
    text_prompt: str = Form("", max_length=2000, description="For models that are asked by name"),
    connection: Annotated[AsyncConnection, Depends(get_async_conn)] = None,
):
    """Ask a model about one picture before it is registered or changed. Admins only.

    Nothing is stored. A model that fails is no error here: `problem` says what went wrong.
    """
    try:
        payload = ModelTryPayload.model_validate_json(model)
    except ValidationError as error:
        first = error.errors(include_url=False, include_context=False, include_input=False)[0]
        place = ".".join(str(part) for part in first["loc"])
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"{place}: {first['msg'].removeprefix('Value error, ')}",
        ) from None
    picture = await image.read()
    service: ModelService = request.state.model_service
    payload.auth_token = await service.token_for(connection, payload)
    # A model can take its time, and nothing here needs the database meanwhile
    await connection.close()
    answer = await service.try_out(
        request.state.inference_proxy,
        payload,
        picture,
        image.content_type or "image/jpeg",
        threshold,
        text_prompt,
    )
    return JsonResponse(
        data=answer, message=answer.problem or "It answered", status_code=status.HTTP_200_OK
    )


@router.get("/{model_id}", response_model=JsonResponse[ModelResponse, None])
async def get_model(
    request: Request,
    model_id: str,
    connection: Annotated[AsyncConnection, Depends(get_async_conn)] = None,
):
    """Get model by ID.

    Parameters
    ----------
    request : Request
        FastAPI request object
    model_id : str
        Model identifier
    connection : AsyncConnection
        Database connection

    Returns
    -------
    JsonResponse[ModelResponse, None]
        Model data
    """
    service: ModelService = request.state.model_service

    model = await service.get_by_id(connection, model_id)

    return JsonResponse(
        data=model,
        message="Model retrieved successfully",
        status_code=status.HTTP_200_OK,
    )


@router.patch(
    "/{model_id}",
    response_model=JsonResponse[ModelResponse, None],
    dependencies=[Depends(get_admin_user)],
)
async def update_model(
    request: Request,
    model_id: str,
    payload: ModelUpdatePayload,
    connection: TransactionConn = None,
):
    """Update existing model. Admins only.

    Parameters
    ----------
    request : Request
        FastAPI request object
    model_id : str
        Model identifier
    payload : ModelUpdatePayload
        Update data
    connection : AsyncConnection
        Database connection with transaction

    Returns
    -------
    JsonResponse[ModelResponse, None]
        Updated model
    """
    service: ModelService = request.state.model_service

    model, token_removed = await service.update(connection, model_id, payload)
    message = f"Model '{model.name}' updated successfully"
    if token_removed:
        message += ". Its access token was removed because the address changed: enter it again if the new address needs it"

    return JsonResponse(
        data=model,
        message=message,
        status_code=status.HTTP_200_OK,
    )


@router.delete(
    "/{model_id}",
    response_model=JsonResponse[dict, None],
    dependencies=[Depends(get_admin_user)],
)
async def delete_model(
    request: Request,
    model_id: str,
    connection: TransactionConn = None,
):
    """Delete model. Admins only.

    Parameters
    ----------
    request : Request
        FastAPI request object
    model_id : str
        Model identifier
    connection : AsyncConnection
        Database connection with transaction

    Returns
    -------
    JsonResponse[dict, None]
        Deletion confirmation
    """
    service: ModelService = request.state.model_service

    await service.delete(connection, model_id)

    return JsonResponse(
        data={"deleted": True},
        message=f"Model '{model_id}' deleted successfully",
        status_code=status.HTTP_200_OK,
    )


@router.post("/{model_id}/health", response_model=JsonResponse[ModelHealthResponse, None])
async def check_model_health(
    request: Request,
    model_id: str,
    connection: TransactionConn = None,
):
    """Check model health status.

    Parameters
    ----------
    request : Request
        FastAPI request object
    model_id : str
        Model identifier
    connection : AsyncConnection
        Database connection with transaction

    Returns
    -------
    JsonResponse[ModelHealthResponse, None]
        Health check result
    """
    service: ModelService = request.state.model_service

    health_result = await service.check_health(connection, model_id)

    status_code = (
        status.HTTP_200_OK if health_result.is_healthy else status.HTTP_503_SERVICE_UNAVAILABLE
    )

    return JsonResponse(
        data=health_result,
        message=health_result.status_message,
        status_code=status_code,
    )
