"""FastAPI application entry point for AnnotateANU API Core service."""

from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic_core import from_json, to_json
from starlette.middleware.gzip import GZipMiddleware

from app.config import settings
from app.helpers.database import get_async_engine, metadata
from app.helpers.errors import reference_message
from app.helpers.garbage import keep_collector_off_startup_objects
from app.helpers.logger import logger
from app.integrations.redis import RedisClient
from app.middleware.body_limit import LimitBody
from app.routers import access_tokens as access_tokens_router
from app.routers import admin as admin_router
from app.routers import analytics as analytics_router
from app.routers import annotations as annotations_router
from app.routers import attributes as attributes_router
from app.routers import auth as auth_router
from app.routers import auto_label as auto_label_router
from app.routers import cvat_imports as cvat_imports_router
from app.routers import dataset_versions as dataset_versions_router
from app.routers import exports as exports_router
from app.routers import history as history_router
from app.routers import image_classes as image_classes_router
from app.routers import image_sets as image_sets_router
from app.routers import images as images_router
from app.routers import inference as inference_router
from app.routers import jobs as jobs_router
from app.routers import model_server as model_server_router
from app.routers import models as models_router
from app.routers import moondream as moondream_router
from app.routers import polygon_simplify as polygon_simplify_router
from app.routers import predictions as predictions_router
from app.routers import project_images as project_images_router
from app.routers import project_look as project_look_router
from app.routers import project_overview as project_overview_router
from app.routers import projects as projects_router
from app.routers import qc as qc_router
from app.routers import share as share_router
from app.routers import shared_images as shared_images_router
from app.routers import storage as storage_router
from app.routers import tag_categories as tag_categories_router
from app.routers import tags as tags_router
from app.routers import tasks as tasks_router
from app.services.health_checker import HealthChecker
from app.services.inference_proxy import InferenceProxyService
from app.services.models import ModelService


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Lifespan context manager for startup and shutdown events.

    Parameters
    ----------
    app : FastAPI
        FastAPI application instance

    Yields
    ------
    dict
        State dictionary with initialized services
    """
    logger.info("Starting AnnotateANU API Core service...")

    # Initialize database engine
    engine = get_async_engine()
    logger.info("PostgreSQL database engine initialized")

    # Create tables if they don't exist (development only)
    # In production, use Alembic migrations
    if settings.API_CORE_DEBUG:
        async with engine.begin() as conn:
            await conn.run_sync(metadata.create_all)
        logger.info("Database tables ensured (dev mode)")

    # Initialize Redis
    redis_client = RedisClient(settings.REDIS_URL)
    logger.info("Redis client initialized")

    # Initialize health checker
    health_checker = HealthChecker()

    # Initialize model service for BYOM
    model_service = ModelService(redis_client, health_checker)
    logger.info("Model service initialized")

    # Initialize inference proxy service
    inference_proxy = InferenceProxyService(settings.SAM3_API_URL)
    logger.info(f"Inference proxy initialized (SAM3: {settings.SAM3_API_URL})")

    keep_collector_off_startup_objects()

    # Store in app state
    yield {
        "engine": engine,
        "redis_client": redis_client,
        "health_checker": health_checker,
        "model_service": model_service,
        "inference_proxy": inference_proxy,
    }

    # Shutdown
    logger.info("Shutting down API Core service...")
    await inference_proxy.aclose()
    await health_checker.aclose()
    await model_server_router.model_server_service.aclose()
    await engine.dispose()


# Create FastAPI app
app = FastAPI(
    title="AnnotateANU API",
    description="Core API service for AnnotateANU annotation platform",
    version=settings.API_CORE_VERSION,
    lifespan=lifespan,
)

# CORS middleware - allow all origins in dev mode
if settings.API_CORE_DEBUG:
    # Development: allow all origins without credentials
    cors_origins = ["*"]
    allow_credentials = False
else:
    # Production: specific origins with credentials
    cors_origins = settings.CORS_ORIGINS
    allow_credentials = True


class AnswerUnexpectedErrors:
    """Answer an uncaught exception from inside the CORS layer, so that a browser can read the answer.

    Starlette runs the handler for `Exception` outside every middleware, where no CORS headers are added and the web app only sees a failed request.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        started = False

        async def watched_send(message):
            nonlocal started
            started = started or message["type"] == "http.response.start"
            await send(message)

        try:
            await self.app(scope, receive, watched_send)
        except Exception as exc:
            if started:
                raise
            answer = await global_exception_handler(Request(scope), exc)
            # The exception stops here, so uvicorn keeps the connection
            del answer.headers["connection"]
            await answer(scope, receive, send)


