# Docker setups

| File | Start with | State |
| --- | --- | --- |
| `docker-compose.yml`, profile `dev` | `make docker-up` | The supported way to run AnnotateANU |
| `docker-compose.yml`, profile `prod` | `make docker-up-prod` | Same services, with the web app built and served by nginx on port 3000 |
| `docker-compose.yml`, profile `mcp` | `make docker-up-mcp` | Adds the MCP server for AI agents to the running services |
| `docker-compose.yml` without `backend` and `model-server` | `make docker-up-lite` | For work that needs no model: leaves the GPU alone. `make backend-run-mock` next to it answers with invented SAM3 results |
| `docker-compose.test.yml` | `make test-db-up` | A Postgres in memory for the tests, on 127.0.0.1:18715. Not part of the app |
| `docker-compose.solo.yml` | `make docker-up-solo` | Early sketch: SAM3 and the web app only, no api-core, so sign-in and projects do not work |
| `docker-compose.team.yml` | `make docker-up-team` | Unfinished plan with Traefik and MinIO. It does not start: it builds a `workers` folder that does not exist |

## Main stack

| Service | Port on the host | Notes |
| --- | --- | --- |
| `frontend` | 18712 | Vite dev server |
| `frontend-prod` | 3000 | nginx; profile `prod` only |
| `api-core` | 18711 | API reference at `/docs` |
| `backend` | 18710 | SAM3; API reference at `/docs` |
| `mcp-server` | 18714, only from this machine | For AI agents; profile `mcp` only. Every request needs the token of its user |
| `api-core-worker` | none | Exports, image-quality jobs and auto-label runs |
| `model-server` | none, on purpose | Runs uploaded `.pt` files, which can execute code. Only api-core may reach it, and only admins may upload or delete files |
| `postgres` | 5432, only from this machine | Its password is in the compose file and so public. From another machine, use an SSH tunnel |
| `redis` | none | |

The services run from built images, so a code change needs `make docker-rebuild-service service=<name>`. For hot reload, copy the override example below and keep its source mounts.

## Local overrides (`docker-compose.override.yml`)

Everything committed to git points at `localhost`. Anything specific to one machine — a LAN or VPN address, remapped host ports, GPU device ids — goes in a gitignored override instead, so a real host address never lands in a commit:

```bash
cp docker/docker-compose.override.example.yml docker/docker-compose.override.yml
# edit it, then:
make docker-up
```

`make docker-up` picks the override up automatically when it exists, and works fine when it does not — a fresh clone needs no override at all.

One gotcha if you run compose by hand: it only auto-loads `docker-compose.override.yml` when **no** `-f` flag is given. Pass `-f` and you must name both files:

```bash
docker compose -f docker/docker-compose.yml -f docker/docker-compose.override.yml up -d
```

Serving the UI from anything other than `localhost` means three things have to name that same host, or the browser blocks the requests:

1. the `VITE_*` URLs for the `frontend` service — Vite reads `VITE_`-prefixed process env and it takes precedence over `apps/web/.env`
2. `CORS_ORIGINS` on `api-core`
3. the `VITE_*` **build args** for `frontend-prod`, since those are baked into the bundle at build time

Container-to-container URLs are not among them. `SAM3_API_URL=http://backend:8000` and `VITE_MODEL_SERVER_INTERNAL_URL=http://model-server:8002` resolve on the compose network and keep their internal ports.

## Environment variables

`CLAUDE.md` in the repository root lists the variables of each `.env` file, and every app has an `.env.example`. `HF_TOKEN` in `apps/api-inference/.env` is required, because the SAM3 model is gated.

## GPU

SAM3 and the model server reserve an NVIDIA GPU. The host needs a recent NVIDIA driver and the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html). The images bring their own CUDA libraries, so no CUDA installation is needed.

To run on the CPU, set `SAM3_DEVICE=cpu` and remove the `deploy` block of the service in an override. It works, but each prompt is very slow.

## Troubleshooting

- **A service does not start:** `make docker-logs service=<name>`.
- **The GPU is not found:** `docker run --rm --gpus all ubuntu nvidia-smi` must list it.
- **A port is taken:** change the host side in an override file. Note that Compose adds override ports to the existing list, so for a different port edit the entry in `docker-compose.yml` or free the port. CLAUDE.md lists the other settings that must follow a port change.
