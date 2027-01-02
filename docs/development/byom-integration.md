# BYOM Integration Guide

Bring Your Own Model (BYOM) registers external inference endpoints in API Core.
The web UI uses the registry and sends all prompts through the inference proxy.

## How BYOM Works

1. Register a model in API Core (`POST /api/v1/models`).
2. API Core stores capabilities and response mappings.
3. The UI lists models and routes prompts to `/api/v1/inference/*`.
4. API Core proxies the request to your endpoint and normalizes the response.

Hosted and self-hosted vision LLMs that speak the OpenAI chat completions format need no server of yours and no response mapping: see [Vision LLMs](#vision-llms). Neither does Moondream, which has an API of its own: see [Moondream](#moondream). The next section is about models with an endpoint of their own.

## Register One in the App

An admin opens Models and presses "Register model". There are five kinds:

| Kind | What the server has to follow |
| --- | --- |
| Image classifier, Detector, Instance segmentation | [The standard](#the-standard) below. The kind you choose has to be the one the model names at `/info`. |
| SAM3 | The routes of `apps/api-inference`: `/inference/text`, `/inference/bbox` and `/health` under its address, which for that service ends in `/api/v1/sam3`. Only for another SAM3 server: the app has one already. In the API this is `"api_format": "sam3"`. |
| Vision LLM | The OpenAI chat completions format, see [Vision LLMs](#vision-llms). |

Beside the form stand the requests that the app will send, as curl commands with the address you typed, and the answer it expects. Three things save work:

- **Paste a curl command** that works, and address and token are filled in from it. It is read in the browser and not sent anywhere.
- **Make it with AI** gives a prompt to copy. One form of it adds the endpoint to the code of your model. The other makes a small server in front of an API you already have, which translates between the two. A curl command that you pasted for that API goes into the prompt without its secrets, but read it before you pass it on.
- **Try it before you register it** sends one photo and shows what the model made of it, or says what is wrong with the answer.

Moondream, servers with other field names and models with made-up results are registered through the API only, as described below. Those that are registered already keep working.

To change a model, choose Edit in the menu of its row. Projects keep their settings for it. The stored token is never shown: leave the field empty to keep it, and enter it again when you change the address, because a token is only sent to the address it was given for. A model with settings of its own, such as mapped field names, keeps them unless you choose a kind for it. Of models that run on a YOLO file of the app, and of those with made-up results, only the name and the description can be changed.

## The Standard

The simplest way to add a model of your own is a server with two paths. Then an address, a token if it needs one and `"endpoint_config": {"api_format": "standard"}` are all it takes to register it: labels and abilities come from the model. The code of the contract is `apps/api-core/src/app/schemas/models/standard.py`, the examples in the app and its prompts are in `apps/web/src/components/models/contract.ts` and `prompts.ts`, and `apps/model-server` is an example that follows it.

`GET {address}/info` says what the model is. It is the health check too: answer 200 when this model can answer and 503 when it is not loaded.

```json
{
  "name": "traffic",
  "version": "7",
  "kind": "objects",
  "labels": ["car", "bus"],
  "max_batch": 8,
  "outlines": true,
  "threshold": 0.25,
  "weights_sha256": "9f2c...",
  "input": { "color": "rgb", "size": [640, 640], "resize": "letterbox" }
}
```

`name`, `kind` and `labels` are required. `kind` is `objects` for a model that finds things and `labels` for one that sorts whole pictures.

`POST {address}/predict` takes a multipart form with one or more files called `image`, and for `objects` an optional `threshold` from 0 to 1. The answer has one entry for each picture, in the same order:

```json
{
  "results": [
    { "objects": [{ "label": "car", "score": 0.93, "box": [120, 80, 410, 300], "polygon": [[120, 90], [400, 80], [410, 300]] }] },
    { "objects": [] },
    { "error": "not a picture" }
  ]
}
```

- `box` is `[x1, y1, x2, y2]` in pixels of the picture that was sent. `polygon` is one outline in the same pixels and may be left out.
- `label` is a name from `labels`, never a number.
- A model of the kind `labels` answers `{"scores": {"ripe": 0.91, "unripe": 0.09}}` instead: every label, each from 0 to 1, together 1.
- A picture that cannot be read gets an `error` in its place, with status 200. An error of the whole request has a real status and a sentence in `message`.
- The same picture has to get the same answer alone and among others.

Pictures arrive upright and in their original size. Everything a model was trained on is up to its server: the order of the colours, the size, the normalization and what is behind transparent parts. Open pictures the way the training code does. OpenCV gives blue, green, red, while Pillow gives red, green, blue, and a model that gets the wrong one still answers, only worse.

The app sends one picture at a time for now.

To see what a model says and answers before it is registered, an admin sends its address to `POST /api/v1/models/look`, and the same together with a picture to `POST /api/v1/models/try`.

The rest of this page is about servers that do not follow the standard. A small server that translates is often less work than a mapping, and the app has a prompt for it.

## Required Endpoint Behavior

Your endpoint must accept an image and return a JSON payload that includes:

- Boxes: `[[x1, y1, x2, y2], ...]`
- Scores: `[0.0 - 1.0]`
- Masks (optional): polygon or mask data
- Labels (optional): string or class IDs

If your response uses different field names, map them with `response_mapping`.

The endpoint receives the picture upright. Photos that phones store on their side are turned before they are sent, because positions must refer to the picture as a browser shows it.

## Register a Model

Only admins can add, change or delete registered models, because all projects share them and images are sent to their address. Everybody who is signed in can use and check them.

```bash
curl -X POST http://localhost:18711/api/v1/models \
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
curl -X POST http://localhost:18711/api/v1/models/<model_id>/health \
  -H "Authorization: Bearer <token>"
```

The UI also exposes health checks in the Model Configuration page.

## Inference Proxy

The UI never calls the endpoint of a registered model directly, and never gets its key. It calls:

- `POST /api/v1/inference/text`
- `POST /api/v1/inference/bbox`
- `POST /api/v1/inference/auto`
- `POST /api/v1/inference/classify`
- `POST /api/v1/inference/query` (vision LLMs and Moondream)
- `POST /api/v1/moondream/*` (Moondream only)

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

The key is stored in API Core. It is sent to the address it was entered for and is never part of an answer to the browser, which does not talk to the provider at all. With `API_CORE_DEBUG=true`, which the development compose file sets, API Core logs its SQL statements but not the values that go with them, so the key does not appear in the log.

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

## Moondream

Moondream is a small vision language model with an API of its own, in the cloud or on a server of yours. Such a model has these uses:

- **Tag images**: in Explore, with "Tag with AI", as with a vision LLM.
- **Moondream Detect, Segment and OCR**: tools of their own on the canvas, which appear when such a model is chosen. They draw boxes around the objects you describe, outline one object, and read text.

### Register one

An admin registers it through the API, for the cloud with a key from [console.moondream.ai](https://console.moondream.ai):

```bash
curl -X POST http://localhost:18711/api/v1/models \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <admin token>" \
  -d '{
    "name": "Moondream",
    "endpoint_url": "https://api.moondream.ai/v1",
    "auth_token": "<key>",
    "capabilities": {
      "supports_query": true,
      "supports_detect": true,
      "supports_segment": true,
      "supports_ocr": true,
      "supports_caption": true,
      "supports_point": true,
      "output_types": ["bbox", "polygon"]
    },
    "endpoint_config": {
      "inference_path": "/v1"
    }
  }'
```

- **How it is recognised**: by any of the six capabilities above that start with `supports_`, or by the word `moondream` in its address. A model with `api_format` `openai_chat` is always a vision LLM, so Moondream behind vLLM is one.
- **Capabilities**: each switches one use on. "Tag with AI" needs `supports_query`, and the tools on the canvas need `supports_detect`, `supports_segment` and `supports_ocr`. Captions and points can only be asked for through the API.
- **Address**: with or without `/v1` at the end. `inference_path` names the version, and is added unless the address ends with it already. An empty `inference_path` adds nothing.
- **Which Moondream**: `model_name` in `endpoint_config` is sent as `model` when it is set, such as `moondream3-preview`, and nothing is sent without one. It can be set through the API only. The cloud does not require one, although its API reference says so for some requests.

Models that were registered before API Core stored these capabilities have lost them and show no tools on the canvas. They can still tag if their address contains `moondream` or `supports_query` was kept; others are not recognised as Moondream any more. Send the `capabilities` above with `PATCH /api/v1/models/<model_id>`, or register the model again.

### What is sent

API Core prepares the image as it does [for vision LLMs](#what-is-sent): upright, as a JPEG, and with its longest side at most `max_image_side` pixels, 1536 unless set. It sends the key in the header `X-Moondream-Auth`, only to the address it was entered for. Neither the key nor a request to that address ever goes through the browser. What that section says about the log in debug mode, about your data leaving your servers and about who pays holds here, too.

### Endpoints

All of them take the form fields `model_id` and `image`. The address and the key come from the registry and cannot be given in a request.

| Endpoint | Other fields | `data` of the answer |
| --- | --- | --- |
| `POST /api/v1/moondream/detect` | `object_name` | `objects`: boxes with `x_min`, `y_min`, `x_max` and `y_max` |
| `POST /api/v1/moondream/segment` | `object_name` | `path`: an SVG path in shares of `bbox`, empty if nothing was found; `bbox`: a box, or null |
| `POST /api/v1/moondream/point` | `object_name` | `points`: centres with `x` and `y` |
| `POST /api/v1/moondream/query` | `question` | `answer`, word for word |
| `POST /api/v1/moondream/ocr` | `mode` (`all`, `reading` or `table`), or a `question` about the text instead | `answer`, word for word |
| `POST /api/v1/moondream/caption` | `length` (`short` or `long`) | `caption` |
| `POST /api/v1/moondream/test-connection` | no `image` either | `success`, `message` and `latency_ms` |

Boxes and points are in shares of the upright image, from 0 to 1. For tags, use `POST /api/v1/inference/query`, which returns a list of short `answers`.

Errors are told as [for vision LLMs](#when-something-goes-wrong), and a rate limit is waited for in the same way.

### Limits

- Moondream does not say how sure it is. Every result gets the score 1.0.
- The health check asks for the list of models at `/v1/models`, because Moondream Cloud has no address for its health. This is free and notices a wrong key, but not a missing one, since the cloud shows the list without a key, too. A server that has no such list is asked for `/health` instead. A `health_path` other than `/health` is asked in place of both. `POST /api/v1/moondream/test-connection` asks a real question, which the cloud may charge for.
- A model that was shown as not answering before API Core checked it this way keeps that status until its next health check.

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
