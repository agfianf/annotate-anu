"""Questions to vision LLMs that speak the OpenAI chat completions format: hosted ones, and servers such as vLLM and Ollama.

They answer in prose unless told otherwise, each has its own way to say where something is, and all of them sometimes answer nonsense. Here an answer becomes boxes in pixels or a list of tags, or an error in words the user can act on.
"""

import asyncio
import base64
import json
import math
import re
import time
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from io import BytesIO

import httpx
from PIL import Image

from app.helpers.images import upright
from app.helpers.logger import logger
from app.schemas.inference.response import InferenceResponse, QueryResponse
from app.schemas.models.base import ModelBase
from app.schemas.models.payload import CoordinateFormat, EndpointConfig

#: Seconds for a whole answer, waiting for a rate limit included. The web app gives up after 120 and would not get to read the reason.
TIMEOUT = 110.0
#: A provider that asks for a longer pause is not asked again
LONGEST_WAIT = 20.0
RETRIES = 2
#: Providers shrink larger images before the model sees them, and pixel positions then refer to an image nobody else has. Claude's limit of 1568 patches of 28 x 28 pixels is the lowest known, with some room for partly filled patches.
MOST_PIXELS_FOR_PIXEL_POSITIONS = 1_150_000

EVERYTHING = "Which objects, features and characteristics are visible in this image?"


class VisionLlmError(Exception):
    """No usable answer came. The message is for the user, and does not say where the model runs."""

    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.status_code = status_code


@dataclass(frozen=True)
class Convention:
    """How a family of models was trained to give a box."""

    key: str
    corners: str
    unit: str
    #: What the far edge of the image is called, or None for its size in pixels
    scale: float | None
    is_y_first: bool = False


CONVENTIONS: dict[CoordinateFormat, Convention] = {
    "xyxy_1000": Convention("bbox_2d", "[x1, y1, x2, y2]", "normalized to 0-1000", 1000),
    "yxyx_1000": Convention(
        "box_2d", "[ymin, xmin, ymax, xmax]", "normalized to 0-1000", 1000, is_y_first=True
    ),
    "xyxy_1": Convention("bbox", "[x1, y1, x2, y2]", "as decimals normalized to 0-1", 1),
    "xyxy_pixels": Convention("bbox_2d", "[x1, y1, x2, y2]", "in pixel coordinates", None),
}
#: Models fall back to the name they know, whatever they are asked for
BOX_KEYS = ("bbox_2d", "box_2d", "bbox", "box")


@dataclass(frozen=True)
class Picture:
    """An image as it is sent, and the size it is shown in."""

    data_url: str
    width: int
    height: int
    sent_width: int
    sent_height: int


def speaks_chat(model: ModelBase) -> bool:
    """Whether the model is a vision LLM behind the chat completions format."""
    return (model.endpoint_config or {}).get("api_format") == "openai_chat"


