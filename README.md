<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.webp">
  <img src="assets/readme/hero-light.webp" alt="AnnotateANU: auto-annotate with any vision model. AI labels the first pass, you finish it." width="100%">
</picture>

# AnnotateANU

**Self-hosted image annotation for teams, with SAM3, your own models and AI agents.**

[![Version](https://img.shields.io/github/package-json/v/agfianf/annotate-anu?filename=apps%2Fweb%2Fpackage.json&label=version&color=2563eb&style=flat-square)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-0e0e10?style=flat-square)](LICENSE)
[![MCP server included](https://img.shields.io/badge/MCP-server_included-2563eb?style=flat-square)](#work-with-an-ai-agent-mcp)

[Quick start](#quick-start) · [AI agents (MCP)](#work-with-an-ai-agent-mcp) · [Docs](docs/README.md) · [Changelog](CHANGELOG.md) · [Report a bug](https://github.com/agfianf/annotate-anu/issues)

</div>

![A traffic photo on the annotation page. Accepted outlines are solid, suggestions from the model are dashed, and a slider accepts all of them above a confidence.](assets/readme/annotate.webp)

## What you can do

- **Label with a word, a box or a click.** SAM3 draws the outlines. Rectangles, polygons and keyboard shortcuts do the rest.
- **Stay in charge.** What a model finds is a suggestion until somebody accepts it, one by one or all above a confidence.
- **Label a whole project.** Auto-label runs a model over many images on the server, so you can close the browser.
- **Bring your own model.** Upload YOLO weights, register an HTTP endpoint, or connect a vision LLM such as GPT, Gemini or Claude.
- **Know your dataset.** Explore filters images by label, tag and quality, and every chart is a filter too.
- **Work as a team.** Projects, tasks and jobs, with roles, approvals and quality reviews.
- **Train on data that stays put.** Freeze a dataset version, compare two of them, and export to COCO, YOLO, CSV or image folders.
- **Move in from CVAT.** [Import](docs/development/cvat-import.md) projects with their tasks, labels and annotations.

![The Explore page: a gallery of labelled photos next to charts of their colors.](assets/readme/explore.webp)

## Quick start

You need Docker with Compose, an NVIDIA GPU with the [Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html), and a Hugging Face token with access to [facebook/sam3](https://huggingface.co/facebook/sam3).

```bash
git clone https://github.com/agfianf/annotate-anu.git
cd annotate-anu
cp apps/api-inference/.env.example apps/api-inference/.env
cp apps/api-core/.env.example apps/api-core/.env
cp apps/web/.env.example apps/web/.env
```

Put your token in `apps/api-inference/.env` as `HF_TOKEN=hf_...`, then start it:

```bash
make docker-up
```

Open **http://localhost:18712** and create an account. The first one becomes the admin and approves the others.

> [!TIP]
> No GPU? `make docker-up-lite` starts everything except SAM3 and the model server, and needs no token. To try the AI tools with invented results, run `make backend-run-mock` next to it, which needs [uv](https://docs.astral.sh/uv/).

> [!IMPORTANT]
> Set your own `JWT_SECRET_KEY` in `apps/api-core/.env` before other people can reach the server.

## Work with an AI agent (MCP)

AnnotateANU has its own [MCP](https://modelcontextprotocol.io) server. Connect Claude or another MCP client, and ask in plain words:

> *"Look through job 12 and suggest boxes for every car."*
>
> *"What would hurt a model trained on project 3?"*
>
> *"Freeze a dataset version and tell me what changed since the last one."*

With AnnotateANU running and [uv](https://docs.astral.sh/uv/) installed, sign in once, then add the server to Claude Code from the root of this repository:

```bash
make mcp-login
claude mcp add --transport stdio --scope user annotateanu -- uv --directory "$PWD/apps/mcp-server" run annotateanu-mcp
```

Prefer HTTP? Run `make docker-up-mcp`, create an access token on your Profile page, and connect to `http://localhost:18714/mcp`:

```bash
claude mcp add --transport http --scope user annotateanu http://localhost:18714/mcp --header "Authorization: Bearer anu_pat_..."
```

**An agent never has more rights than you.** What models find waits as suggestions, and the agent asks before it deletes, accepts in bulk or approves a job. For an agent that should only look, use a read-only token.

[Claude Desktop, all tools and settings →](docs/development/mcp-server.md)

## How it fits together

```mermaid
flowchart LR
  you["You"] --> web["Web app<br/>React, Konva"]
  agent["AI agent"] --> mcp["MCP server"]
  web --> core["API Core<br/>FastAPI"]
  web --> sam3["SAM3<br/>GPU"]
  mcp --> core
  mcp --> sam3
  core --> data[("PostgreSQL<br/>Redis, files")]
  core --> worker["Worker<br/>exports, auto-label"]
  core --> models["Your models<br/>.pt files, endpoints, LLMs"]
```

| Service | Address | Code |
| --- | --- | --- |
| Web app | http://localhost:18712 | [`apps/web`](apps/web) |
| API Core | http://localhost:18711/docs | [`apps/api-core`](apps/api-core) |
| SAM3 | http://localhost:18710/docs | [`apps/api-inference`](apps/api-inference) |
| MCP server, optional | http://localhost:18714/mcp | [`apps/mcp-server`](apps/mcp-server) |
| Model server | internal only, because `.pt` files can run code | [`apps/model-server`](apps/model-server) |

## Learn more

| You want to | Read |
| --- | --- |
| Update, develop locally or fix a problem | [Getting started](docs/development/getting-started.md) |
| Deploy, change ports or serve it on your network | [Docker setups](docker/README.md) |
| Learn the annotation page | [Annotation workspace](docs/user-guide/annotation-workspace.md) |
| Connect your own model | [BYOM integration](docs/development/byom-integration.md) |
| Call the API from a script | [API summary](docs/development/api-specs.md) |
| Find anything else | [All docs](docs/README.md) |

Working on the code? `make bootstrap` prepares a fresh clone, `make check` runs the checks before a pull request, and `make help` lists the rest.

## License

[MIT](LICENSE). SAM3 has a license of its own, on its [model page](https://huggingface.co/facebook/sam3). The photos above are public domain or CC0, see the [credits](apps/web/public/landing/CREDITS.md).
