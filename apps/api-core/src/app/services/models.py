"""Service layer for model registry business logic."""

import time
from datetime import datetime, timezone

import httpx
from fastapi import HTTPException, status
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncConnection

from app.helpers.logger import logger
from app.integrations.redis import RedisClient
from app.repositories.models import ModelAsyncRepositories
from app.schemas.models import (
    ModelBase,
    ModelCapabilities,
    ModelCreatePayload,
    ModelUpdatePayload,
)
from app.schemas.models.payload import EndpointConfig, ModelAddress, ModelTryPayload
from app.schemas.models.response import ModelHealthResponse, ModelResponse, ModelTryResponse
from app.schemas.models.standard import ModelInfo
from app.services.health_checker import HealthChecker
from app.services.inference_proxy import InferenceProxyService, UnsupportedByModelError
from app.services.moondream_proxy import address, speaks_moondream
from app.services.standard_model import ModelAnswerError, info_of, read_info, speaks_standard
from app.services.vision_llm import VisionLlmError, speaks_chat

#: A server may open its model only when it is asked about it
FIRST_ANSWER_SECONDS = 60.0


#: Part of the keys in the cache, which outlives an update of the app. Raise it when `ModelResponse` gets a field that must not be missing
CACHED_FORM = 2


def _as_stored(info: ModelInfo, config: dict | None) -> dict:
    """What is kept of a model that follows the standard. What it can do follows from what it says, so nobody has to fill it in."""
    return {
        "endpoint_config": (config or {}) | {"info": info.model_dump()},
        "capabilities": info.capabilities().model_dump(),
    }


def _same_address(one: str, other: str) -> bool:
    """Whether a token that was given for the one may be sent to the other."""
    return one.rstrip("/") == other.rstrip("/")


def _said_by(response: httpx.Response) -> str:
    """The sentence in an error, wherever a server puts it."""
    try:
        body = response.json()
    except ValueError:
        return ""
    said = body.get("message") or body.get("detail") if isinstance(body, dict) else None
    return said[:300] if isinstance(said, str) else ""


