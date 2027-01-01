# Getting Started

This guide shows how to run AnnotateANU with Docker or locally.

## Prerequisites

- Docker + Docker Compose
- HuggingFace token for `facebook/sam3`
- Local dev and the checks only: Bun 1.5+, uv and Python 3.12+

## Quick Start (Docker dev stack)

```bash
cp apps/api-inference/.env.example apps/api-inference/.env
```

Add your HuggingFace token in `apps/api-inference/.env`:

```bash
HF_TOKEN=hf_your_token_here
```

The other two apps have a committed `.env` that works as it is. Before other people can reach the server, [set your own keys](../../docker/README.md#your-own-keys).

Start the stack:

```bash
make docker-up
```

Open:

- Web UI: http://localhost:18712
- SAM3 API docs: http://localhost:18710/docs
- API Core docs: http://localhost:18711/docs

Services started: web, api-core, api-core-worker, postgres, redis, sam3 inference.

## Updating

The dev stack creates missing tables when it starts, but changes to existing tables and data come as Alembic migrations. After pulling a new version, back up the database, rebuild, and run them:

```bash
make docker-rebuild
make docker-shell service=api-core
cd src && uv run alembic upgrade head
```

If Alembic reports that a table already exists, the database was created by the dev stack and has no recorded version. Run `uv run alembic stamp head` once instead, right after a first start on an empty database; for an older database, stamp the version it matches and upgrade from there.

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

Without Docker the services are at other addresses. Set `CORE_API_URL=http://localhost:8001` in `apps/api-inference/.env`, which SAM3 asks whether somebody is signed in, and `VITE_SAM3_API_URL=http://localhost:8000` and `VITE_CORE_API_URL=http://localhost:8001` in `apps/web/.env`.

To work on the API and the web app only, `make dev-native` is quicker: it starts both on this machine with sample data and reloads them when the code changes. It needs no GPU and has a database of its own, so it runs next to the Docker stack.

## Checks

```bash
make bootstrap       # once: packages of all apps, and a Postgres in memory for the tests
make check-fast      # lint, types and web unit tests, after every edit
make test-changed    # lint and tests of the apps that differ from main
make check           # everything without a browser, before a pull request
make test-e2e        # browser tests, on a disposable stack
```

`WORKERS=4` limits how many test processes run at once, and `E2E_WORKERS=2` how many browsers.

## Common Commands

```bash
make docker-logs                     # All services
make docker-logs service=backend     # SAM3 inference logs
make docker-logs service=api-core    # API core logs
make docker-logs service=frontend    # Web UI logs

make docker-down                     # Stop dev stack
make docker-rebuild                  # Build -> down -> up
```

## Troubleshooting

### SAM3 fails to load

- Confirm `HF_TOKEN` is set in `apps/api-inference/.env`.
- Verify access to https://huggingface.co/facebook/sam3.

### Saving a file does not reload the page

The dev server watches files with inotify, and other programs on the machine use up the same limit. Raise it:

```bash
printf 'fs.inotify.max_user_watches=1048576\nfs.inotify.max_user_instances=1024\n' | sudo tee /etc/sysctl.d/60-inotify.conf && sudo sysctl --system
```

If you cannot, set `CHOKIDAR_USEPOLLING=1` on `frontend` in `docker/docker-compose.override.yml`, which costs some CPU.

### Frontend cannot reach APIs

- Check `VITE_SAM3_API_URL` and `VITE_CORE_API_URL` in `apps/web/.env`.
- Confirm `make docker-up` is running.

### Port conflicts

```bash
make docker-down
```

If a port is still in use, stop the conflicting container or process.
