"""SAM3 API endpoints for image segmentation."""

import json

from fastapi import APIRouter, File, Form, HTTPException, Request, Response, UploadFile, status
from pydantic import BaseModel

from app.helpers.logger import logger
from app.helpers.response_api import JsonResponse
from app.integrations.sam3.inference import ImageNotPreparedError
from app.schemas.sam3 import BatchInferenceResult, InferenceResult, PreparedImage

router = APIRouter(prefix="/api/v1/sam3", tags=["SAM3 Inference"])


def _json_response(payload: BaseModel, status_code: int = status.HTTP_200_OK) -> Response:
    """Serialise a response model exactly once.

    Returning a pydantic object from a route makes FastAPI dump it, re-validate it
    against ``response_model`` and then run ``jsonable_encoder`` over it - three full
    passes over every polygon vertex. Returning a ``Response`` skips all of that while
    ``response_model`` still documents the schema in OpenAPI.
    """
    return Response(content=payload.model_dump_json(), media_type="application/json", status_code=status_code)


def _require_image(image: UploadFile | None, image_key: str | None) -> None:
    if image is None and not image_key:
        raise ValueError("Send an image, or the image_key of a prepared one")


_NOT_PREPARED = HTTPException(
    status_code=status.HTTP_409_CONFLICT,
    detail="The image is no longer prepared. Send the request again with the image.",
)

IMAGE_KEY = Form(None, description="Key from /prepare, instead of sending the image again. 409 when it has expired")


