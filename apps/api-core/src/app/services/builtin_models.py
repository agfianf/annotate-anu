"""The models that are there without being registered."""

from datetime import datetime

from app.schemas.models.base import ModelBase, ModelCapabilities
from app.services.mock_classifier import IMAGENET_SUBSET
from app.services.mock_detector import COCO_SUBSET


def _get_sam3_model(sam3_url: str) -> ModelBase:
    """Create pseudo-model for built-in SAM3.

    Parameters
    ----------
    sam3_url : str
        SAM3 API URL

    Returns
    -------
    ModelBase
        SAM3 model configuration
    """
    now = datetime.now()
    return ModelBase(
        id="sam3",
        name="SAM3 (Built-in)",
        endpoint_url=sam3_url,
        auth_token=None,
        capabilities=ModelCapabilities(
            supports_text_prompt=True,
            supports_bbox_prompt=True,
            supports_auto_detect=False,
            supports_class_filter=False,
            output_types=["polygon"],
        ),
        description="Segment Anything Model 3 - Built-in segmentation model",
        is_active=True,
        is_healthy=True,
        last_health_check=now,
        created_at=now,
        updated_at=now,
    )


def _get_mock_classifier_model() -> ModelBase:
    """Create pseudo-model for built-in mock classifier.

    Returns
    -------
    ModelBase
        Mock classifier model configuration
    """
    now = datetime.now()
    return ModelBase(
        id="mock-classifier",
        name="Mock Classifier (Demo)",
        endpoint_url="internal://mock-classifier",
        auth_token=None,
        capabilities=ModelCapabilities(
            supports_text_prompt=False,
            supports_bbox_prompt=False,
            supports_auto_detect=False,
            supports_class_filter=False,
            supports_classification=True,
            output_types=[],
            classes=IMAGENET_SUBSET,
        ),
        description="Mock classifier for testing - generates random but reproducible predictions",
        is_active=True,
        is_healthy=True,
        last_health_check=now,
        created_at=now,
        updated_at=now,
    )


def _get_mock_detector_model() -> ModelBase:
    """Create pseudo-model for built-in mock detector.

    Returns
    -------
    ModelBase
        Mock detector model configuration
    """
    now = datetime.now()
    return ModelBase(
        id="mock-detector",
        name="Mock Detector (Demo)",
        endpoint_url="internal://mock-detector",
        auth_token=None,
        capabilities=ModelCapabilities(
            supports_text_prompt=False,
            supports_bbox_prompt=False,
            supports_auto_detect=True,
            supports_class_filter=True,
            supports_classification=False,
            output_types=["bbox"],
            classes=COCO_SUBSET,
        ),
        description="Mock detector for testing - generates random but reproducible bounding boxes",
        is_active=True,
        is_healthy=True,
        last_health_check=now,
        created_at=now,
        updated_at=now,
    )


def _get_mock_segmenter_model() -> ModelBase:
    """Create pseudo-model for built-in mock segmenter.

    Returns
    -------
    ModelBase
        Mock segmenter model configuration
    """
    now = datetime.now()
    return ModelBase(
        id="mock-segmenter",
        name="Mock Segmenter (Demo)",
        endpoint_url="internal://mock-segmenter",
        auth_token=None,
        capabilities=ModelCapabilities(
            supports_text_prompt=True,
            supports_bbox_prompt=True,
            supports_auto_detect=True,
            supports_class_filter=True,
            supports_classification=False,
            output_types=["bbox", "polygon"],
            classes=COCO_SUBSET,
        ),
        description="Mock segmenter for testing - generates random but reproducible polygon masks",
        is_active=True,
        is_healthy=True,
        last_health_check=now,
        created_at=now,
        updated_at=now,
    )


def builtin_model(model_id: str, sam3_url: str) -> ModelBase | None:
    """The built-in model with this id, if there is one."""
    if model_id == "sam3":
        return _get_sam3_model(sam3_url)
    if model_id == "mock-classifier":
        return _get_mock_classifier_model()
    if model_id == "mock-detector":
        return _get_mock_detector_model()
    if model_id == "mock-segmenter":
        return _get_mock_segmenter_model()
    return None