class VisionLlmService:
    """Ask a registered vision LLM about an image."""

    def __init__(self, get_client: Callable[[], httpx.AsyncClient]):
        self._get_client = get_client

    async def find(self, model: ModelBase, image_bytes: bytes, objects: str) -> InferenceResponse:
        """Boxes around the objects that are described in words, in pixels of the upright image."""
        started = time.monotonic()
        config = EndpointConfig(**model.endpoint_config)
        convention = CONVENTIONS[config.coordinate_format]
        picture = await asyncio.to_thread(
            prepare,
            image_bytes,
            config.max_image_side,
            None if convention.scale else MOST_PIXELS_FOR_PIXEL_POSITIONS,
        )
        size = (
            ""
            if convention.scale
            else f" The image is {picture.sent_width} pixels wide and {picture.sent_height} pixels high."
        )
        prompt = (
            f"Find these objects in the image: {objects.strip()}\n\n"
            "Return one entry for each object you can see, with a tight box around all of its visible parts. "
            "Do not guess: return an empty list if there are none. "
            f"Give each box as {convention.corners} {convention.unit}, measured from the top left corner.{size}\n\n"
            f'Answer only with JSON of this form: {{"objects": [{{"label": "name of the object", "{convention.key}": {convention.corners}}}]}}'
        )
        entry = {
            "label": {"type": "string"},
            convention.key: {"type": "array", "items": {"type": "number"}},
        }
        answer = await self._ask(model, config, picture, prompt, "objects", _object(entry))
        entries = read_list(answer, "objects", dict)
        if entries is None:
            raise unreadable(model, answer)
        boxes, labels = read_boxes(model, entries, convention, picture)
        return InferenceResponse(
            num_objects=len(boxes),
            boxes=boxes,
            scores=[1.0] * len(boxes),  # They do not know how sure they are
            masks=[],
            labels=[label or objects.strip() for label in labels],
            processing_time_ms=(time.monotonic() - started) * 1000,
        )

    async def query(self, model: ModelBase, image_bytes: bytes, question: str) -> QueryResponse:
        """Short answers to a question about the image; without one, what can be seen in it."""
        started = time.monotonic()
        config = EndpointConfig(**model.endpoint_config)
        picture = await asyncio.to_thread(prepare, image_bytes, config.max_image_side)
        prompt = (
            f"{question.strip() or EVERYTHING}\n\n"
            "Answer with short tags of one to three words, each of which makes sense without the question. "
            "Go only by what you can see in the image. Return an empty list if nothing fits.\n\n"
            'Answer only with JSON of this form: {"tags": ["...", "..."]}'
        )
        answer = await self._ask(model, config, picture, prompt, "tags", {"type": "string"})
        tags = read_list(answer, "tags", str)
        if tags is None:
            raise unreadable(model, answer)
        return QueryResponse(
            answers=[tag.strip() for tag in tags if tag.strip()],
            processing_time_ms=(time.monotonic() - started) * 1000,
            model_id=model.id,
        )

    async def _ask(
        self,
        model: ModelBase,
        config: EndpointConfig,
        picture: Picture,
        prompt: str,
        name: str,
        items: dict,
    ) -> str:
        """The text of the answer, which should be a JSON object with a list called `name`."""
        # No temperature and no limit on tokens: newer models refuse the first and disagree on the name of the second
        body = {
            "model": config.model_name,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": picture.data_url}},
                        {"type": "text", "text": prompt},
                    ],
                }
            ],
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": name,
                    "strict": True,
                    "schema": _object({name: {"type": "array", "items": items}}),
                },
            },
        }
        url = f"{model.endpoint_url.rstrip('/')}{config.inference_path}"
        headers = {"Authorization": f"Bearer {model.auth_token}"} if model.auth_token else {}
        async with time_limit(model):
            response = await post_patiently(self._get_client(), url, body, headers)
            if response.status_code in (400, 422):
                # Not every server can hold a model to a schema, and the prompt asks for the same
                del body["response_format"]
                response = await post_patiently(self._get_client(), url, body, headers)
        if not response.is_success:
            raise refusal(model, config, response)
        return _read_answer(model, response)


@asynccontextmanager
async def time_limit(model: ModelBase) -> AsyncIterator[None]:
    """End a question that takes longer than the web app waits for the answer."""
    try:
        async with asyncio.timeout(TIMEOUT):
            yield
    except httpx.ConnectTimeout:
        raise  # Not slow but absent, like any other server that cannot be reached
    except (TimeoutError, httpx.TimeoutException) as error:
        raise VisionLlmError(
            f"Model {model.name} took too long to answer. Try again, or use a smaller or faster model.",
            504,
        ) from error


async def post_patiently(
    client: httpx.AsyncClient, url: str, body: dict, headers: dict[str, str]
) -> httpx.Response:
    """Send a request, again after a pause when the provider asks for one that is short enough."""
    for attempt in range(RETRIES + 1):
        response = _with_its_error(await client.post(url, json=body, headers=headers))
        pause = _requested_pause(response) or 2.0 ** (attempt + 1)
        is_temporary = response.status_code in (402, 429, 503) and not _is_out_of_quota(response)
        if not is_temporary or pause > LONGEST_WAIT or attempt == RETRIES:
            break
        await asyncio.sleep(pause)
    return response


def prepare(image_bytes: bytes, longest_side: int, most_pixels: int | None = None) -> Picture:
    """The image as people see it, small enough for the model, as a JPEG every provider takes."""
    try:
        with Image.open(BytesIO(image_bytes)) as opened:
            image = upright(opened)
            width, height = image.size
            scale = min(1.0, longest_side / max(width, height))
            if most_pixels:
                scale = min(scale, math.sqrt(most_pixels / (width * height)))
            image = image.convert("RGBA" if image.has_transparency_data else "RGB")
            if scale < 1:
                # Rounded down, so that both limits hold
                image = image.resize((max(1, int(width * scale)), max(1, int(height * scale))))
            if image.mode == "RGBA":
                image = Image.alpha_composite(Image.new("RGBA", image.size, "white"), image)
            out = BytesIO()
            image.convert("RGB").save(out, "JPEG", quality=90)
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as error:
        raise VisionLlmError("The image could not be read", 400) from error
    data_url = f"data:image/jpeg;base64,{base64.b64encode(out.getvalue()).decode()}"
    return Picture(data_url, width, height, *image.size)


