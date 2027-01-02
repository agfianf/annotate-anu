"""Payload schemas for creating and updating models."""

from typing import Annotated, Any, Literal, Self

from pydantic import AfterValidator, BaseModel, Field, HttpUrl, model_validator

from app.schemas.models.base import ModelCapabilities
from app.schemas.models.standard import ModelInfo

#: How to talk to a model: `standard` is for servers that follow `schemas/models/standard.py`, `multipart` posts the image as a form and maps the answer, `openai_chat` asks a vision LLM through the OpenAI chat completions format
ApiFormat = Literal["standard", "sam3", "multipart", "openai_chat"]

#: How a vision LLM gives the corners of a box: their order, and what they are measured in
CoordinateFormat = Literal["xyxy_1000", "yxyx_1000", "xyxy_1", "xyxy_pixels"]


def validate_endpoint_url(v: str) -> str:
    """Validate endpoint URL allowing http, https, or internal schemes."""
    if v.startswith("internal://"):
        return v
    # For non-internal URLs, validate as HttpUrl
    HttpUrl(v)
    return v


# Custom type that accepts both HTTP URLs and internal:// URLs
EndpointUrl = Annotated[str, AfterValidator(validate_endpoint_url)]


def validate_endpoint_path(v: str) -> str:
    """Accept only what stays on the model's own host: "@other/x" after "http://host" would reach other."""
    if v and not v.startswith("/"):
        raise ValueError("The path must start with /")
    return v


EndpointPath = Annotated[str, AfterValidator(validate_endpoint_path)]


def validate_auth_token(v: str) -> str:
    """The token without what was pasted around it. One that no header can hold would fail each request with an error that quotes it."""
    v = v.strip()
    if not all("!" <= character <= "~" for character in v):
        raise ValueError(
            "The access token holds a space or a character that no token can have. Copy it again"
        )
    return v


AuthToken = Annotated[str, AfterValidator(validate_auth_token)]


class ResponseMapping(BaseModel):
    """Map external API response fields to standard format.

    Use this to configure how fields from external model APIs
    map to the standardized inference response format.

    Supports two response formats:
    - ``flat_arrays`` (default): top-level arrays for boxes, scores, etc.
    - ``object_list``: array of detection objects, each containing bbox/score/label.
    """

    # --- flat_arrays fields (default format) ---
    boxes_field: str = Field(
        default="boxes",
        description="JSON path to bounding boxes (e.g., 'predictions.boxes' or 'detections')",
    )
    scores_field: str = Field(
        default="scores",
        description="JSON path to confidence scores (e.g., 'predictions.confidence')",
    )
    masks_field: str | None = Field(
        default="masks",
        description="JSON path to segmentation masks (null if not supported)",
    )
    labels_field: str | None = Field(
        default="labels",
        description="JSON path to class labels (e.g., 'class_names')",
    )
    num_objects_field: str | None = Field(
        default=None,
        description="JSON path to object count (computed from boxes if null)",
    )

    # --- object_list fields ---
    response_format: str = Field(
        default="flat_arrays",
        description="Response format: 'flat_arrays' (default) or 'object_list'",
    )
    items_field: str = Field(
        default="",
        description="Dot-path to array of detection objects (empty string = root array)",
    )
    item_bbox_field: str = Field(
        default="bbox",
        description="Field name for bounding box in each detection object",
    )
    item_bbox_format: str = Field(
        default="array",
        description="Bbox format: 'array' for [x1,y1,x2,y2] or 'xyxy' for {xmin,ymin,xmax,ymax} dict",
    )
    item_score_field: str = Field(
        default="score",
        description="Field name for confidence score in each detection object",
    )
    item_label_field: str | None = Field(
        default=None,
        description="Field name for label string in each detection object (optional)",
    )
    item_class_id_field: str | None = Field(
        default=None,
        description="Field name for integer class ID in each detection object (optional)",
    )
    class_id_map: dict[str, str] | None = Field(
        default=None,
        description="Mapping from class ID (as string) to label name (e.g., {'0': 'fruitlet'})",
    )


