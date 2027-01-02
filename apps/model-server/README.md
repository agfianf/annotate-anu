# Model Server

Serves local Ultralytics/YOLO `.pt` weights over the BYOM contract the app already speaks.

## Why this exists

The app cannot load a `.pt` directly. The browser cannot run PyTorch, and `api-core` is a
pure HTTP proxy: it forwards a multipart image to a registered `endpoint_url` and normalizes
the JSON that comes back. Running Ultralytics needs a Python process with torch, so a server
is required. This is that server, kept generic so any `.pt` works.

## Run

```bash
docker compose -f docker/docker-compose.yml up -d model-server
```

Drop `.pt` files into `apps/model-server/models/`, or upload them from
Model Configuration in the app.

A `.pt` file is a pickle, which can run code when it is opened. The server therefore opens files with `ULTRALYTICS_SAFE_LOAD` on: only Ultralytics' and PyTorch's own model classes are accepted, and a model with custom classes is refused. Set `ULTRALYTICS_SAFE_LOAD=0` only for such a model that you trust. This is a second line of defence, not a reason to publish the port or to accept files from strangers.

It uses the host GPU through the NVIDIA container runtime. The image is `python:3.12-slim`;
no CUDA toolkit is installed because torch's cu128 wheels carry their own runtime and the
runtime injects the host driver.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Server health |
| GET | `/models` | List `.pt` files |
| POST | `/models/upload` | Upload a `.pt` (field `file`) |
| DELETE | `/models/{name}` | Remove a `.pt` |
| GET | `/models/{name}/health` | Per-model health (BYOM health check) |
| GET | `/models/{name}/info` | What the model is: kind, labels, hash of the weights |
| POST | `/models/{name}/predict` | 1 to 8 pictures, for every kind of model |
| POST | `/models/{name}/inference` | Detection/segmentation, for models registered before the standard |
| POST | `/models/{name}/classify` | Classification, for models registered before the standard |

## Registering by hand

The panel in Model Configuration does this for you. To do it manually:

- Endpoint URL: `http://localhost:8002/models/<name>`
- `endpoint_config`: `{"api_format": "standard"}`

`/info` and `/predict` follow the standard for registered models, which `docs/development/byom-integration.md` describes. Pictures of several sizes in one request are run apart, because Ultralytics pads a mixed batch in another way than a single picture.

`/inference` accepts multipart `image` plus form fields `mode`, `threshold`,
`class_filter` (JSON array or comma list) and `return_visualization`, and returns:

```json
{
  "num_objects": 2,
  "boxes": [[x1, y1, x2, y2]],
  "scores": [0.94],
  "masks": [{"polygons": [[x, y, ...]], "area": 1234.5}],
  "labels": ["person"],
  "processing_time_ms": 18.4,
  "visualization_base64": null
}
```

Segmentation weights (`-seg.pt`) populate `masks`; detection weights leave it empty.