def read_list(answer: str, name: str, kind: type) -> list | None:
    """The list in an answer, alone or as `name` in an object; None when there is none.

    Models without a schema put it in a code block, behind their thoughts or after a friendly sentence. An empty list under another name says that there is nothing only when the answer holds nothing else: it can also belong to a single object, or to an answer that was cut off.
    """
    text = answer.rsplit("</think>", 1)[-1]
    decoder = json.JSONDecoder()
    is_empty, holds_more, read_until = False, False, 0
    for bracket in re.finditer(r"[\[{]", text):
        try:
            value, end = decoder.raw_decode(text, bracket.start())
        except (ValueError, RecursionError):
            holds_more = True
            continue
        is_object = isinstance(value, dict)
        found = value.get(name) if is_object else value
        if isinstance(found, list) and all(isinstance(entry, kind) for entry in found):
            if found or is_object:
                return found
        if bracket.start() < read_until:
            continue  # Part of what was looked at as a whole
        read_until = end
        while isinstance(value, dict) and len(value) == 1:
            value = next(iter(value.values()))
        if value == []:
            is_empty = True
        else:
            holds_more = True
    return [] if is_empty and not holds_more else None


def read_boxes(
    model: ModelBase, entries: list[dict], convention: Convention, picture: Picture
) -> tuple[list[list[float]], list[str]]:
    """Boxes as [x1, y1, x2, y2] in pixels of the upright image, with the label of each."""
    read = [
        (corners, entry.get("label"))
        for entry in entries
        if (corners := _corners(next((entry[key] for key in BOX_KEYS if key in entry), None)))
    ]
    if entries and not read:
        raise unreadable(model, entries)

    x_scale = convention.scale or picture.sent_width
    y_scale = convention.scale or picture.sent_height
    boxes, labels = [], []
    for corners, label in read:
        x1, y1, x2, y2 = (corners[i] for i in ((1, 0, 3, 2) if convention.is_y_first else range(4)))
        shares = (x1 / x_scale, y1 / y_scale, x2 / x_scale, y2 / y_scale)
        # A little over the edge is a slip of the model; far over it, or everything in one corner, is another way of counting
        is_far_outside = min(shares) < -0.1 or max(shares) > 1.1
        is_in_shares = convention.scale != 1 and 0 < max(corners) <= 1
        if is_far_outside or is_in_shares:
            logger.warning(f"Model {model.name} gave {corners} for {convention.unit}")
            raise VisionLlmError(
                f"Model {model.name} gave positions that do not fit its setting for box coordinates. An admin has to correct the setting"
            )
        left, right = sorted(min(max(share, 0.0), 1.0) * picture.width for share in shares[::2])
        top, bottom = sorted(min(max(share, 0.0), 1.0) * picture.height for share in shares[1::2])
        if right > left and bottom > top:
            boxes.append([round(value, 2) for value in (left, top, right, bottom)])
            labels.append(label.strip() if isinstance(label, str) else "")
    return boxes, labels


def _corners(value: object) -> list[float] | None:
    if not isinstance(value, list) or len(value) != 4:
        return None
    try:
        corners = [float(number) for number in value]
    except (TypeError, ValueError, OverflowError):
        return None
    return corners if all(math.isfinite(number) for number in corners) else None


def _object(properties: dict) -> dict:
    """A JSON schema as the strict mode of OpenAI and Claude wants it."""
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


def _read_answer(model: ModelBase, response: httpx.Response) -> str:
    try:
        choice = response.json()["choices"][0]
        message, end = choice["message"], choice.get("finish_reason")
        content, refusal = message.get("content"), message.get("refusal")
    except (ValueError, LookupError, TypeError, AttributeError) as error:
        logger.error(f"Model {model.name} did not answer as a chat: {response.text[:300]!r}")
        raise VisionLlmError(
            f"Model {model.name} does not answer in the chat completions format. An admin has to check its address"
        ) from error
    if refusal or end == "content_filter":
        raise VisionLlmError(f"Model {model.name} declined to answer about this image")
    if end == "length":
        raise VisionLlmError(
            f"The answer of model {model.name} was cut off because it got too long. Ask for fewer things at once"
        )
    if isinstance(content, list):
        content = "".join(str(part.get("text", "")) for part in content if isinstance(part, dict))
    if not isinstance(content, str) or not content.strip():
        raise VisionLlmError(f"Model {model.name} gave an empty answer. Try again")
    return content


