"""Response schemas for model endpoints."""

from datetime import datetime

from pydantic import BaseModel, Field

from app.schemas.inference.response import ClassificationResponse, InferenceResponse
from app.schemas.models.base import ModelCapabilities
from app.schemas.models.payload import ApiFormat
from app.schemas.models.standard import ModelInfo, ModelKind


class ModelResponse(BaseModel):
    """Public response containing model information (without auth_token)."""

    id: str = Field(..., description="Unique model identifier")
    name: str = Field(..., description="Model display name")
    endpoint_url: str = Field(..., description="Model endpoint URL")
    api_format: ApiFormat = Field(
        default="multipart",
        description="How the model is talked to; 'openai_chat' for a vision LLM",
    )
    info: ModelInfo | None = Field(
        default=None, description="What a model that follows the standard said about itself"
    )
    endpoint_config: dict | None = Field(
        default=None, description="How its server is asked, without `info`"
    )
    has_token: bool = Field(
        default=False,
        description="Whether an access token is stored. The token itself is never given",
    )
    capabilities: ModelCapabilities | None = Field(default=None, description="Model capabilities")
    description: str | None = Field(default=None, description="Model description")
    is_active: bool = Field(..., description="Whether model is active")
    is_healthy: bool = Field(..., description="Last health check result")
    last_health_check: datetime | None = Field(
        default=None, description="Timestamp of last health check"
    )
    created_at: datetime = Field(..., description="Creation timestamp")
    updated_at: datetime = Field(..., description="Last update timestamp")

    model_config = {"from_attributes": True}


class ModelListResponse(BaseModel):
    """Response containing list of models."""

    models: list[ModelResponse] = Field(..., description="List of registered models")
    total: int = Field(..., description="Total number of models")


class ModelHealthResponse(BaseModel):
    """Response from health check."""

    model_id: str = Field(..., description="Model identifier")
    is_healthy: bool = Field(..., description="Whether model is healthy")
    status_message: str = Field(..., description="Status message from health check")
    response_time_ms: float | None = Field(
        default=None, description="Response time in milliseconds"
    )
    checked_at: datetime = Field(..., description="When health check was performed")


class ModelTryResponse(BaseModel):
    """What a model that need not be registered made of one picture."""

    kind: ModelKind | None = Field(
        default=None,
        description="Which of the two answers was asked for; none when the model did not say",
    )
    found: InferenceResponse | None = None
    classified: ClassificationResponse | None = None
    problem: str | None = Field(
        default=None, description="Why there is no answer, in a sentence for the user"
    )
    took_ms: float = Field(..., description="From question to answer, in milliseconds")


class ExternalHealthResponse(BaseModel):
    """Expected health response from external model."""

    status: str = Field(..., description="Health status (healthy, degraded, unhealthy)")
    model_name: str | None = Field(default=None, description="Model name")
    version: str | None = Field(default=None, description="Model version")


class ExternalCapabilitiesResponse(BaseModel):
    """Expected capabilities response from external model."""

    model_id: str = Field(..., description="Model identifier")
    name: str = Field(..., description="Model name")
    capabilities: ModelCapabilities = Field(..., description="Model capabilities")
