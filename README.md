<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.png">
    <img src="assets/logo.png" alt="AnnotateANU Logo" width="200"/>
  </picture>

  # AnnotateANU

  Self-hosted image annotation with SAM3-assisted segmentation and BYOM inference.

  AnnotateANU pairs a React/Konva canvas with a FastAPI core for projects, tasks, and exports.
  The supported setup is the Docker dev stack (web + API Core + SAM3 + worker + Postgres + Redis).

  [![Version](https://img.shields.io/github/package-json/v/agfianf/annotate-anu?filename=apps%2Fweb%2Fpackage.json&label=Version&color=2563eb)](CHANGELOG.md)
  [![Open Source](https://img.shields.io/badge/Open%20Source-100%25-brightgreen)](https://github.com/agfianf/annotate-anu.git)
  [![Privacy](https://img.shields.io/badge/Privacy-Self%20Hosted-blue)](https://github.com/agfianf/annotate-anu.git)
  [![Powered by SAM3](https://img.shields.io/badge/Powered%20by-Meta%20SAM3-0467DF)](https://huggingface.co/facebook/sam3)

  [Get Started](#quick-start) · [Docs](docs/README.md) · [Changelog](CHANGELOG.md) · [API Docs](#api-docs) · [Report Bug](https://github.com/agfianf/annotate-anu/issues)
</div>

---

## Overview

AnnotateANU is a full-stack image annotation platform for computer vision datasets.
It includes a SAM3 inference service, a core API for workflow and data management,
and a React/Konva UI for annotation, exploration, and exports.

## Features

- Annotation canvas with rectangle, polygon, and point tools, selection, vertex editing, zoom/pan, undo/redo, and shortcuts.
- SAM3 text and bbox prompts with single, auto-apply, and batch modes plus auto-detect helpers.
- Projects, tasks, and jobs with assignment, status tracking, approvals, and train/val/test splits.
- File share browser with uploads, shared image registry, project image pools, and tag/category metadata.
- Explore view with a virtualized gallery, filters, bulk tagging, and analytics panels.
- **Analytics panels**: Dataset statistics, annotation analysis, spatial heatmaps, and image quality metrics with multi-select filtering.
- **Image quality metrics**: Background processing for sharpness, brightness, contrast, uniqueness with real-time progress tracking.
- Exports: server-side datasets (COCO JSON, manifest CSV, image folders) plus local COCO/YOLO export from the annotation app.
- BYOM registry with inference proxy, plus admin user management and role-based auth.

## Demo

### Hero GIFs (Top Priority)

| Demo | GIF | Description |
| --- | --- | --- |
| Landing | ![Landing page demo](assets/landing_page.gif) | Marketing landing and onboarding |
| Annotation workflow | ![Annotation tools demo](assets/features.gif) | Prompt, mask, edit, and export in the canvas |

### AI-Powered Annotation

| Demo | GIF | Description |
| --- | --- | --- |
| SAM3 Text Prompt | ![SAM3 text prompt](assets/gifs/annotation-sam3-text-prompt.gif) | Type "cat" → instant segmentation mask |
| SAM3 Bbox Prompt | ![SAM3 bbox prompt](assets/gifs/annotation-sam3-bbox-prompt.gif) | Draw rough box → SAM refines to perfect polygon |
| Polygon Simplification | ![Polygon simplify](assets/gifs/annotation-polygon-simplify.gif) | Reduce polygon points for easier editing |
| BYOM Inference | ![BYOM models](assets/gifs/annotation-byom-inference.gif) | Bring your own model for custom detection |

### Explore & Analytics

| Demo | GIF | Description |
| --- | --- | --- |
| Virtualized Gallery | ![Gallery scroll](assets/gifs/explore-gallery-virtualized-scroll.gif) | Smooth scrolling through 1000+ images |
| Tri-State Filtering | ![Tag filtering](assets/gifs/explore-gallery-tri-state-tags.gif) | Include/exclude/idle tag states with AND/OR |
| Histogram Filters | ![Histogram filter](assets/gifs/explore-gallery-histogram-filter.gif) | Click histogram bars to filter by dimension |
| Quality Metrics | ![Quality metrics](assets/gifs/explore-gallery-quality-metrics.gif) | Background processing with progress tracking |
| Confidence Slider | ![Confidence filter](assets/gifs/explore-gallery-confidence-slider.gif) | Filter annotations by confidence range |

> **Note**: Replace placeholder GIFs above with actual recordings. See [GIF Recording Guide](docs/features/explore-gallery.md#gif-recording-guide) for details.

## Why AnnotateANU?

| Feature | AnnotateANU | CVAT | FiftyOne | Encord | Roboflow |
|---------|:-----------:|:----:|:--------:|:------:|:--------:|
| **Self-Hosted** | ✅ | ✅ | ✅ | ❌ | ⚠️ |
| **SAM3 Integration** | ✅ Native | ✅ | ❌ | ✅ | ✅ |
| **Text Prompts** | ✅ | ❌ | ❌ | ✅ | ✅ |
| **BYOM Support** | ✅ | ⚠️ | ❌ | ⚠️ | ❌ |
| **Tri-State Tag Filters** | ✅ | ❌ | ⚠️ | ⚠️ | ❌ |
| **Histogram Filtering** | ✅ | ❌ | ✅* | ⚠️ | ✅ |
| **Quality Metrics** | ✅ | ❌ | ⚠️* | ✅ | ❌ |
| **Model Source Tracking** | ✅ | ❌ | ✅ | ⚠️ | ❌ |
| **Polygon Simplification** | ✅ | ❌ | ❌ | ❌ | ❌ |

*\*Requires Python code*

### Key Differentiators

- **🎯 Tri-State Tag Filtering**: Include, exclude, or ignore tags with AND/OR logic—unique to AnnotateANU
- **📊 Integrated Analytics**: Built-in histograms, heatmaps, and quality metrics without code
- **🤖 BYOM Registry**: Register and use your own inference endpoints alongside SAM3
- **⚡ Real-time Confidence Filtering**: Slider-based annotation filtering by confidence score
- **🔧 Polygon Simplification**: Reduce polygon complexity for better performance

## Architecture

```mermaid
flowchart LR
  user["Annotator"] --> web["Web UI (React + Vite)"]
  web --> core["API Core (FastAPI)"]

  core --> db[(PostgreSQL)]
  core --> redis[(Redis)]
  core --> share["File Share /data/share"]
  core --> exports["Export Storage /data/exports"]
  core --> worker["API Core Worker (Celery)"]
  worker --> exports

  web --> sam3["SAM3 Inference API"]
  sam3 --> model["SAM3 Model (HF Transformers)"]
  core --> proxy["Inference Proxy"]
  proxy -.-> byom["BYOM Endpoints"]
  proxy -.-> modelserver["Model Server (uploaded .pt)"]
```

Diagram source: `docs/architecture/system-overview.mmd`.

## Services (Docker dev stack)

| Service | Responsibility | Host port | Container port |
| --- | --- | --- | --- |
| Web app | Annotation UI, dashboards, explore, exports | 18712 | 5173 |
| API Core | Auth, projects, tasks, jobs, model registry, exports | 18711 | 8001 |
| SAM3 Inference API | Text, bbox, batch segmentation | 18710 | 8000 |
| MCP server | Lets AI agents work in AnnotateANU; optional, `make docker-up-mcp` | 18714 | 18714 |
| API Core Worker | Export jobs and background tasks | - | - |
| Model server | Runs uploaded `.pt` models; never published, reached through API Core | - | 8002 |
| PostgreSQL | Core data store; reachable only from the host itself | 5432 | 5432 |
| Redis | Cache and task queue | - | 6379 |

Host ports use the `18710-18714` block instead of the defaults (`8000`, `8001`, `5173`) to avoid clashing with other services on the same machine. Only the host side is remapped — inside the `anu-network` bridge the services still talk over their standard ports, so `SAM3_API_URL=http://backend:8000` and friends stay unchanged.

To use a different block, edit the `ports:` entries in `docker/docker-compose.yml` and keep these in sync:

- `apps/web/.env` — `VITE_SAM3_API_URL`, `VITE_CORE_API_URL` (baked into the browser bundle, so they must be host-reachable URLs)
- `apps/api-core/.env` and the `CORS_ORIGINS` override in `docker/docker-compose.yml` — must list the web app's origin
- `Makefile` — the URLs echoed by the `docker-up` / `docker-rebuild` targets

## Quick Start

### Prerequisites

- Docker + Docker Compose
- HuggingFace token for `facebook/sam3` (model access is gated)

### Configure env files

```bash
cp apps/api-inference/.env.example apps/api-inference/.env
cp apps/api-core/.env.example apps/api-core/.env
cp apps/web/.env.example apps/web/.env
```

Add your HuggingFace token in `apps/api-inference/.env`:

```bash
HF_TOKEN=hf_your_token_here
```

### Start the stack

```bash
make docker-up
```

Services:
- Web: http://localhost:18712
- SAM3 API docs: http://localhost:18710/docs
- API Core docs: http://localhost:18711/docs

### Connect an AI agent

Claude and other MCP clients can find images, suggest labels with SAM3, review and export for you. Sign in once with `make mcp-login`, then add the server to your client as described in [docs/development/mcp-server.md](docs/development/mcp-server.md).

## Local Development (no Docker)

```bash
# SAM3 inference
make backend-install
make backend-run

# API core
make core-install
make core-run

# Web app
make frontend-install
make frontend-dev
```

These run on the application defaults — SAM3 on `8000`, API Core on `8001`, Vite on `5173` — not the remapped Docker host ports. `apps/web/.env.example` points at the Docker ports, so when running without Docker set `VITE_SAM3_API_URL=http://localhost:8000` and `VITE_CORE_API_URL=http://localhost:8001` in `apps/web/.env`. SAM3 asks API Core who is signed in, so also set `CORE_API_URL=http://localhost:8001` in `apps/api-inference/.env`; with the Docker address there, every prompt fails.

## Configuration

- `apps/api-inference/.env`
  - `HF_TOKEN` (required)
  - `SAM3_MODEL_NAME`, `SAM3_DEVICE` (`auto`, `cpu`, `cuda`)
  - `MAX_IMAGE_SIZE_MB`, `MAX_BATCH_SIZE`, `MAX_IMAGE_DIMENSION`
  - `CORE_API_URL` (where to ask whether somebody is signed in; empty turns the check off)
- `apps/api-core/.env`
  - `DATABASE_URL`, `DATABASE_URL_SYNC`
  - `REDIS_URL`
  - `SAM3_API_URL`
  - `JWT_SECRET_KEY`
  - `MAX_REQUEST_SIZE_MB` (optional, 512: the most a signed-in user can send in one request; without sign-in it is always 1 MB)
- `apps/web/.env`
  - `VITE_SAM3_API_URL`
  - `VITE_CORE_API_URL`
  - `VITE_ENV`

## API Docs

- SAM3 Inference API: http://localhost:18710/docs
- API Core: http://localhost:18711/docs

(Docker dev stack ports — see [Services](#services-docker-dev-stack). Running locally without Docker, these are `8000` and `8001`.)
