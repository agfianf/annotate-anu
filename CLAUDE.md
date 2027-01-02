# CLAUDE.md

**AnnotateANU** — self-hosted image annotation. SAM3-assisted segmentation plus BYOM inference, a React/Konva canvas, three FastAPI services, and an MCP server for AI agents.

## Architecture

Five apps in `apps/`, run together by `docker/docker-compose.yml`:

| Path | Responsibility | Compose service | Container | Host port → container port |
| --- | --- | --- | --- | --- |
| `apps/api-inference` | SAM3 segmentation: text, bbox, and batch prompts | `backend` | `anu-backend-inference-dev` | 18710 → 8000 |
| `apps/api-core` | Auth, projects, tasks, jobs, analytics, BYOM registry, exports | `api-core` | `anu-api-core-dev` | 18711 → 8001 |
| `apps/web` | React 19 + Vite + TypeScript + Tailwind + Konva UI | `frontend` | `anu-frontend-dev` | 18712 → 5173 |
| `apps/model-server` | Runs uploaded `.pt` models for BYOM inference | `model-server` | `anu-model-server-dev` | not published (8002 on the compose network) |
| `apps/mcp-server` | MCP server for AI agents; talks to `api-core` and `backend` as the signed-in user | `mcp-server` (profile `mcp`) | `anu-mcp-server-dev` | 127.0.0.1:18714 → 18714 |

Also running: `anu-api-core-worker-dev` (Celery), `anu-postgres-dev` (5432, published on 127.0.0.1 only because its password is public), `anu-redis-dev` (internal only).

Things you cannot infer from the code:

- **Host ports are deliberately off the defaults** (8000 / 8001 / 5173) to avoid colliding with other stacks on this machine. Container-internal ports are unchanged, so service-to-service URLs like `SAM3_API_URL=http://backend:8000` keep the internal port. Only host-facing URLs use the 1871x block.
- **Compose service names ≠ container names.** `make docker-*` and `docker-compose` take `backend` / `api-core` / `frontend`; `docker logs` and `docker exec` take `anu-*`.
- **Postgres is used in every mode, including dev.** There is no SQLite path despite what older docs claim.
- **The web app talks to both backends directly.** Annotation prompts go to SAM3 via `VITE_SAM3_API_URL`; everything else goes to api-core via `VITE_CORE_API_URL`. api-core has its own inference proxy, used for BYOM endpoints.
- **`backend` and `model-server` are built from one file**, `apps/gpu.Dockerfile`, so that they share a 6 GB layer with PyTorch. Both apps must lock the same torch and CUDA packages, so after a change or a `uv lock --upgrade` in one, do the same in the other and run `make gpu-lock`. `make check-fast` checks it.
- **Every checkout and worktree means the same dev stack.** The compose project is called `docker` everywhere, so `make docker-*` in a worktree replaces the containers of the others. Deployments (`tools/deployment.py`) have names of their own; after a change to it or to `docker-compose*.yml`, run `make test-deployment`. A new column with a secret or a state the worker resumes needs a line in `tools/deployment-clean-copy.sql`; a test checks it.
- **GPU-first.** The dev compose reserves an nvidia device for `backend`. `SAM3_DEVICE=auto` falls back to CPU, which is very slow.

## Commands

Run from the repo root. `make help` lists all targets.

```bash
make bootstrap                       # after a clone: packages of all apps and the test database
make docker-up                       # start the dev stack — the normal way to run this project
make docker-up-lite                  # the same without the two GPU services
make dev-native                      # API and web app on the host with sample data, reloading, next to the dev stack
make docker-down
make docker-rebuild                  # build → down → up
make docker-rebuild-service service=frontend   # rebuild and restart one service
make docker-logs service=backend     # backend | api-core | api-core-worker | model-server | frontend | postgres | redis
make docker-restart service=frontend
make docker-shell service=api-core
make docker-clean                    # remove images of this project that a rebuild replaced
make production-deploy version=1.2.3 # a release on a deployment with its own data (docker/README.md, "Deployments")
make dev-deploy                      # the code of this folder on the deployment for trying things
make frontend-clear-cache            # clear Vite cache and restart the frontend container
```

Quality gates:

```bash
make check-fast                      # lint, types and web unit tests of all apps, about a second: after every edit
make test-changed                    # lint and tests of the apps that differ from main
make check                           # lint, types and every test without a browser: before a PR
make test-e2e                        # browser tests, on a disposable stack
make core-test                       # one suite: core | backend | mcp | model-server | frontend
make core-lint                       # the same names, also with -format (all but frontend)
make core-test-unit                  # api-core without the tests that need a database
cd apps/api-core && uv run --frozen pytest -q src/tests/test_x.py   # one file
```

