# BYOM Integration Guide

Bring Your Own Model (BYOM) registers external inference endpoints in API Core.
The web UI uses the registry and sends all prompts through the inference proxy.

## How BYOM Works

1. Register a model in API Core (`POST /api/v1/models`).
2. API Core stores capabilities and response mappings.
3. The UI lists models and routes prompts to `/api/v1/inference/*`.
4. API Core proxies the request to your endpoint and normalizes the response.

Hosted and self-hosted vision LLMs that speak the OpenAI chat completions format need no server of yours and no response mapping: see [Vision LLMs](#vision-llms). The next section is about models with an endpoint of their own.

## Required Endpoint Behavior

Your endpoint must accept an image and return a JSON payload that includes:

- Boxes: `[[x1, y1, x2, y2], ...]`
- Scores: `[0.0 - 1.0]`
- Masks (optional): polygon or mask data
- Labels (optional): string or class IDs

If your response uses different field names, map them with `response_mapping`.

The endpoint receives the image file as it was uploaded. Phones store many photos on their side with an EXIF note how to turn them; apply that note before running the model (`ImageOps.exif_transpose` in Pillow), because positions must refer to the picture as a browser shows it. SAM3 and model-server do this already.

## Register a Model

Only admins can add, change or delete registered models, because all projects share them and images are sent to their address. Everybody who is signed in can use and check them.

```bash
curl -X POST http://localhost:8001/api/v1/models \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <admin token>" \
  -d '{
    "name": "YOLOv8 Traffic",
    "endpoint_url": "https://example.com",
    "auth_token": "optional-token",
    "description": "Custom YOLOv8 model",
    "capabilities": {
      "supports_text_prompt": false,
      "supports_bbox_prompt": false,
      "supports_auto_detect": true,
      "supports_class_filter": true,
      "output_types": ["bbox"],
      "classes": ["car", "truck", "person"]
    },
    "endpoint_config": {
      "inference_path": "/predict",
      "response_mapping": {
        "boxes_field": "predictions.boxes",
        "scores_field": "predictions.confidence",
        "labels_field": "predictions.class_names"
      }
    }
  }'
```

The stored token belongs to the address it was entered for. When `PATCH /api/v1/models/<model_id>` changes `endpoint_url` without a new `auth_token`, the old token is removed and the answer's message says so. `inference_path` and `health_path` must start with `/`.

## Health Checks

```bash
curl -X POST http://localhost:8001/api/v1/models/<model_id>/health \
  -H "Authorization: Bearer <token>"
```

The UI also exposes health checks in the Model Configuration page.

## Inference Proxy

The UI never calls your endpoint directly. It calls:

- `POST /api/v1/inference/text`
- `POST /api/v1/inference/bbox`
- `POST /api/v1/inference/auto`
- `POST /api/v1/inference/query` (vision LLMs only)

Use the model ID from registration. The built-in SAM3 model uses `model_id = "sam3"`.

### Polygon Point Reduction

SAM3 and BYOM models support configurable polygon point reduction:
- **Purpose**: Reduce polygon complexity for better performance and easier editing.
- **Parameter**: `point_reduction` (float, 0.0-1.0) - percentage of points to retain.
- **Passthrough**: The setting is passed from the UI through the inference proxy to SAM3.

Example request with polygon simplification:
```json
{
  "model_id": "sam3",
  "image": "...",
  "point_reduction": 0.5,
  "simplify_polygons": true
}
```

## Vision LLMs

Any model that takes images and speaks the OpenAI chat completions format can be registered: hosted ones such as GPT, Gemini and Claude, and self-hosted ones such as Qwen3-VL behind vLLM or Ollama. Such a model has two uses:

- **Tag images**: in Explore, select images and choose "Tag with AI". The model answers your question, or lists what it sees, and you choose which answers become tags. Nothing is saved before that.
- **Find objects by name**: on the canvas, choose the model and describe the objects under "Text Prompt". It draws bounding boxes, on one image or on all of them.

### Register one

An admin opens Models, presses "Register model", chooses "Vision LLM" and fills in the address, the name of the model, how it gives positions, and the API key. The same through the API:

```bash
curl -X POST http://localhost:18711/api/v1/models \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <admin token>" \
  -d '{
    "name": "Qwen3-VL",
    "endpoint_url": "http://<host>:8000/v1",
    "auth_token": "optional-key",
    "endpoint_config": {
      "api_format": "openai_chat",
      "model_name": "Qwen/Qwen3-VL-8B-Instruct",
      "coordinate_format": "xyxy_1000"
    }
  }'
```

| Field of `endpoint_config` | Meaning | Default |
| --- | --- | --- |
| `api_format` | `openai_chat` makes it a vision LLM. | `multipart`, for all other models |
| `model_name` | The name the provider knows the model by. Required. | |
| `coordinate_format` | How the model gives boxes, see below. | `xyxy_1000` |
| `max_image_side` | Larger images are made smaller until their longest side has this many pixels, from 256 to 8192. More pixels show small objects better, but take longer and cost more. | `1536` |
| `inference_path` | Added to the address for each question. | `/chat/completions` |
| `health_path` | Added to the address for the health check, which expects HTTP 200. | `/models`, asked as `/key` at OpenRouter |

Without `capabilities`, both uses are switched on (`supports_text_prompt` and `supports_query`).

### Addresses

`endpoint_url` is the base URL of the OpenAI format, without `/chat/completions`:

| Provider | Address |
| --- | --- |
| OpenAI | `https://api.openai.com/v1` |
| Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` |
| Claude | `https://api.anthropic.com/v1` |
| OpenRouter | `https://openrouter.ai/api/v1` |
| vLLM | `http://<host>:8000/v1` |
| Ollama | `http://<host>:11434/v1` |

API Core dials the address, so it has to be reachable from the `api-core` container. There, `localhost` is the container itself: use the address of the machine, or the service name when the model runs on the same compose network.

Anthropic describes its OpenAI-compatible layer as meant mainly for testing and comparing models. If a provider has no `/models` route, or it does not accept the key as a bearer token, the health check says that the model does not answer although questions work; point `health_path` to a route that does.

### OpenRouter

One key gives access to the models of many providers. `model_name` is the name OpenRouter uses, with the maker in front, such as `google/gemini-4-carbon`. Not all of its models take images: https://openrouter.ai/models can be filtered by input. The coordinate format is that of the model behind the name.

- OpenRouter lists its models without looking at the key, so the health check asks `/key` in place of `/models` there and a wrong key shows at once. It does not tell whether the account has credit, or whether the model exists.
- When a model fails after it began, OpenRouter answers 200 and puts the error in the body. API Core reads it there and treats it like any other failure.
- Images go to OpenRouter and from there to a provider it chooses. Which ones it may use is set in the account at OpenRouter.

### Coordinate formats

Each family of models was trained to give positions in its own way, and mostly keeps to it whatever the prompt asks for. With the wrong setting, boxes end up in the wrong place. The form fills in the format when it knows the family from the model name.

| `coordinate_format` | A box is | Models |
| --- | --- | --- |
| `xyxy_1000` | `[x1, y1, x2, y2]`, from 0 to 1000 | Qwen3-VL, GPT |
| `yxyx_1000` | `[ymin, xmin, ymax, xmax]`, from 0 to 1000 | Gemini |
| `xyxy_1` | `[x1, y1, x2, y2]`, from 0 to 1 | Models whose documentation says so |
| `xyxy_pixels` | `[x1, y1, x2, y2]`, in pixels of the image as it was sent | Claude, Qwen2.5-VL |

Try a new model on one image with an object away from the diagonal: mixed up x and y are easy to miss on an object in the middle or in a corner of a square image. Positions that cannot be right, such as pixels where 0 to 1000 is set, are refused with a message instead of drawn. Not every wrong setting can be noticed that way.

With `xyxy_pixels`, images are also kept under 1.15 million pixels, because providers shrink larger ones without saying so and the positions would then refer to an image of another size.

A setting is changed with `PATCH /api/v1/models/<model_id>`. It replaces `endpoint_config` as a whole, so send all of its fields: one that is left out goes back to its default. The key stays as it is.

### What is sent

API Core turns the image upright, puts white behind transparent parts, makes it smaller if needed, and sends it as a JPEG inside the request. "Tag with AI" sends the preview of the image, which is smaller than the original. Everything selected goes to the provider, so check that your data may leave your servers before using a hosted model. Everybody who is signed in can use a registered model, and the account behind the key pays for it.

It asks for an answer that follows a JSON schema (`response_format`), and asks again without one when the server refuses that. An answer in a code block, after the thoughts of the model or between friendly sentences is read, too.

The key is stored in API Core. It is sent to the address it was entered for and is never part of an answer to the browser, which does not talk to the provider at all. With `API_CORE_DEBUG=true`, which the development compose file sets, API Core logs its SQL statements with their values, so the key of a model shows up in the log when it is registered. Keep that log private, or register real keys on a server without debug mode.

### Endpoints

```bash
curl -X POST http://localhost:18711/api/v1/inference/text \
  -H "Authorization: Bearer <token>" \
  -F "model_id=<model_id>" \
  -F "text_prompt=forklift, pallet" \
  -F "image=@warehouse.jpg"

curl -X POST http://localhost:18711/api/v1/inference/query \
  -H "Authorization: Bearer <token>" \
  -F "model_id=<model_id>" \
  -F "question=Which vehicles are in this image?" \
  -F "image=@warehouse.jpg"
```

The first returns the same `InferenceResponse` as every other model, with boxes in pixels of the upright original. The second returns `answers`, a list of short texts; without a `question`, the model lists what it sees.

### When something goes wrong

| What happens | What the user is told |
| --- | --- |
| Rate limit (429) or overload (503) | API Core asks up to two more times, after the pause that `Retry-After` names or a few seconds without one. It does not wait for a pause of more than 20 seconds. Then it answers 429 or 503 and says when to try again. On a rate limit, "Tag with AI" stops and shows the tags found so far, and "Apply to All" on the canvas stops and lists the images that were not asked. |
| No credit or quota left | Said at once, without asking again (402). Runs over many images stop as they do on a rate limit. |
| No answer within 110 seconds, waiting included | The model took too long (504). |
| Key refused, unknown model name, wrong address | What an admin has to check (502). |
| The answer is not JSON, is empty, is cut off, or the model declines | Said in words (502). The start of an answer that could not be read is in the log of API Core. |

### Limits

- Boxes only: no masks or polygons, no box prompts, no Auto-Detect, no classification.
- These models do not say how sure they are. Every box gets the score 1.0, which the canvas shows as 100 %, and thresholds have no effect. Review the boxes.
- How exact the boxes are depends on the model. For outlines, use SAM3.

## Response Mapping

`response_mapping` supports JSON paths for nested responses. Example:

```json
{
  "boxes_field": "results.boxes",
  "scores_field": "results.scores",
  "masks_field": "results.masks",
  "labels_field": "results.labels",
  "num_objects_field": "results.count"
}
```

If `num_objects_field` is omitted, the proxy derives it from the box list.