class ModelService:
    """Business logic for model registry operations."""

    def __init__(self, redis_client: RedisClient, health_checker: HealthChecker):
        """Initialize model service.

        Parameters
        ----------
        redis_client : RedisClient
            Redis client for caching
        health_checker : HealthChecker
            Health checker service
        """
        self.redis = redis_client
        self.health_checker = health_checker
        self.repo = ModelAsyncRepositories

    def _get_cache_key(self, model_id: str) -> str:
        """Generate cache key for model.

        Parameters
        ----------
        model_id : str
            Model identifier

        Returns
        -------
        str
            Cache key
        """
        return f"model:id:{CACHED_FORM}:{model_id}"

    def _invalidate_model_cache(self, model_id: str):
        """Invalidate cache for specific model.

        Parameters
        ----------
        model_id : str
            Model identifier
        """
        cache_key = self._get_cache_key(model_id)
        self.redis.delete_data(cache_key)
        # Also invalidate list cache
        self.redis.delete_pattern("models:list:*")

    def _model_to_response(self, model: ModelBase) -> ModelResponse:
        """Convert ModelBase to ModelResponse (exclude auth_token).

        Parameters
        ----------
        model : ModelBase
            Model with all fields

        Returns
        -------
        ModelResponse
            Public model response
        """
        api_format = (model.endpoint_config or {}).get("api_format", "multipart")
        config = {k: v for k, v in (model.endpoint_config or {}).items() if k != "info"}
        return ModelResponse(
            **model.model_dump(exclude={"auth_token", "endpoint_config"}),
            api_format=api_format,
            info=info_of(model),
            endpoint_config=config or None,
            has_token=bool(model.auth_token),
        )

    async def get_all(
        self, connection: AsyncConnection, include_inactive: bool = False
    ) -> list[ModelResponse]:
        """Get all models.

        Parameters
        ----------
        connection : AsyncConnection
            Database connection
        include_inactive : bool
            Whether to include inactive models

        Returns
        -------
        list[ModelResponse]
            List of models
        """
        # Check cache
        cache_key = f"models:list:{CACHED_FORM}:{include_inactive}"
        cached = self.redis.get_data(cache_key)
        if cached:
            logger.info("Models list retrieved from cache")
            return [ModelResponse(**m) for m in cached]

        # Query database
        models = await self.repo.get_all(connection, include_inactive)

        # Cache result (15 minutes)
        models_dict = [self._model_to_response(m).model_dump() for m in models]
        self.redis.set_data(cache_key, models_dict, expire_sec=900)

        return [self._model_to_response(m) for m in models]

    async def get_by_id(self, connection: AsyncConnection, model_id: str) -> ModelResponse:
        """Get model by ID.

        Parameters
        ----------
        connection : AsyncConnection
            Database connection
        model_id : str
            Model identifier

        Returns
        -------
        ModelResponse
            Model data
        """
        # Check cache
        cache_key = self._get_cache_key(model_id)
        cached = self.redis.get_data(cache_key)
        if cached:
            logger.info(f"Model {model_id} retrieved from cache")
            return ModelResponse(**cached)

        # Query database
        model = await self.repo.get_by_id(connection, model_id)

        # Cache result (15 minutes)
        model_response = self._model_to_response(model)
        self.redis.set_data(cache_key, model_response.model_dump(), expire_sec=900)

        return model_response

    async def create(
        self, connection: AsyncConnection, payload: ModelCreatePayload
    ) -> ModelResponse:
        """Create new model with health check and capability detection.

        Parameters
        ----------
        connection : AsyncConnection
            Database connection
        payload : ModelCreatePayload
            Model creation payload

        Returns
        -------
        ModelResponse
            Created model
        """
        # Transform payload
        data = payload.transform()

        endpoint_url = str(payload.endpoint_url)
        # Not in the database yet, so it has no id and no dates
        asked = ModelBase.model_construct(**data | {"capabilities": payload.capabilities})
        if speaks_standard(asked):
            info = await self.look(endpoint_url, payload.auth_token)
            data |= _as_stored(info, data["endpoint_config"])
            is_healthy = True
        else:
            is_healthy, _, _ = await self._ask_health(asked)

        data["is_healthy"] = is_healthy
        data["last_health_check"] = datetime.now(timezone.utc)

        config = payload.endpoint_config
        if speaks_standard(asked):
            pass  # It has just told them
        elif payload.capabilities is None and config and config.api_format == "openai_chat":
            # Its API has no address that tells them, and every vision LLM can do these
            data["capabilities"] = ModelCapabilities(
                supports_text_prompt=True, supports_query=True
            ).model_dump()

        # Fetch capabilities if not provided
        elif payload.capabilities is None:
            logger.info(f"Fetching capabilities from {endpoint_url}")
            capabilities = await self.health_checker.fetch_capabilities(
                endpoint_url, payload.auth_token
            )
            if capabilities:
                data["capabilities"] = capabilities
            else:
                logger.warning("Could not fetch capabilities from model")

        # Create in database
        model = await self.repo.create(connection, data)

        # Committed first, or a reader in between would put the old row back in the cache
        await connection.commit()
        self.redis.delete_pattern("models:list:*")

        return self._model_to_response(model)

    async def update(
        self, connection: AsyncConnection, model_id: str, payload: ModelUpdatePayload
    ) -> tuple[ModelResponse, bool]:
        """Update existing model.

        Parameters
        ----------
        connection : AsyncConnection
            Database connection
        model_id : str
            Model identifier
        payload : ModelUpdatePayload
            Update payload

        Returns
        -------
        tuple[ModelResponse, bool]
            Updated model, and whether its stored token was removed because the address changed
        """
        # Transform payload
        data = payload.transform()

        # A token belongs to the address it was given for, and must not be sent to another
        token_removed = False
        if "endpoint_url" in data and "auth_token" not in data:
            stored = await self.repo.get_by_id(connection, model_id)
            if not _same_address(data["endpoint_url"], stored.endpoint_url):
                data["auth_token"] = None
                token_removed = bool(stored.auth_token)

        # A model that follows the standard says itself what it can do
        if data.keys() & {"endpoint_url", "auth_token", "endpoint_config", "capabilities"}:
            stored = await self.repo.get_by_id(connection, model_id)
            changed = stored.model_copy(
                update={
                    key: data[key]
                    for key in ("endpoint_url", "auth_token", "endpoint_config")
                    if key in data
                }
            )
            if speaks_standard(changed):
                info = await self.look(changed.endpoint_url, changed.auth_token)
                data |= _as_stored(info, changed.endpoint_config)
                data |= {"is_healthy": True, "last_health_check": datetime.now(timezone.utc)}

        # Update in database
        model = await self.repo.update(connection, model_id, data)

        # Committed first, or a reader in between would put the old row back in the cache
        await connection.commit()
        self._invalidate_model_cache(model_id)

        return self._model_to_response(model), token_removed

    async def delete(self, connection: AsyncConnection, model_id: str) -> bool:
        """Delete model.

        Parameters
        ----------
        connection : AsyncConnection
            Database connection
        model_id : str
            Model identifier

        Returns
        -------
        bool
            True if deleted
        """
        # Delete from database
        result = await self.repo.delete(connection, model_id)

        # Committed first, or a reader in between would put the old row back in the cache
        await connection.commit()
        self._invalidate_model_cache(model_id)

        return result

    async def token_for(self, connection: AsyncConnection, asked: ModelAddress) -> str | None:
        """The token to ask with: the one that was typed, or the stored one of a model that is being changed, if it was given for this address."""
        if asked.auth_token or asked.model_id is None:
            return asked.auth_token
        stored = await self.repo.get_by_id(connection, asked.model_id)
        return stored.auth_token if _same_address(asked.endpoint_url, stored.endpoint_url) else None

    async def look(self, endpoint_url: str, auth_token: str | None) -> ModelInfo:
        """What a model says about itself. Answers 422 with the reason when that gives nothing."""
        try:
            return await read_info(
                self.health_checker._get_client(), endpoint_url, auth_token, FIRST_ANSWER_SECONDS
            )
        except ModelAnswerError as error:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from error

    async def try_out(
        self,
        proxy: InferenceProxyService,
        payload: ModelTryPayload,
        picture: bytes,
        media_type: str,
        threshold: float | None,
        text_prompt: str,
    ) -> ModelTryResponse:
        """Ask a model about one picture before it is registered. Nothing is kept, and what goes wrong is part of the answer."""
        data = payload.model_dump(exclude={"capabilities", "model_id"})
        model = ModelBase.model_construct(
            **data, id="", description=None, capabilities=payload.capabilities
        )
        if speaks_standard(model):
            try:
                info = await self.look(model.endpoint_url, model.auth_token)
            except HTTPException as error:
                return ModelTryResponse(problem=error.detail, took_ms=0)
            model.endpoint_config = _as_stored(info, model.endpoint_config)["endpoint_config"]
            model.capabilities = info.capabilities()
            threshold = info.threshold if threshold is None else threshold
        can = model.capabilities or ModelCapabilities(supports_auto_detect=True)
        finds_by_itself = can.supports_auto_detect and not speaks_chat(model)
        sorts = can.supports_classification and not finds_by_itself
        answer = ModelTryResponse(kind="labels" if sorts else "objects", took_ms=0)
        file = (picture, f"picture.{media_type.rpartition('/')[2]}", media_type)
        level = 0.5 if threshold is None else threshold
        begun = time.monotonic()
        try:
            if speaks_moondream(model):
                answer.problem = "Moondream can only be tried after it is registered"
            elif sorts:
                answer.classified = await proxy.classify(model, *file)
            elif finds_by_itself:
                answer.found = await proxy.auto_detect(model, *file, level, None, False)
            elif not text_prompt.strip():
                answer.problem = f"{model.name} finds what it is asked for. Say what to look for"
            else:
                answer.found = await proxy.text_prompt(
                    model, *file, text_prompt, level, 0.5, 1.5, False
                )
        except (ModelAnswerError, UnsupportedByModelError, VisionLlmError) as error:
            answer.problem = str(error)
        except httpx.HTTPStatusError as error:
            said = _said_by(error.response)
            answer.problem = f"{model.name} answered with HTTP {error.response.status_code}" + (
                f": {said}" if said else ""
            )
        except httpx.TimeoutException:
            answer.problem = f"{model.name} took too long to answer"
        except httpx.HTTPError as error:
            logger.warning(f"Trying {model.endpoint_url} failed: {error}")
            answer.problem = f"{model.name} could not be reached"
        except ValidationError as error:
            logger.warning(f"Trying {model.endpoint_url} gave something else: {error}")
            answer.problem = (
                f"The answer of {model.name} could not be read. Check the names of its fields"
            )
        answer.took_ms = (time.monotonic() - begun) * 1000
        return answer

    async def _ask_health(self, model: ModelBase) -> tuple[bool, str, float | None]:
        """Whether a model answers, what it said and after how many milliseconds."""
        usual = EndpointConfig.model_fields["health_path"].default
        health_path = (model.endpoint_config or {}).get("health_path", usual)
        ask_first = None
        if health_path == usual and speaks_moondream(model):
            # Its cloud has no address for the health, but lists the models for free and refuses a wrong key
            ask_first = address(model, "models")
        return await self.health_checker.check_health(
            model.endpoint_url, model.auth_token, health_path=health_path, ask_first=ask_first
        )

    async def _ask_again(self, model: ModelBase) -> tuple[bool, str, float | None, dict]:
        """The health of a model that follows the standard, and what to store if it now says something else about itself."""
        begun = time.monotonic()
        try:
            info = await read_info(
                self.health_checker._get_client(),
                model.endpoint_url,
                model.auth_token,
                self.health_checker.timeout,
            )
        except ModelAnswerError as error:
            return False, str(error), None, {}
        took_ms = (time.monotonic() - begun) * 1000
        before = info_of(model)
        if before and before.kind != info.kind:
            now = "finds objects" if info.kind == "objects" else "sorts whole images"
            return False, f"It now {now}, so it has to be registered again", took_ms, {}
        news = {} if info == before else _as_stored(info, model.endpoint_config)
        return (
            True,
            "Healthy" + (f": version {info.version}" if info.version else ""),
            took_ms,
            news,
        )

    async def check_health(self, connection: AsyncConnection, model_id: str) -> ModelHealthResponse:
        """Perform health check on model.

        Parameters
        ----------
        connection : AsyncConnection
            Database connection
        model_id : str
            Model identifier

        Returns
        -------
        ModelHealthResponse
            Health check result
        """
        # Get model
        model = await self.repo.get_by_id(connection, model_id)

        # Perform health check
        news: dict = {}
        if speaks_standard(model):
            is_healthy, status_msg, response_time_ms, news = await self._ask_again(model)
            now = await self.repo.get_by_id(connection, model_id)
            if (now.endpoint_url, now.endpoint_config) != (
                model.endpoint_url,
                model.endpoint_config,
            ):
                news = {}  # An admin changed it while it was asked, and that counts
        else:
            is_healthy, status_msg, response_time_ms = await self._ask_health(model)

        # Update health status in database
        await self.repo.update(
            connection,
            model_id,
            {"is_healthy": is_healthy, "last_health_check": datetime.now(timezone.utc)} | news,
        )

        # Committed first, or a reader in between would put the old row back in the cache
        await connection.commit()
        self._invalidate_model_cache(model_id)

        return ModelHealthResponse(
            model_id=model_id,
            is_healthy=is_healthy,
            status_message=status_msg,
            response_time_ms=response_time_ms,
            checked_at=datetime.now(timezone.utc),
        )