class EndpointConfig(BaseModel):
    """Configurable endpoint mapping for BYOM models.

    Use this to customize how requests are made to external model APIs
    and how their responses are parsed.
    """

    inference_path: EndpointPath = Field(
        default="/inference",
        description="Path to inference endpoint (appended to endpoint_url)",
    )
    health_path: EndpointPath = Field(
        default="/health",
        description="Path to health check endpoint (appended to endpoint_url)",
    )
    image_field_name: str = Field(
        default="image",
        description="Multipart form field name for the image file",
    )
    response_mapping: ResponseMapping | None = Field(
        default=None,
        description="Custom response field mapping (uses defaults if null)",
    )

    info: ModelInfo | None = Field(
        default=None,
        description="What a model that follows the standard said about itself. Written by the server; what is sent here is replaced",
    )

    # --- vision LLMs ---
    api_format: ApiFormat = Field(
        default="multipart",
        description="'standard' is for models that follow the standard of this app and needs nothing else; 'sam3' for another SAM3 service like the one of this app, with /inference/text, /inference/bbox and /health under its address; 'multipart' posts the image as a form; 'openai_chat' is for vision LLMs that speak the OpenAI chat completions format",
    )
    model_name: str | None = Field(
        default=None,
        max_length=200,
        description="Name the provider knows the model by. Required for 'openai_chat'",
    )
    coordinate_format: CoordinateFormat = Field(
        default="xyxy_1000",
        description="How the vision LLM gives boxes: x or y first, from 0 to 1000, from 0 to 1, or in pixels of the image it was sent",
    )
    max_image_side: int = Field(
        default=1536,
        ge=256,
        le=8192,
        description="Images are made smaller for a vision LLM until their longest side has this many pixels",
    )

    @model_validator(mode="before")
    @classmethod
    def _paths_of_the_format(cls, data: Any) -> Any:
        if isinstance(data, dict) and data.get("api_format") == "standard":
            return data | {"inference_path": "/predict", "health_path": "/info"}
        if isinstance(data, dict) and data.get("api_format") == "sam3":
            return data | {"inference_path": "/inference", "health_path": "/health"}
        if isinstance(data, dict) and data.get("api_format") == "openai_chat":
            return {"inference_path": "/chat/completions", "health_path": "/models"} | data
        return data

    @model_validator(mode="after")
    def _fits_the_format(self) -> Self:
        if self.api_format != "standard":
            self.info = None
        self.model_name = (self.model_name or "").strip() or None
        if self.api_format == "openai_chat" and not self.model_name:
            raise ValueError("A vision LLM needs the name of its model")
        return self


class ModelAddress(BaseModel):
    """Where a model is that somebody wants to know more about."""

    endpoint_url: EndpointUrl
    auth_token: AuthToken | None = None
    model_id: str | None = Field(
        default=None,
        description="A registered model that is about to be changed. Its stored token is used when none is given and the address is still the one the token was given for",
    )


class ModelTryPayload(ModelAddress):
    """A model as it would be registered, to be asked about one picture first."""

    name: str = Field(default="The model", min_length=1, max_length=100)
    capabilities: ModelCapabilities | None = None
    endpoint_config: EndpointConfig | None = None


class ModelCreatePayload(BaseModel):
    """Payload for creating a new model."""

    name: str = Field(
        ..., min_length=1, max_length=100, description="Unique display name for the model"
    )
    endpoint_url: EndpointUrl = Field(
        ..., description="Base URL of the external model API (or internal:// for mock models)"
    )
    auth_token: AuthToken | None = Field(
        default=None, description="Bearer token for authentication (optional)"
    )
    description: str | None = Field(
        default=None, max_length=500, description="Optional description of the model"
    )
    capabilities: ModelCapabilities | None = Field(
        default=None, description="Model capabilities (auto-detected if not provided)"
    )
    endpoint_config: EndpointConfig | None = Field(
        default=None, description="Custom endpoint configuration for non-standard APIs"
    )

    def transform(self) -> dict:
        """Transform payload for database insertion.

        Returns
        -------
        dict
            Transformed payload ready for database
        """
        data = self.model_dump(exclude_none=True)
        # Convert capabilities to dict
        if "capabilities" in data and isinstance(data["capabilities"], ModelCapabilities):
            data["capabilities"] = data["capabilities"].model_dump()
        # Convert endpoint_config to dict
        if "endpoint_config" in data and isinstance(data["endpoint_config"], EndpointConfig):
            data["endpoint_config"] = data["endpoint_config"].model_dump()
        return data

    model_config = {
        "json_schema_extra": {
            "example": {
                "name": "YOLOv8 Traffic Detection",
                "endpoint_url": "https://my-yolo-api.com",
                "auth_token": "bearer_token_here",
                "description": "Custom YOLOv8 model trained on traffic scenes",
                "capabilities": {
                    "supports_text_prompt": False,
                    "supports_bbox_prompt": False,
                    "supports_auto_detect": True,
                    "supports_class_filter": True,
                    "output_types": ["bbox", "polygon"],
                    "classes": ["car", "truck", "person", "bicycle"],
                },
                "endpoint_config": {
                    "inference_path": "/v1/detect",
                    "response_mapping": {
                        "boxes_field": "predictions.boxes",
                        "scores_field": "predictions.confidence",
                        "labels_field": "predictions.class_names",
                    },
                },
            }
        }
    }


class ModelUpdatePayload(BaseModel):
    """Payload for updating an existing model."""

    name: str | None = Field(default=None, min_length=1, max_length=100)
    endpoint_url: EndpointUrl | None = Field(
        default=None,
        description="New base URL. The stored token is removed unless this request brings one",
    )
    auth_token: AuthToken | None = Field(default=None)
    description: str | None = Field(default=None, max_length=500)
    capabilities: ModelCapabilities | None = Field(default=None)
    endpoint_config: EndpointConfig | None = Field(default=None)
    is_active: bool | None = Field(default=None)

    def transform(self) -> dict:
        """Transform payload for database update.

        Returns
        -------
        dict
            Transformed payload ready for database
        """
        data = self.model_dump(exclude_none=True)
        # Convert capabilities to dict
        if "capabilities" in data and isinstance(data["capabilities"], ModelCapabilities):
            data["capabilities"] = data["capabilities"].model_dump()
        # Convert endpoint_config to dict
        if "endpoint_config" in data and isinstance(data["endpoint_config"], EndpointConfig):
            data["endpoint_config"] = data["endpoint_config"].model_dump()
        return data