def unreadable(model: ModelBase, answer: object) -> VisionLlmError:
    logger.error(f"Unreadable answer of model {model.name}: {str(answer)[:300]!r}")
    return VisionLlmError(
        f"Model {model.name} gave an answer that could not be read. Try again or ask in other words"
    )


def _error_of(response: httpx.Response) -> dict:
    """What the provider says went wrong. Gemini wraps it in a list, and some servers leave the wrapper out."""
    try:
        body = response.json()
    except ValueError:
        return {}
    if isinstance(body, list) and body:
        body = body[0]
    error = body.get("error", body) if isinstance(body, dict) else {}
    return error if isinstance(error, dict) else {"message": error}


def _with_its_error(response: httpx.Response) -> httpx.Response:
    """The response with the status it should have had: OpenRouter answers 200 when a model fails after it began, and says so in the body or in the choice."""
    if not response.is_success:
        return response
    try:
        body = response.json()
    except ValueError:
        return response
    if not isinstance(body, dict):
        return response
    choices = body.get("choices")
    choice = choices[0] if isinstance(choices, list) and choices else None
    error = body.get("error") or (choice.get("error") if isinstance(choice, dict) else None)
    if not error:
        return response
    code = error.get("code") if isinstance(error, dict) else None
    status = code if isinstance(code, int) and 400 <= code < 600 else 502
    pause = {name: response.headers[name] for name in ["retry-after"] if name in response.headers}
    return httpx.Response(status, headers=pause, json={"error": error})


def _details_of(response: httpx.Response) -> dict:
    """What OpenRouter adds to an error, such as which limit was reached."""
    details = _error_of(response).get("metadata")
    return details if isinstance(details, dict) else {}


def _is_out_of_quota(response: httpx.Response) -> bool:
    """Whether waiting does not help, because the account has no credit left or the key has reached its limit."""
    if response.status_code == 402:
        # With a pause, OpenRouter only holds back until the requests before this one are paid
        return "retry-after" not in response.headers
    if response.status_code == 403:
        return "limit_source" in _details_of(response)
    error = _error_of(response)
    return "insufficient_quota" in (error.get("code"), error.get("type"))


def _is_about_content(response: httpx.Response) -> bool:
    """Whether a filter in front of the model stopped the image or the question."""
    details = _details_of(response)
    return "reasons" in details or details.get("error_type") in (
        "content_policy_violation",
        "refusal",
    )


def _requested_pause(response: httpx.Response) -> float | None:
    value = response.headers.get("retry-after", "").strip()
    return float(value) if value.isdecimal() else None


def refusal(model: ModelBase, config: EndpointConfig, response: httpx.Response) -> VisionLlmError:
    """Why the provider did not answer, in our own words: theirs can hold part of the key."""
    status, name = response.status_code, f"Model {model.name}"
    logger.error(f"{name} answered with HTTP {status}")
    if status in (402, 403, 429) and _is_out_of_quota(response):
        return VisionLlmError(
            f"{name}: the account at the provider has no credit or quota left", 402
        )
    if status == 403 and _is_about_content(response):
        return VisionLlmError(f"{name} declined to answer about this image")
    if status in (401, 403):
        # Not passed on as 401, which would sign the user out
        return VisionLlmError(f"{name} refused its access token. An admin has to check it")
    if status == 404 and "image input" in str(_error_of(response).get("message")):
        return VisionLlmError(f"{name} cannot take images. An admin has to choose another model")
    if status == 404 and not config.model_name:
        return VisionLlmError(f"{name}: the address is wrong. An admin has to check it")
    if status == 404:
        return VisionLlmError(
            f'{name}: the provider does not know "{config.model_name}", or the address is wrong. An admin has to check both'
        )
    if status == 413:
        return VisionLlmError(f"{name} refused the image because it is too large")
    if status in (402, 429):
        pause = _requested_pause(response)
        again = f"in {pause:.0f} second{'' if pause == 1 else 's'}" if pause else "in a minute"
        return VisionLlmError(f"{name} takes no more requests for now. Try again {again}", 429)
    if status in (503, 529):
        return VisionLlmError(f"{name} is overloaded. Try again in a minute", 503)
    reason = _error_of(response).get("message") if status in (400, 422) else None
    if isinstance(reason, str) and not _holds_token(reason, model.auth_token):
        # Such as that the model takes no images, which nobody could guess from the number
        return VisionLlmError(f"{name} refused the request: {' '.join(reason.split())[:200]}")
    return VisionLlmError(f"{name} answered with HTTP {status}")


def _holds_token(text: str, token: str | None) -> bool:
    return bool(token) and (token[:8] in text or token[-4:] in text)