@router.post(
    "/prepare",
    response_model=JsonResponse[PreparedImage, None],
    status_code=status.HTTP_200_OK,
    description="Compute and cache an image's features ahead of the first prompt. The returned image_key can replace the image in text, bbox and point requests while the image stays cached.",
)
async def prepare_image(
    request: Request,
    image: UploadFile = File(..., description="Image file to prepare"),
    for_points: bool = Form(False, description="Prepare for point prompts instead of text and box prompts"),
):
    """Encode an image before the user prompts it."""
    try:
        prepared = await request.state.sam3_inference.prepare(image, for_points)
        return _json_response(
            JsonResponse(data=PreparedImage(**prepared), message="Image prepared", status_code=status.HTTP_200_OK)
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    except Exception as e:
        logger.error(f"Error preparing image: {e}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Preparing the image failed")


@router.post(
    "/inference/text",
    response_model=JsonResponse[InferenceResult, None],
    status_code=status.HTTP_200_OK,
    description="Run SAM3 inference with text prompt on single image. Returns bounding boxes, confidence scores, and polygon coordinates for each detected object's segmentation mask.",
)
async def inference_text(
    request: Request,
    image: UploadFile | None = File(None, description="Image file to process"),
    image_key: str | None = IMAGE_KEY,
    text_prompt: str = Form(..., description="Text description of objects to segment"),
    threshold: float = Form(0.5, ge=0.0, le=1.0, description="Detection confidence threshold"),
    mask_threshold: float = Form(0.5, ge=0.0, le=1.0, description="Mask generation threshold"),
    simplify_tolerance: float = Form(1.5, ge=0.0, le=10.0, description="Polygon simplification tolerance"),
    return_visualization: bool = Form(False, description="Generate visualization image"),
):
    """Run text-based inference on uploaded image.

    Parameters
    ----------
    request : Request
        FastAPI request object
    response : Response
        FastAPI response object
    image : UploadFile | None
        Uploaded image file
    image_key : str | None
        Key of a prepared image, used when no image is sent
    text_prompt : str
        Text description of objects to segment
    threshold : float
        Detection confidence threshold
    mask_threshold : float
        Mask generation threshold
    simplify_tolerance : float
        Polygon simplification tolerance
    return_visualization : bool
        Whether to generate visualization

    Returns
    -------
    JsonResponse[InferenceResult, None]
        Inference results with job ID and detection data
    """
    try:
        _require_image(image, image_key)
        # Get inference instance from app state
        sam3_inference = request.state.sam3_inference

        # Run inference
        result = await sam3_inference.inference_text(
            image_file=image,
            image_key=image_key,
            text_prompt=text_prompt,
            threshold=threshold,
            mask_threshold=mask_threshold,
            simplify_tolerance=simplify_tolerance,
            return_visualization=return_visualization,
        )

        # Build response
        inference_result = InferenceResult(**result)

        return _json_response(
            JsonResponse(
                data=inference_result,
                message=f"Successfully processed image with text prompt. Found {result['num_objects']} objects.",
                status_code=status.HTTP_200_OK,
            )
        )

    except ImageNotPreparedError:
        raise _NOT_PREPARED
    except ValueError as e:
        logger.error(f"Validation error in text inference: {e}")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    except Exception as e:
        logger.error(f"Error in text inference: {e}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Inference failed")


@router.post(
    "/inference/bbox",
    response_model=JsonResponse[InferenceResult, None],
    status_code=status.HTTP_200_OK,
    description="Run SAM3 inference with bounding box prompts on single image. Returns bounding boxes, confidence scores, and polygon coordinates for each detected object's segmentation mask.",
)
async def inference_bbox(
    request: Request,
    image: UploadFile | None = File(None, description="Image file to process"),
    image_key: str | None = IMAGE_KEY,
    bounding_boxes: str = Form(..., description="JSON array of bounding boxes: [[x1,y1,x2,y2,label], ...]"),
    threshold: float = Form(0.5, ge=0.0, le=1.0, description="Detection confidence threshold"),
    mask_threshold: float = Form(0.5, ge=0.0, le=1.0, description="Mask generation threshold"),
    simplify_tolerance: float = Form(1.5, ge=0.0, le=10.0, description="Polygon simplification tolerance"),
    return_visualization: bool = Form(False, description="Generate visualization image"),
):
    """Run bounding box-based inference on uploaded image.

    Parameters
    ----------
    request : Request
        FastAPI request object
    response : Response
        FastAPI response object
    image : UploadFile | None
        Uploaded image file
    image_key : str | None
        Key of a prepared image, used when no image is sent
    bounding_boxes : str
        JSON string of bounding boxes
    threshold : float
        Detection confidence threshold
    mask_threshold : float
        Mask generation threshold
    simplify_tolerance : float
        Polygon simplification tolerance
    return_visualization : bool
        Whether to generate visualization

    Returns
    -------
    JsonResponse[InferenceResult, None]
        Inference results
    """
    try:
        _require_image(image, image_key)
        # Parse bounding boxes JSON
        try:
            boxes_data = json.loads(bounding_boxes)
        except json.JSONDecodeError:
            raise ValueError("Invalid JSON format for bounding_boxes")

        # Extract boxes and labels
        boxes = [[b[0], b[1], b[2], b[3]] for b in boxes_data]
        labels = [b[4] if len(b) > 4 else 1 for b in boxes_data]  # Default to positive

        # Get inference instance
        sam3_inference = request.state.sam3_inference

        # Run inference
        result = await sam3_inference.inference_bbox(
            image_file=image,
            image_key=image_key,
            bounding_boxes=boxes,
            box_labels=labels,
            threshold=threshold,
            mask_threshold=mask_threshold,
            simplify_tolerance=simplify_tolerance,
            return_visualization=return_visualization,
        )

        # Build response
        inference_result = InferenceResult(**result)

        return _json_response(
            JsonResponse(
                data=inference_result,
                message=f"Successfully processed image with bbox prompts. Found {result['num_objects']} objects.",
                status_code=status.HTTP_200_OK,
            )
        )

    except ImageNotPreparedError:
        raise _NOT_PREPARED
    except ValueError as e:
        logger.error(f"Validation error in bbox inference: {e}")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    except Exception as e:
        logger.error(f"Error in bbox inference: {e}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Inference failed")


@router.post(
    "/inference/batch",
    response_model=JsonResponse[BatchInferenceResult, None],
    status_code=status.HTTP_200_OK,
    description="Run SAM3 inference on multiple images in batch. Returns bounding boxes, confidence scores, and polygon coordinates for each detected object in each image.",
)
async def inference_batch(
    request: Request,
    images: list[UploadFile] = File(..., description="List of image files to process"),
    text_prompts: str = Form(..., description="JSON array of text prompts (one per image, null for none)"),
    threshold: float = Form(0.5, ge=0.0, le=1.0, description="Detection confidence threshold"),
    mask_threshold: float = Form(0.5, ge=0.0, le=1.0, description="Mask generation threshold"),
    simplify_tolerance: float = Form(1.5, ge=0.0, le=10.0, description="Polygon simplification tolerance"),
    return_visualizations: bool = Form(False, description="Generate visualization images"),
):
    """Run batch inference on multiple images.

    Parameters
    ----------
    request : Request
        FastAPI request object
    response : Response
        FastAPI response object
    images : list[UploadFile]
        List of uploaded image files
    text_prompts : str
        JSON array of text prompts
    threshold : float
        Detection confidence threshold
    mask_threshold : float
        Mask generation threshold
    simplify_tolerance : float
        Polygon simplification tolerance
    return_visualizations : bool
        Whether to generate visualizations

    Returns
    -------
    JsonResponse[BatchInferenceResult, None]
        Batch inference results
    """
    try:
        # Parse text prompts JSON
        try:
            prompts_list = json.loads(text_prompts)
        except json.JSONDecodeError:
            raise ValueError("Invalid JSON format for text_prompts")

        # Validate length match
        if len(images) != len(prompts_list):
            raise ValueError(f"Number of images ({len(images)}) must match number of prompts ({len(prompts_list)})")

        # Get inference instance
        sam3_inference = request.state.sam3_inference

        # Run batch inference
        result = await sam3_inference.inference_batch(
            image_files=images,
            text_prompts=prompts_list,
            threshold=threshold,
            mask_threshold=mask_threshold,
            simplify_tolerance=simplify_tolerance,
            return_visualizations=return_visualizations,
        )

        # Build response
        batch_result = BatchInferenceResult(**result)

        return _json_response(
            JsonResponse(
                data=batch_result,
                message=f"Successfully processed {result['total_images']} images in batch.",
                status_code=status.HTTP_200_OK,
            )
        )

    except ValueError as e:
        logger.error(f"Validation error in batch inference: {e}")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    except Exception as e:
        logger.error(f"Error in batch inference: {e}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Batch inference failed")


#: Each point is a run of its own on the only GPU thread. Nobody clicks this often on one object.
MAX_POINTS = 100


@router.post(
    "/inference/point",
    response_model=JsonResponse[InferenceResult, None],
    status_code=status.HTTP_200_OK,
    description="Segment the object under a click point. Returns the single best instance mask.",
)
async def inference_point(
    request: Request,
    image: UploadFile | None = File(None, description="Image file to process"),
    image_key: str | None = IMAGE_KEY,
    points: str = Form(..., description="JSON array of [x, y] click points"),
    point_labels: str | None = Form(None, description="JSON array of 1 (foreground) / 0 (background)"),
    simplify_tolerance: float = Form(1.5, ge=0.0, le=10.0, description="Polygon simplification tolerance"),
):
    """Segment the instance under one or more click points.

    Parameters
    ----------
    image : UploadFile | None
        Uploaded image file
    image_key : str | None
        Key of a prepared image, used when no image is sent
    points : str
        JSON array of [x, y] points
    point_labels : str | None
        JSON array of point labels, defaults to all foreground
    simplify_tolerance : float
        Polygon simplification tolerance

    Returns
    -------
    JsonResponse[InferenceResult, None]
        Best instance mask for the clicked object
    """
    try:
        _require_image(image, image_key)
        parsed_points = json.loads(points)
        if not parsed_points:
            raise ValueError("At least one point is required")
        if len(parsed_points) > MAX_POINTS:
            raise ValueError(f"At most {MAX_POINTS} points can be given")

        parsed_labels = json.loads(point_labels) if point_labels else [1] * len(parsed_points)
        if len(parsed_labels) != len(parsed_points):
            raise ValueError("points and point_labels must be the same length")

        sam3_inference = request.state.sam3_inference
        result = await sam3_inference.inference_point(
            image_file=image,
            image_key=image_key,
            points=parsed_points,
            point_labels=parsed_labels,
            simplify_tolerance=simplify_tolerance,
        )

        return _json_response(
            JsonResponse(
                data=InferenceResult(**result),
                message=f"Segmented {result['num_objects']} object(s) from point prompt.",
                status_code=status.HTTP_200_OK,
            )
        )

    except json.JSONDecodeError as e:
        logger.error(f"Invalid JSON in point inference: {e}")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Invalid JSON: {e}")
    except ImageNotPreparedError:
        raise _NOT_PREPARED
    except ValueError as e:
        logger.error(f"Validation error in point inference: {e}")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    except Exception as e:
        logger.error(f"Error in point inference: {e}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Inference failed")


@router.get(
    "/health",
    status_code=status.HTTP_200_OK,
    description="Health check endpoint",
)
async def health_check(request: Request):
    """Check API health status.

    Returns
    -------
    dict
        Health status, including whether the models are loaded and where
    """
    sam3_inference = getattr(request.state, "sam3_inference", None)
    model_loaded = sam3_inference is not None and sam3_inference.model is not None
    return {
        "status": "healthy" if model_loaded else "starting",
        "service": "SAM3 API",
        "model_loaded": model_loaded,
        "tracker_loaded": bool(sam3_inference is not None and sam3_inference.tracker_model is not None),
        "device": sam3_inference.device if sam3_inference is not None else None,
    }
