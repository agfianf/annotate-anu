"""Questions to registered Moondream models, in the cloud or on a server of one's own.

Moondream has an API of its own: one address for each thing it can do, a key in a header of its own, and positions as shares of the image. API Core asks it with the stored key, so that neither the key nor the address has to be known to the browser.
"""

import asyncio
import re
import time
from collections.abc import Callable
from typing import Literal

import httpx
from pydantic import BaseModel, ValidationError

from app.helpers.errors import unexpected_message
from app.helpers.logger import logger
from app.schemas.inference.moondream import (
    CaptionData,
    ConnectionTestData,
    DetectData,
    PointData,
    QueryData,
    SegmentData,
)
from app.schemas.inference.response import QueryResponse
from app.schemas.models.base import ModelBase
from app.schemas.models.payload import EndpointConfig
from app.services.standard_model import speaks_standard
from app.services.vision_llm import (
    VisionLlmError,
    post_patiently,
    prepare,
    read_list,
    refusal,
    speaks_chat,
    time_limit,
    unreadable,
)

#: What a model can do for the people who use it, and how to say that it cannot
ABILITIES = {
    "query": "does not answer questions",
    "detect": "does not find objects by name",
    "segment": "does not outline objects",
    "ocr": "does not read text",
    "caption": "does not describe images",
    "point": "does not point at objects",
}

LIST_ALL = "List all visible objects, features, and characteristics of this image. Return the result as a JSON array of strings."

OcrMode = Literal["all", "reading", "table"]
READ: dict[OcrMode, str] = {
    "all": "Transcribe all text visible in this image.",
    "reading": "Transcribe the text in natural reading order.",
    "table": "Transcribe the table content, preserving structure.",
}

#: The cloud and Moondream Station both have it
VERSION = "/v1"

#: One transparent pixel
TINY_IMAGE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="


def _abilities(model: ModelBase) -> set[str]:
    can = model.capabilities
    return {name for name in ABILITIES if can and getattr(can, f"supports_{name}")}


def speaks_moondream(model: ModelBase) -> bool:
    """Whether the model has the API of Moondream. `detectProvider` in the web app goes by the same signs."""
    if speaks_chat(model) or speaks_standard(model):
        return False
    return "moondream" in model.endpoint_url or bool(_abilities(model))


def address(model: ModelBase, skill: str) -> str:
    """Where a skill is asked for, whether or not the address of the model names the version of the API."""
    base = model.endpoint_url.rstrip("/")
    path = _config(model).inference_path.rstrip("/")
    if path == EndpointConfig.model_fields["inference_path"].default:
        path = VERSION  # Nobody said anything about it
    return f"{base}{'' if base.endswith(path) else path}/{skill}"


class MoondreamProxyService:
    """Ask a registered Moondream model about an image."""

    def __init__(self, get_client: Callable[[], httpx.AsyncClient]):
        self._get_client = get_client

    async def detect(self, model: ModelBase, image_bytes: bytes, object_name: str) -> DetectData:
        """A box around every object that fits the name."""
        _require(model, "detect")
        return await self._ask(model, "detect", DetectData, image_bytes, object=object_name)

    async def segment(self, model: ModelBase, image_bytes: bytes, object_name: str) -> SegmentData:
        """The outline of one object that fits the name."""
        _require(model, "segment")
        found = await self._ask(model, "segment", SegmentData, image_bytes, object=object_name)
        if found.path and not found.bbox:
            raise unreadable(model, found)  # The outline is measured in shares of the box
        return found

    async def point(self, model: ModelBase, image_bytes: bytes, object_name: str) -> PointData:
        """The centre of every object that fits the name."""
        _require(model, "point")
        return await self._ask(model, "point", PointData, image_bytes, object=object_name)

    async def caption(
        self, model: ModelBase, image_bytes: bytes, length: Literal["short", "long"]
    ) -> CaptionData:
        """A description of the image."""
        _require(model, "caption")
        return await self._ask(model, "caption", CaptionData, image_bytes, length=length)

    async def query(self, model: ModelBase, image_bytes: bytes, question: str) -> QueryData:
        """The answer to a question, word for word."""
        _require(model, "query")
        return await self._ask(model, "query", QueryData, image_bytes, question=question)

    async def ocr(
        self, model: ModelBase, image_bytes: bytes, mode: OcrMode, question: str = ""
    ) -> QueryData:
        """The text in the image, word for word. A question about the text takes the place of the mode."""
        _require(model, "ocr")
        question = question.strip() or READ[mode]
        return await self._ask(model, "query", QueryData, image_bytes, question=question)

    async def tags(self, model: ModelBase, image_bytes: bytes, question: str) -> QueryResponse:
        """Short answers to a question about the image; without one, what can be seen in it."""
        started = time.monotonic()
        answer = (await self.query(model, image_bytes, question.strip() or LIST_ALL)).answer
        names = read_list(answer, "tags", str)
        if names is None:
            # Asked for a list, it sometimes writes one in words
            names = [name.strip(" \t\r\"'[]*-.") for name in re.split(r"[,\n]", answer)]
        return QueryResponse(
            answers=[name.strip() for name in names if name.strip()],
            processing_time_ms=(time.monotonic() - started) * 1000,
            model_id=model.id,
        )

    async def test_connection(self, model: ModelBase) -> ConnectionTestData:
        """Whether the model answers a question, which includes its key being right."""
        started = time.monotonic()
        try:
            body = {"image_url": TINY_IMAGE, "question": "What do you see?"}
            response = await self._get_client().post(
                address(model, "query"),
                json=body | _model_name(_config(model)),
                headers=_key(model),
                timeout=httpx.Timeout(30.0, connect=5.0),
            )
            success = response.is_success
            message = "Connection successful" if success else f"API error ({response.status_code})"
        except httpx.HTTPError as error:
            logger.warning(f"Moondream connection test failed: {error}")
            success, message = False, "Could not reach the API"
        except Exception as error:
            success = False
            message = unexpected_message(error, "testing the Moondream connection")
        return ConnectionTestData(
            success=success, message=message, latency_ms=(time.monotonic() - started) * 1000
        )

    async def _ask[Answer: BaseModel](
        self, model: ModelBase, skill: str, kind: type[Answer], image_bytes: bytes, **fields: str
    ) -> Answer:
        config = _config(model)
        # It takes fewer formats and sizes than people upload, and does not turn photos upright
        picture = await asyncio.to_thread(prepare, image_bytes, config.max_image_side)
        body = {"image_url": picture.data_url} | fields | _model_name(config)
        async with time_limit(model):
            response = await post_patiently(
                self._get_client(), address(model, skill), body, _key(model)
            )
        if not response.is_success:
            raise refusal(model, config, response)
        try:
            return kind.model_validate_json(response.content)
        except ValidationError as error:
            raise unreadable(model, response.text) from error


def _config(model: ModelBase) -> EndpointConfig:
    return EndpointConfig(**(model.endpoint_config or {}))


def _key(model: ModelBase) -> dict[str, str]:
    return {"X-Moondream-Auth": model.auth_token} if model.auth_token else {}


def _model_name(config: EndpointConfig) -> dict[str, str]:
    """Which of its models to ask, where an admin named one. The official client leaves it out otherwise, too."""
    return {"model": config.model_name} if config.model_name else {}


def _require(model: ModelBase, ability: str) -> None:
    """Refuse what an admin switched off. A model that was registered before its abilities were stored names none, and is asked."""
    abilities = _abilities(model)
    if abilities and ability not in abilities:
        raise VisionLlmError(f"Model {model.name} {ABILITIES[ability]}", 400)