- `apps/web` runs on **Bun >= 1.5.0** (`packageManager` in `package.json`; the `frontend-*` targets check it). Use `bun install`, `bun run lint`, `bun run typecheck`, `bun run test` and `bun run build`, never npm: the lockfile is `bun.lock`. `bun lint` reads `eslint.config.js` and needs the ESLint packages for it, so do not remove them; `bun run lint:eslint` runs ESLint itself, to compare.
- The api-core tests use real Postgres. `make test-db-up` keeps one in memory on 127.0.0.1:18715, and the test database is migrated only when a migration changes. Without it, each run starts a throwaway container. There is no SQLite.
- `make core-test` runs on half of the cores and `make mcp-test` on a quarter; `WORKERS=4` sets the number. Test IDs must be the same in every process, so put no random value in `parametrize`.
- Tests that need the database get the marker `db` by themselves. Mark a test of several seconds as `slow`, so that it starts first.
- The browser tests write and delete. `make test-e2e` starts a stack for them with sample data (`apps/web/tests/stack.sh`); never point `annotation-page.mjs` or `annotation-ai.mjs` at the dev stack. A test that changes what others look at, such as the labels of the project, gets `alone: true`, and one that changes the state of its job `ownJob: true`.
- `make test-e2e` first runs `apps/web/tests/browser-regressions.mjs`: parts of the app in a real browser with the answers of the API made up, for what happens when a request is slow or fails. It needs no stack, so after a change to those parts `cd apps/web && bun tests/browser-regressions.mjs` is enough (10 seconds).
- `bun run typecheck` covers the `.ts` and `.tsx` files in `apps/web/tests` too, so a test that misses a new prop fails in `make check-fast`.
- `node apps/web/tests/slow-link-bench.mjs` times every page over a slow connection, on the stack of `apps/web/tests/stack.sh up`.
- `SAM3_MOCK=true` gives invented SAM3 results without a GPU or a download (`make backend-run-mock`).

## Required configuration

`HF_TOKEN` in `apps/api-inference/.env` is mandatory. `facebook/sam3` is a gated model and the service will not start without it, unless `SAM3_MOCK=true` — request access at https://huggingface.co/facebook/sam3.

Exact env var names, which are easy to get wrong:

| File | Variables |
| --- | --- |
| `apps/api-inference/.env` | `HF_TOKEN`, `SAM3_MOCK`, `SAM3_MODEL_NAME`, `SAM3_DEVICE` (`auto`/`cuda`/`cpu`), `MAX_IMAGE_SIZE_MB`, `CORE_API_URL` (who checks the sign-in; empty turns the check off) |
| `apps/api-core/.env` | `DATABASE_URL`, `DATABASE_URL_SYNC`, `REDIS_URL`, `SAM3_API_URL`, `MODEL_SERVER_URL`, `JWT_SECRET_KEY`, `CORS_ORIGINS` |
| `apps/web/.env` | `VITE_SAM3_API_URL`, `VITE_CORE_API_URL`, `VITE_ENV` |

- It is `JWT_SECRET_KEY`, not `JWT_SECRET`.
- `VITE_*` values are baked into the browser bundle, so they must be host-reachable URLs (`http://localhost:18711`), never container names.
- SAM3 callers (`sam3-client.ts`, `useModelRegistry.ts`) read `VITE_SAM3_API_URL`; api-core callers read `VITE_CORE_API_URL`. Do not use `VITE_API_CORE_URL`: nothing sets it, so it silently falls through to the hardcoded fallback. Those fallbacks use the 1871x block, except `getExportDownloadUrl()` in `export-client.ts`, which falls back to a relative URL.
- Changing a host port means updating `ports:` and `CORS_ORIGINS` in `docker/docker-compose.yml`, `apps/web/.env`, `CORS_ORIGINS` in `apps/api-core/.env`, and the URLs echoed by the `Makefile`, in lockstep. The compose `CORS_ORIGINS` overrides the `.env` value at runtime.

**Committed config is generic; machine-specific config is not.** Everything tracked in git points at `localhost`. Anything specific to one host — a LAN or VPN address, remapped ports, GPU device ids — belongs in `docker/docker-compose.override.yml`, which is gitignored. Copy `docker/docker-compose.override.example.yml` to start, and never put a real host address in a tracked file.

`make docker-up` folds the override in automatically. Compose only auto-loads an override when no `-f` flag is used and every Makefile target passes `-f`, so the Makefile adds a second `-f` via a `wildcard` check — present or absent, both work. Running compose by hand needs both files named explicitly.

Serving the UI from a non-localhost address means two things must name that host: the `VITE_*` URLs (Vite reads `VITE_`-prefixed process env and it wins over `apps/web/.env`) and `CORS_ORIGINS` on api-core. `frontend-prod` (port 3000) is built with empty `VITE_*` URLs: its page calls its own address and nginx passes the calls on. Use it over a VPN, where the dev server is very slow. Container-to-container URLs stay on service names — `SAM3_API_URL=http://backend:8000`, `VITE_MODEL_SERVER_INTERNAL_URL=http://model-server:8002`.