# The first one registered is the innermost
app.add_middleware(AnswerUnexpectedErrors)

# Registered before CORS so that CORS wraps GZip (Starlette applies middleware in
# reverse registration order) and the CORS headers are added to compressed responses.
# Level 4 is 5 to 7 times faster than the default 9 on this API's JSON and about 6 % larger.
app.add_middleware(GZipMiddleware, minimum_size=1000, compresslevel=4)

# Also inside CORS, so that a browser can read why an upload is refused
app.add_middleware(LimitBody)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=allow_credentials,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Exception handlers with standardized response format: { data, message, success, status_code, meta }
@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """Handle validation errors with standardized format."""
    # The rejected input is echoed back and can be anything the request held: an uploaded file, bytes, NaN
    errors = from_json(
        to_json(exc.errors(), fallback=str, inf_nan_mode="strings", bytes_mode="base64")
    )
    # Extract first error message for main message
    first_error = errors[0] if errors else {}
    field = ".".join(str(loc) for loc in first_error.get("loc", [])) if first_error else "unknown"
    msg = first_error.get("msg", "Validation error")

    return JSONResponse(
        status_code=422,
        content={
            "data": None,
            "message": f"{field}: {msg}",
            "success": False,
            "status_code": 422,
            "meta": {"errors": errors},
        },
    )


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    """Handle HTTP exceptions with standardized format."""
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "data": None,
            "message": exc.detail,
            "success": False,
            "status_code": exc.status_code,
            "meta": None,
        },
    )


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    """Log an uncaught exception under a reference number and answer with that number only.

    The exception's own text can hold SQL, parameters or file paths, so it stays in the log.
    """
    error_id = uuid4().hex[:12]
    logger.error(
        f"Unhandled exception {error_id} on {request.method} {request.url.path}", exc_info=exc
    )
    # uvicorn closes the connection once this exception is re-raised. Saying so stops a client from sending its next request down a socket that is about to be reset.
    return JSONResponse(
        status_code=500,
        headers={"Connection": "close"},
        content={
            "data": None,
            "message": reference_message(error_id),
            "success": False,
            "status_code": 500,
            "meta": {"error_id": error_id},
        },
    )


# Include routers
app.include_router(auth_router.router)
app.include_router(access_tokens_router.router)
app.include_router(admin_router.router)
app.include_router(cvat_imports_router.router)
app.include_router(projects_router.router)
app.include_router(project_overview_router.router)
app.include_router(history_router.router)
app.include_router(tasks_router.router)
app.include_router(jobs_router.router)
app.include_router(images_router.router)
app.include_router(annotations_router.router)
app.include_router(predictions_router.router)
app.include_router(image_classes_router.router)
app.include_router(auto_label_router.router)
app.include_router(models_router.router)
app.include_router(model_server_router.router)
app.include_router(inference_router.router)
app.include_router(moondream_router.router)
app.include_router(share_router.router)
app.include_router(shared_images_router.router)
app.include_router(tag_categories_router.router)
app.include_router(tags_router.router)
app.include_router(project_images_router.router)
app.include_router(project_look_router.router)
app.include_router(image_sets_router.router)
app.include_router(polygon_simplify_router.router)
app.include_router(attributes_router.router)
app.include_router(exports_router.router)
app.include_router(dataset_versions_router.router)
app.include_router(analytics_router.router)
app.include_router(qc_router.router)
app.include_router(storage_router.router)


# Root endpoint
@app.get("/")
async def root():
    """Root endpoint.

    Returns
    -------
    dict
        Service information
    """
    return {
        "service": "annotateanu-api",
        "version": settings.API_CORE_VERSION,
        "status": "running",
    }


# Health check endpoint
@app.get("/health")
async def health():
    """Health check endpoint.

    Returns
    -------
    dict
        Health status
    """
    return {
        "status": "healthy",
        "service": "annotateanu-api",
        "version": settings.API_CORE_VERSION,
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app.main:app",
        host=settings.API_CORE_HOST,
        port=settings.API_CORE_PORT,
        reload=settings.API_CORE_DEBUG,
    )
