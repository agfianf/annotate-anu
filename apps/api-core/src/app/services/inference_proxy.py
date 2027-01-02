"""Service for proxying inference requests to model backends."""

import asyncio
import json
import time

import httpx
from pydantic import ValidationError

from app.helpers.images import upright_for_a_model, upright_size
from app.helpers.logger import logger
from app.schemas.inference.response import (
    ClassificationResponse,
    ClassPrediction,
    InferenceResponse,
    MaskPolygon,
    QueryResponse,
)
from app.schemas.models.base import ModelBase
from app.services.moondream_proxy import MoondreamProxyService, speaks_moondream
from app.services.standard_model import (
    ModelAnswerError,
    StandardModelService,
    speaks_standard,
)
from app.services.vision_llm import VisionLlmService, speaks_chat


class UnsupportedByModelError(ValueError):
    """The model cannot do what was asked of it; the message is for the user."""


class InferenceProxyService:
    """Proxy inference requests to backend models.

    This service routes inference requests to either:
    - The built-in SAM3 API (api-inference)
    - Models that follow the standard of this app, through StandardModelService
    - Other BYOM model endpoints, whose answers are mapped
    - Vision LLMs behind the chat completions format, through VisionLlmService
    - Moondream, which has an API of its own, through MoondreamProxyService

    All responses are normalized to the standard InferenceResponse format.
    """

    def __init__(self, sam3_url: str):
        """Initialize with SAM3 API URL.

        Parameters
        ----------
        sam3_url : str
            URL of the SAM3 API inference service
        """
        self.sam3_url = sam3_url.rstrip("/")
        self.timeout = 120.0  # 2 minutes for model inference
        self._client: httpx.AsyncClient | None = None
        self.standard = StandardModelService(self._get_client)
        self.vision_llm = VisionLlmService(self._get_client)
        self.moondream = MoondreamProxyService(self._get_client)

    def _get_client(self) -> httpx.AsyncClient:
        """Return the shared HTTP client, creating it on first use.

        One long-lived client keeps a connection pool across requests instead of paying
        a TCP (and TLS) handshake on every call.
        """
        if self._client is None:
            self._client = httpx.AsyncClient(
                timeout=httpx.Timeout(self.timeout, connect=5.0),
                limits=httpx.Limits(max_connections=100, max_keepalive_connections=20),
            )
        return self._client

    async def aclose(self) -> None:
        """Close the shared HTTP client and its pooled connections."""
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    async def text_prompt(
        self,
        model: ModelBase,
        image_bytes: bytes,
        image_filename: str,
        image_content_type: str,
        text_prompt: str,
        threshold: float,
        mask_threshold: float,
        simplify_tolerance: float,
        return_visualization: bool,
        authorization: str | None = None,
    ) -> InferenceResponse:
        """Proxy text prompt inference.

        Parameters
        ----------
        model : ModelBase
            Model to use for inference (includes endpoint_url for BYOM)
        image_bytes : bytes
            Image file bytes
        image_filename : str
            Original filename
        image_content_type : str
            MIME type of the image
        text_prompt : str
            Text description of objects to segment
        threshold : float
            Detection confidence threshold
        mask_threshold : float
            Mask generation threshold
        return_visualization : bool
            Whether to return visualization image
        authorization : str | None
            Who is asking, for the built-in SAM3. No other model gets it

        Returns
        -------
        InferenceResponse
            Standardized inference response
        """
        if model.id == "sam3":
            return await self._sam3_text_prompt(
                image_bytes,
                image_filename,
                image_content_type,
                text_prompt,
                threshold,
                mask_threshold,
                simplify_tolerance,
                return_visualization,
                authorization,
            )

        if speaks_chat(model):
            return await self.vision_llm.find(model, image_bytes, text_prompt)

        # Check if this is a mock segmenter
        is_mock_segmenter = (
            model.id == "mock-segmenter" or model.endpoint_url == "internal://mock-segmenter"
        )

        if is_mock_segmenter:
            return await self._mock_segment(
                model,
                image_bytes,
                "text",
                text_prompt=text_prompt,
                threshold=threshold,
            )

        return await self._byom_inference(
            model,
            image_bytes,
            image_filename,
            image_content_type,
            "text",
            text_prompt=text_prompt,
            threshold=threshold,
            mask_threshold=mask_threshold,
            simplify_tolerance=simplify_tolerance,
            return_visualization=return_visualization,
        )

    async def bbox_prompt(
        self,
        model: ModelBase,
        image_bytes: bytes,
        image_filename: str,
        image_content_type: str,
        bounding_boxes: list[list[float]],
        threshold: float,
        mask_threshold: float,
        simplify_tolerance: float,
        return_visualization: bool,
        authorization: str | None = None,
    ) -> InferenceResponse:
        """Proxy bounding box prompt inference.

        Parameters
        ----------
        model : ModelBase
            Model to use for inference
        image_bytes : bytes
            Image file bytes
        image_filename : str
            Original filename
        image_content_type : str
            MIME type of the image
        bounding_boxes : list[list[float]]
            List of [x1, y1, x2, y2, label] bounding boxes
        threshold : float
            Detection confidence threshold
        mask_threshold : float
            Mask generation threshold
        return_visualization : bool
            Whether to return visualization image
        authorization : str | None
            Who is asking, for the built-in SAM3. No other model gets it

        Returns
        -------
        InferenceResponse
            Standardized inference response
        """
        if model.id == "sam3":
            return await self._sam3_bbox_prompt(
                image_bytes,
                image_filename,
                image_content_type,
                bounding_boxes,
                threshold,
                mask_threshold,
                simplify_tolerance,
                return_visualization,
                authorization,
            )

        # Check if this is a mock segmenter
        is_mock_segmenter = (
            model.id == "mock-segmenter" or model.endpoint_url == "internal://mock-segmenter"
        )

        if is_mock_segmenter:
            return await self._mock_segment(
                model,
                image_bytes,
                "bbox",
                bounding_boxes=bounding_boxes,
                threshold=threshold,
            )

        return await self._byom_inference(
            model,
            image_bytes,
            image_filename,
            image_content_type,
            "bbox",
            bounding_boxes=bounding_boxes,
            threshold=threshold,
            mask_threshold=mask_threshold,
            simplify_tolerance=simplify_tolerance,
            return_visualization=return_visualization,
        )

    async def auto_detect(
        self,
        model: ModelBase,
        image_bytes: bytes,
        image_filename: str,
        image_content_type: str,
        threshold: float,
        class_filter: list[str] | None,
        return_visualization: bool,
    ) -> InferenceResponse:
        """Proxy auto-detection inference (BYOM only).

        Parameters
        ----------
        model : ModelBase
            Model to use for inference
        image_bytes : bytes
            Image file bytes
        image_filename : str
            Original filename
        image_content_type : str
            MIME type of the image
        threshold : float
            Detection confidence threshold
        class_filter : list[str] | None
            Optional list of classes to filter
        return_visualization : bool
            Whether to return visualization image

        Returns
        -------
        InferenceResponse
            Standardized inference response

        Raises
        ------
        ValueError
            If SAM3 model is used (doesn't support auto-detection)
        """
        if model.id == "sam3":
            raise UnsupportedByModelError("SAM3 does not support auto-detection")

        if speaks_standard(model):
            return await self.standard.find(model, image_bytes, threshold, class_filter)

        # Check if this is a mock detector or mock segmenter
        is_mock_detector = (
            model.id == "mock-detector" or model.endpoint_url == "internal://mock-detector"
        )
        is_mock_segmenter = (
            model.id == "mock-segmenter" or model.endpoint_url == "internal://mock-segmenter"
        )

        if is_mock_detector:
            return await self._mock_detect(
                model,
                image_bytes,
                threshold=threshold,
                class_filter=class_filter,
            )

        if is_mock_segmenter:
            return await self._mock_segment(
                model,
                image_bytes,
                "auto",
                threshold=threshold,
                class_filter=class_filter,
            )

        return await self._byom_inference(
            model,
            image_bytes,
            image_filename,
            image_content_type,
            "auto",
            threshold=threshold,
            class_filter=class_filter,
            return_visualization=return_visualization,
        )

    async def classify(
        self,
        model: ModelBase,
        image_bytes: bytes,
        image_filename: str,
        image_content_type: str,
        top_k: int = 5,
    ) -> ClassificationResponse:
        """Proxy classification inference to mock or external BYOM model.

        Unlike detection/segmentation, classification produces whole-image labels
        with probability distributions rather than spatial outputs.

        Parameters
        ----------
        model : ModelBase
            Model to use for classification
        image_bytes : bytes
            Image file bytes
        image_filename : str
            Original filename
        image_content_type : str
            MIME type of the image
        top_k : int
            Number of top predictions to return

        Returns
        -------
        ClassificationResponse
            Classification result with top-k predictions

        Raises
        ------
        ValueError
            If model doesn't support classification
        """
        if model.id == "sam3":
            raise UnsupportedByModelError("SAM3 does not support classification")

        if speaks_standard(model):
            return await self.standard.classify(model, image_bytes, top_k)

        # Check if this is a mock classifier (built-in or registered)
        is_mock = (
            model.id == "mock-classifier"
            or model.endpoint_url == "internal://mock-classifier"
            or (model.capabilities and getattr(model.capabilities, "is_mock", False))
        )

        if is_mock:
            # Use mock classifier with model's custom classes if defined
            custom_classes = None
            if model.capabilities and model.capabilities.classes:
                custom_classes = model.capabilities.classes

            from app.services.mock_classifier import MockClassifierService

            classifier = MockClassifierService(class_list=custom_classes)
            return await classifier.classify(image_bytes, top_k=top_k)

        return await self._byom_classify(
            model,
            image_bytes,
            image_filename,
            image_content_type,
            top_k,
        )

    async def query(self, model: ModelBase, image_bytes: bytes, question: str) -> QueryResponse:
        """Ask a vision LLM or Moondream about an image. Without a question it says what can be seen."""
        if speaks_moondream(model):
            return await self.moondream.tags(model, image_bytes, question)
        if not speaks_chat(model):
            raise UnsupportedByModelError(f"Model {model.name} does not answer questions")
        return await self.vision_llm.query(model, image_bytes, question)

    async def _mock_detect(
        self,
        model: ModelBase,
        image_bytes: bytes,
        threshold: float = 0.5,
        class_filter: list[str] | None = None,
    ) -> InferenceResponse:
        """Handle mock detection inference.

        Parameters
        ----------
        model : ModelBase
            Mock detector model (used for custom classes)
        image_bytes : bytes
            Image file bytes
        threshold : float
            Detection confidence threshold
        class_filter : list[str] | None
            Optional list of classes to filter

        Returns
        -------
        InferenceResponse
            Mock detection result with bounding boxes
        """
        from io import BytesIO

        from PIL import Image

        from app.services.mock_detector import MockDetectorService

        # Get image dimensions
        img = Image.open(BytesIO(image_bytes))
        width, height = upright_size(img)

        # Get custom classes from model capabilities
        custom_classes = None
        if model.capabilities and model.capabilities.classes:
            custom_classes = model.capabilities.classes

        detector = MockDetectorService(class_list=custom_classes)
        return await detector.detect(
            image_bytes,
            width,
            height,
            threshold=threshold,
            class_filter=class_filter,
        )

    async def _mock_segment(
        self,
        model: ModelBase,
        image_bytes: bytes,
        mode: str,
        text_prompt: str | None = None,
        bounding_boxes: list[list[float]] | None = None,
        threshold: float = 0.5,
        class_filter: list[str] | None = None,
    ) -> InferenceResponse:
        """Handle mock segmentation inference.

        Parameters
        ----------
        model : ModelBase
            Mock segmenter model (used for custom classes)
        image_bytes : bytes
            Image file bytes
        mode : str
            Inference mode: 'auto', 'text', or 'bbox'
        text_prompt : str | None
            Text prompt for 'text' mode
        bounding_boxes : list[list[float]] | None
            Bounding boxes for 'bbox' mode
        threshold : float
            Detection confidence threshold
        class_filter : list[str] | None
            Optional list of classes to filter (for 'auto' mode)

        Returns
        -------
        InferenceResponse
            Mock segmentation result with polygon masks
        """
        from io import BytesIO

        from PIL import Image

        from app.services.mock_segmenter import MockSegmenterService

        # Get image dimensions
        img = Image.open(BytesIO(image_bytes))
        width, height = upright_size(img)

        # Get custom classes from model capabilities
        custom_classes = None
        if model.capabilities and model.capabilities.classes:
            custom_classes = model.capabilities.classes

        segmenter = MockSegmenterService(class_list=custom_classes)
        return await segmenter.segment(
            image_bytes,
            width,
            height,
            mode,
            text_prompt=text_prompt,
            bounding_boxes=bounding_boxes,
            threshold=threshold,
            class_filter=class_filter,
        )

    @staticmethod
    def _refuse_other_formats(model: ModelBase) -> None:
        """What is posted as a form means nothing to them, whatever their capabilities say."""
        if speaks_standard(model):
            raise UnsupportedByModelError(f"Model {model.name} does not take prompts")
        if speaks_chat(model):
            raise UnsupportedByModelError(
                f"Model {model.name} is a vision LLM, which finds objects by name and answers questions only"
            )

    async def _byom_classify(
        self,
        model: ModelBase,
        image_bytes: bytes,
        image_filename: str,
        image_content_type: str,
        top_k: int,
    ) -> ClassificationResponse:
        """Call external BYOM classification endpoint.

        Parameters
        ----------
        model : ModelBase
            BYOM model configuration
        image_bytes : bytes
            Image file bytes
        image_filename : str
            Original filename
        image_content_type : str
            MIME type
        top_k : int
            Number of top predictions

        Returns
        -------
        ClassificationResponse
            Classification result
        """
        self._refuse_other_formats(model)
        image_bytes = await asyncio.to_thread(upright_for_a_model, image_bytes)

        # Get custom endpoint path from config
        classification_path = "/classify"
        response_mapping = None
        if model.endpoint_config:
            classification_path = model.endpoint_config.get("classification_path", "/classify")
            response_mapping = model.endpoint_config.get("classification_response_mapping")

        url = f"{model.endpoint_url.rstrip('/')}{classification_path}"

        logger.info(
            f"Proxying classify: image size={len(image_bytes)} bytes, filename={image_filename}"
        )

        headers = {}
        if model.auth_token:
            headers["Authorization"] = f"Bearer {model.auth_token}"

        files = {"image": (image_filename, image_bytes, image_content_type)}
        data = {"top_k": str(top_k)}

        logger.info(f"Proxying classification to BYOM: {url}")
        start_time = time.time()

        client = self._get_client()
        response = await client.post(url, files=files, data=data, headers=headers)
        response.raise_for_status()

        elapsed_ms = (time.time() - start_time) * 1000
        logger.info(f"BYOM classification completed in {elapsed_ms:.0f}ms")

        return self._normalize_classification_response(
            self._answer_of(model, response), response_mapping, model, elapsed_ms
        )

    @staticmethod
    def _answer_of(model: ModelBase, response: httpx.Response) -> dict | list:
        """What a server answered, whether or not it is wrapped in `data`."""
        try:
            answer = response.json()
        except ValueError:
            raise ModelAnswerError(f"The answer of {model.name} is not JSON") from None
        return answer["data"] if isinstance(answer, dict) and "data" in answer else answer

    def _normalize_classification_response(
        self,
        data: dict | list,
        response_mapping: dict | None,
        model: ModelBase,
        elapsed_ms: float,
    ) -> ClassificationResponse:
        """The answer of a classifier that does not follow the standard.

        Parameters
        ----------
        data : dict | list
            Raw API response data
        response_mapping : dict | None
            Custom field mapping configuration
        model : ModelBase
            The model that answered
        elapsed_ms : float
            Processing time in milliseconds

        Returns
        -------
        ClassificationResponse
            Normalized classification response

        Raises
        ------
        ModelAnswerError
            If no label with a score can be found in it
        """
        mapping = response_mapping or {}

        def named(field: str, usual: str):
            return self._get_nested_value(data, mapping.get(field, usual))

        def first(entry: dict, *names: str):
            return next((entry[name] for name in names if entry.get(name) is not None), None)

        # The model server answers with `predictions`
        listed = named("top_k_field", "top_k_predictions") or self._get_nested_value(
            data, "predictions"
        )
        try:
            top = [
                ClassPrediction(class_name=name, probability=probability)
                for entry in (listed if isinstance(listed, list) else [])
                if isinstance(entry, dict)
                and (name := first(entry, "class_name", "label", "class"))
                and (probability := first(entry, "probability", "score", "confidence")) is not None
            ]
            top.sort(key=lambda entry: -entry.probability)
            winner = named("predicted_class_field", "predicted_class") or (
                top[0].class_name if top else None
            )
            confidence = named("confidence_field", "confidence")
            if confidence is None:
                confidence = next((it.probability for it in top if it.class_name == winner), None)
            if not winner or confidence is None:
                raise ModelAnswerError(
                    f"There is no label with a score in the answer of {model.name}"
                )
            return ClassificationResponse(
                predicted_class=winner,
                confidence=confidence,
                top_k_predictions=top,
                class_probabilities=self._get_nested_value(data, "class_probabilities") or {},
                processing_time_ms=elapsed_ms,
                model_id=model.id,
            )
        except ValidationError as error:
            logger.warning(f"Answer of {model.name}: {error}")
            raise ModelAnswerError(
                f"The answer of {model.name} has a label that is no text or a score that is not between 0 and 1"
            ) from None

    async def _sam3_text_prompt(
        self,
        image_bytes: bytes,
        image_filename: str,
        image_content_type: str,
        text_prompt: str,
        threshold: float,
        mask_threshold: float,
        simplify_tolerance: float,
        return_visualization: bool,
        authorization: str | None,
    ) -> InferenceResponse:
        """Call SAM3 text prompt endpoint.

        Parameters
        ----------
        image_bytes : bytes
            Image file bytes
        image_filename : str
            Original filename
        image_content_type : str
            MIME type
        text_prompt : str
            Text description
        threshold : float
            Detection threshold
        mask_threshold : float
            Mask threshold
        return_visualization : bool
            Return visualization
        authorization : str | None
            Authorization header of the user

        Returns
        -------
        InferenceResponse
            Normalized response
        """
        url = f"{self.sam3_url}/api/v1/sam3/inference/text"

        logger.info(
            f"Proxying text: image size={len(image_bytes)} bytes, filename={image_filename}"
        )

        files = {"image": (image_filename, image_bytes, image_content_type)}
        data = {
            "text_prompt": text_prompt,
            "threshold": str(threshold),
            "mask_threshold": str(mask_threshold),
            "simplify_tolerance": str(simplify_tolerance),
            "return_visualization": str(return_visualization).lower(),
        }

        logger.info(f"Proxying text prompt to SAM3: {url}")
        start_time = time.time()

        client = self._get_client()
        response = await client.post(
            url,
            files=files,
            data=data,
            headers={"Authorization": authorization} if authorization else None,
        )
        response.raise_for_status()

        elapsed_ms = (time.time() - start_time) * 1000
        logger.info(f"SAM3 text prompt completed in {elapsed_ms:.0f}ms")

        result = response.json()["data"]
        return self._normalize_sam3_response(result)

    async def _sam3_bbox_prompt(
        self,
        image_bytes: bytes,
        image_filename: str,
        image_content_type: str,
        bounding_boxes: list[list[float]],
        threshold: float,
        mask_threshold: float,
        simplify_tolerance: float,
        return_visualization: bool,
        authorization: str | None,
    ) -> InferenceResponse:
        """Call SAM3 bbox prompt endpoint.

        Parameters
        ----------
        image_bytes : bytes
            Image file bytes
        image_filename : str
            Original filename
        image_content_type : str
            MIME type
        bounding_boxes : list[list[float]]
            Bounding boxes
        threshold : float
            Detection threshold
        mask_threshold : float
            Mask threshold
        return_visualization : bool
            Return visualization
        authorization : str | None
            Authorization header of the user

        Returns
        -------
        InferenceResponse
            Normalized response
        """
        url = f"{self.sam3_url}/api/v1/sam3/inference/bbox"

        logger.info(
            f"Proxying bbox: image size={len(image_bytes)} bytes, filename={image_filename}"
        )

        files = {"image": (image_filename, image_bytes, image_content_type)}
        data = {
            "bounding_boxes": json.dumps(bounding_boxes),
            "threshold": str(threshold),
            "mask_threshold": str(mask_threshold),
            "simplify_tolerance": str(simplify_tolerance),
            "return_visualization": str(return_visualization).lower(),
        }

        logger.info(f"Proxying bbox prompt to SAM3: {url}")
        start_time = time.time()

        client = self._get_client()
        response = await client.post(
            url,
            files=files,
            data=data,
            headers={"Authorization": authorization} if authorization else None,
        )
        response.raise_for_status()

        elapsed_ms = (time.time() - start_time) * 1000
        logger.info(f"SAM3 bbox prompt completed in {elapsed_ms:.0f}ms")

        result = response.json()["data"]
        return self._normalize_sam3_response(result)

    async def _byom_inference(
        self,
        model: ModelBase,
        image_bytes: bytes,
        image_filename: str,
        image_content_type: str,
        mode: str,
        **params,
    ) -> InferenceResponse:
        """Call external BYOM model endpoint.

        Parameters
        ----------
        model : ModelBase
            BYOM model configuration
        image_bytes : bytes
            Image file bytes
        image_filename : str
            Original filename
        image_content_type : str
            MIME type
        mode : str
            Inference mode ('text', 'bbox', 'auto')
        **params
            Mode-specific parameters

        Returns
        -------
        InferenceResponse
            Normalized response
        """
        self._refuse_other_formats(model)
        image_bytes = await asyncio.to_thread(upright_for_a_model, image_bytes)

        # Get custom endpoint path from config, default to /inference
        inference_path = "/inference"
        response_mapping = None
        image_field_name = "image"
        send_mode_field = True
        if model.endpoint_config:
            inference_path = model.endpoint_config.get("inference_path", "/inference")
            response_mapping = model.endpoint_config.get("response_mapping")
            image_field_name = model.endpoint_config.get("image_field_name", "image")
            # Don't send 'mode' field if health_path is custom (external API)
            # or if explicitly configured
            if model.endpoint_config.get("health_path", "/health") != "/health":
                send_mode_field = False
            if model.endpoint_config.get("api_format") == "sam3":
                # Each kind of prompt has an address of its own there
                inference_path, send_mode_field = f"/inference/{mode}", False

        url = f"{model.endpoint_url.rstrip('/')}{inference_path}"

        logger.info(
            f"Proxying BYOM: image size={len(image_bytes)} bytes, filename={image_filename}"
        )

        headers = {}
        if model.auth_token:
            headers["Authorization"] = f"Bearer {model.auth_token}"

        files = {image_field_name: (image_filename, image_bytes, image_content_type)}
        data = {}
        if send_mode_field:
            data["mode"] = mode

        # Add mode-specific params
        for key, value in params.items():
            if value is not None:
                if isinstance(value, (list, dict)):
                    data[key] = json.dumps(value)
                elif isinstance(value, bool):
                    data[key] = str(value).lower()
                else:
                    data[key] = str(value)

        logger.info(f"Proxying {mode} inference to BYOM: {url}")
        start_time = time.time()

        client = self._get_client()
        response = await client.post(url, files=files, data=data, headers=headers)
        response.raise_for_status()

        elapsed_ms = (time.time() - start_time) * 1000
        logger.info(f"BYOM {mode} inference completed in {elapsed_ms:.0f}ms")

        return self._normalize_byom_response(self._answer_of(model, response), response_mapping)

    def _normalize_sam3_response(self, data: dict) -> InferenceResponse:
        """Normalize SAM3 response to standard format.

        Parameters
        ----------
        data : dict
            Raw SAM3 API response data

        Returns
        -------
        InferenceResponse
            Standardized response
        """
        return InferenceResponse(
            num_objects=data["num_objects"],
            boxes=data["boxes"],
            scores=data["scores"],
            masks=[MaskPolygon(polygons=m["polygons"], area=m["area"]) for m in data["masks"]],
            labels=None,  # SAM3 doesn't return class labels
            processing_time_ms=data["processing_time_ms"],
            visualization_base64=data.get("visualization_base64"),
        )

    def _get_nested_value(self, data: dict, path: str):
        """Get value from nested dict using dot-notation path.

        Parameters
        ----------
        data : dict
            Data dictionary
        path : str
            Dot-separated path (e.g., 'predictions.boxes')

        Returns
        -------
        Any
            Value at path or None if not found
        """
        parts = path.split(".")
        current = data
        for part in parts:
            if isinstance(current, dict) and part in current:
                current = current[part]
            else:
                return None
        return current

    def _normalize_byom_response(
        self, data: dict | list, response_mapping: dict | None = None
    ) -> InferenceResponse:
        """Normalize BYOM response to standard format.

        Parameters
        ----------
        data : dict | list
            Raw BYOM API response data (dict for flat_arrays, list or dict for object_list)
        response_mapping : dict | None
            Custom field mapping configuration

        Returns
        -------
        InferenceResponse
            Standardized response
        """
        mapping = response_mapping or {}
        response_format = mapping.get("response_format", "flat_arrays")

        # Dispatch to object-list handler if configured
        if response_format == "object_list":
            return self._normalize_byom_object_list_response(data, mapping)

        # --- flat_arrays format (default) ---
        if not isinstance(data, dict):
            data = {}

        boxes_field = mapping.get("boxes_field", "boxes")
        scores_field = mapping.get("scores_field", "scores")
        masks_field = mapping.get("masks_field", "masks")
        labels_field = mapping.get("labels_field", "labels")
        num_objects_field = mapping.get("num_objects_field")

        # Extract values using field mapping (supports dot notation)
        boxes = self._get_nested_value(data, boxes_field) or []
        scores = self._get_nested_value(data, scores_field) or []
        raw_masks = self._get_nested_value(data, masks_field) if masks_field else None
        labels = self._get_nested_value(data, labels_field) if labels_field else None
        num_objects = (
            self._get_nested_value(data, num_objects_field) if num_objects_field else len(boxes)
        )

        # Process masks
        masks = []
        if raw_masks:
            for m in raw_masks:
                if isinstance(m, dict):
                    masks.append(MaskPolygon(polygons=m.get("polygons", []), area=m.get("area", 0)))
                else:
                    # Handle bare polygon arrays
                    masks.append(MaskPolygon(polygons=[m], area=0))

        return InferenceResponse(
            num_objects=num_objects,
            boxes=boxes,
            scores=scores,
            masks=masks,
            labels=labels,
            processing_time_ms=data.get("processing_time_ms", 0),
            visualization_base64=data.get("visualization_base64"),
        )

    def _normalize_byom_object_list_response(
        self, data: dict | list, mapping: dict
    ) -> InferenceResponse:
        """Normalize object-list format BYOM response.

        Handles APIs that return an array of detection objects like:
        ``[{bbox: {xmin, ymin, xmax, ymax}, score: 0.9, class_id: 0}, ...]``

        Parameters
        ----------
        data : dict | list
            Raw response (list at root, or dict with items nested at items_field)
        mapping : dict
            Response mapping configuration

        Returns
        -------
        InferenceResponse
            Standardized response
        """
        items_field = mapping.get("items_field", "")
        item_bbox_field = mapping.get("item_bbox_field", "bbox")
        item_bbox_format = mapping.get("item_bbox_format", "array")
        item_score_field = mapping.get("item_score_field", "score")
        item_label_field = mapping.get("item_label_field")
        item_class_id_field = mapping.get("item_class_id_field")
        class_id_map = mapping.get("class_id_map") or {}

        # Get the items array
        if items_field and isinstance(data, dict):
            items = self._get_nested_value(data, items_field) or []
        elif isinstance(data, list):
            items = data
        elif isinstance(data, dict) and not items_field:
            # Empty items_field but data is a dict — try common wrapper keys
            items = data.get("detections") or data.get("results") or data.get("predictions") or []
        else:
            items = []

        boxes = []
        scores = []
        labels = []

        for item in items:
            if not isinstance(item, dict):
                continue

            # Extract bbox
            raw_bbox = item.get(item_bbox_field)
            if raw_bbox is None:
                continue

            if item_bbox_format == "xyxy" and isinstance(raw_bbox, dict):
                # {xmin, ymin, xmax, ymax} dict → [x1, y1, x2, y2]
                box = [
                    raw_bbox.get("xmin", 0),
                    raw_bbox.get("ymin", 0),
                    raw_bbox.get("xmax", 0),
                    raw_bbox.get("ymax", 0),
                ]
            elif isinstance(raw_bbox, (list, tuple)):
                box = list(raw_bbox)
            else:
                continue

            boxes.append(box)

            # Extract score
            score = item.get(item_score_field, 0.0)
            scores.append(float(score))

            # Resolve label
            label = None
            if item_label_field:
                label = item.get(item_label_field)
            if label is None and item_class_id_field and class_id_map:
                class_id = item.get(item_class_id_field)
                if class_id is not None:
                    label = class_id_map.get(str(class_id))
            labels.append(label or "object")

        processing_time = 0.0
        if isinstance(data, dict):
            processing_time = data.get("processing_time_ms", 0.0)

        return InferenceResponse(
            num_objects=len(boxes),
            boxes=boxes,
            scores=scores,
            masks=[],
            labels=labels,
            processing_time_ms=processing_time,
            visualization_base64=None,
        )