## Security boundaries

Four rules that are easy to undo by accident:

- **model-server publishes no host port.** It loads `.pt` files, which are pickles, so unpickling one runs arbitrary code — an open upload endpoint is remote code execution. It is reachable only on the compose network, and the browser talks to it through api-core's authenticated proxy at `/api/v1/model-server`. Never add a `ports:` entry for it. Inference still goes container-to-container via the BYOM registry, which is why `modelEndpointUrl()` keeps returning the `http://model-server:8002` form.
- **QC crops are served against a signed token, not a session.** A browser `<img src>` cannot send an `Authorization` header, so `/api/v1/qc/crop/{id}` takes a short-lived token minted by the authenticated `/roi-tiles` endpoint and bound to one annotation. Helpers live in `core/security.py`. A missing token and an invalid one both return 403 on purpose: distinguishing them would reveal whether an annotation exists.
- **Storage connections are access-scoped in SQL.** `StorageConnectionRepository.access_clause` is the single definition of who may see a connection — creator, project members, or admin. Denied access returns 404, never 403, so it cannot be used to probe for rows. Anything reading `storage_connections` must go through `StorageConnectionService`, including the QC manifest publish path.
- **The MCP server has no account of its own over HTTP.** Every request brings its user's token, and `ANNOTATEANU_EMAIL`, `ANNOTATEANU_ACCESS_TOKEN` and the saved sign-in are used over stdio only. Falling back to them over HTTP would give everybody who reaches the port that account's rights. Model output goes in as predictions, and anything destructive asks the user through `ask_user`.

## Conventions

- **Routing is code-based.** TanStack Router routes are declared by hand in `apps/web/src/routes/__root.tsx`. There is no file-based route generation — a new page is not reachable until you add a `createRoute()` entry and wire it into `routeTree`.
- **Before building or changing UI, read `DESIGN.md`.**
- **Never build a new color picker.** Use `apps/web/src/components/ui/ColorPickerPopup.tsx` for every color selection UI.
- **Backend layering is Router → Service → Repository → Model.** Do not query the database from a router.
- Alembic migrations live in `apps/api-core/src/migrations`; run `alembic` from `apps/api-core/src` inside the api-core container.
- Design and implementation plans go in `.claude/plans/` (the `brainstorming` skill writes `<topic>-design.md` there).
- Never add AI attribution (`Co-Authored-By` trailers, "Generated with" footers) to commits or PRs.

Path-scoped detail lives in `.claude/rules/` and loads automatically when you open matching files: `frontend.md` for `apps/web/**`, `backend.md` for the two API apps. `AGENTS.md` is only a pointer to this file for other agent harnesses; keep project guidance here.

## Versions and changelog

All five apps share one semantic version. The web app reads it from `apps/web/package.json` through `define` in `vite.config.ts`, and `VersionBadge` shows it. It has to live inside `apps/web`, because the container and the Docker build see nothing outside that folder.

Every change that a user or an operator would notice gets a line under `[Unreleased]` in `CHANGELOG.md`, in the same PR. Write what is different for them, not how the code changed. Leave out refactors, tests and docs.

To release:

1. Pick the number. While below 1.0.0, breaking changes and new features raise the minor number, fixes raise the patch number.
2. In `CHANGELOG.md`, move the `[Unreleased]` lines under `## [X.Y.Z] - YYYY-MM-DD` and update the links at the bottom. List migrations, renamed settings and other manual steps under "Upgrading".
3. Set the number in all of these:
   - `apps/web`: `bun pm version X.Y.Z --no-git-tag-version` changes `package.json`.
   - `apps/api-core`, `apps/api-inference`, `apps/model-server`, `apps/mcp-server`: `version` in `pyproject.toml`, then `uv lock` in each.
   - `API_CORE_VERSION` in `apps/api-core/src/app/config.py`, `APP_VERSION` in `apps/api-inference/src/app/config.py`, `version=` in `apps/model-server/src/app/main.py`, and `__version__` in `apps/mcp-server/src/annotateanu_mcp/__init__.py`.
4. After the merge, tag `main` as `vX.Y.Z`, then rebuild the images. A dev frontend whose source is mounted by the override only needs `make docker-restart service=frontend`.

## Docs

- `DESIGN.md` — how the app looks, and why
- `CHANGELOG.md` — what changed in each version
- `docs/README.md` — documentation index
- `docs/development/getting-started.md`, `docs/development/byom-integration.md`, `docs/development/api-specs.md`, `docs/development/mcp-server.md`, `docs/development/cvat-import.md`
- `docs/architecture/` — system overview, database schema, canvas and sync design
- `docs/features/quality-metrics-workflow.md` — image quality pipeline
- `docker/README.md` — deployment modes (dev / solo / team; team adds Traefik and MinIO)
- Live API references: http://localhost:18710/docs (SAM3) and http://localhost:18711/docs (api-core)
