.PHONY: help dev dev-native install bootstrap clean check-bun \
        check check-fast test-changed test-db-up test-db-down test-e2e test-e2e-fast e2e-browser \
        lint-all \
        backend-install backend-run backend-run-mock backend-test backend-format backend-lint \
        core-install core-run core-test core-test-unit core-format core-lint \
        model-server-install model-server-test model-server-format model-server-lint \
        mcp-install mcp-login mcp-test mcp-format mcp-lint \
        frontend-install frontend-dev frontend-build frontend-lint frontend-typecheck frontend-test frontend-clear-cache \
        docker-up docker-up-lite docker-down docker-logs docker-build docker-rebuild docker-restart docker-shell \
        production-deploy production-rollback production-backup production-status dev-deploy dev-refresh dev-status test-deployment \
        docker-rebuild-service docker-clean gpu-lock gpu-lock-check \
        docker-up-solo docker-down-solo docker-up-team docker-down-team \
        docker-up-prod docker-down-prod docker-rebuild-prod \
        docker-up-mcp docker-down-mcp

help:
	@echo "SAM3 Annotation Platform - Monorepo"
	@echo "===================================="
	@echo ""
	@echo "Development:"
	@echo "  bootstrap        - Everything a fresh clone needs to run the checks: packages and the test database"
	@echo "  dev              - Start both backend and frontend in development mode"
	@echo "  dev-native       - API and web app on this machine with sample data, reloading, without GPU or the dev stack"
	@echo "  install          - Install all dependencies of all apps"
	@echo "  clean            - Clean all cache and build files"
	@echo ""
	@echo "Checks (WORKERS=n sets how many test processes run at once):"
	@echo "  check-fast       - Lint, types and web unit tests of all apps: after every edit"
	@echo "  test-changed     - Lint and tests of the apps that differ from main: before a commit"
	@echo "  check            - Lint, types and every test without a browser: before a pull request"
	@echo "  test-e2e         - Browser tests, on a disposable stack with sample data"
	@echo "  test-e2e-fast    - The same without the tests that write"
	@echo "  test-db-up       - Start the Postgres that the tests share (optional, saves about 10 s a run)"
	@echo "  test-db-down     - Stop it"
	@echo ""
	@echo "Backend Commands:"
	@echo "  backend-install  - Install backend dependencies with uv"
	@echo "  backend-run      - Run backend API locally"
	@echo "  backend-run-mock - The same with invented results instead of SAM3: no GPU, no download"
	@echo "  backend-test     - Run backend tests"
	@echo "  backend-format   - Format backend code with ruff"
	@echo "  backend-lint     - Lint backend code with ruff"
	@echo ""
	@echo "API Core Commands:"
	@echo "  core-install     - Install api-core dependencies with uv"
	@echo "  core-run         - Run api-core service locally"
	@echo "  core-test        - Run api-core tests"
	@echo "  core-test-unit   - Run only the api-core tests that need no database"
	@echo "  core-format      - Format api-core code with ruff"
	@echo "  core-lint        - Lint api-core code with ruff"
	@echo ""
	@echo "Model Server Commands:"
	@echo "  model-server-test   - Run model server tests"
	@echo "  model-server-format - Format model server code with ruff"
	@echo "  model-server-lint   - Lint model server code with ruff"
	@echo "  gpu-lock            - After a change of torch: write apps/pylock.gpu.toml, which both GPU images install first"
	@echo ""
	@echo "MCP Server Commands (AI agents):"
	@echo "  mcp-install      - Install MCP server dependencies with uv"
	@echo "  mcp-login        - Sign in once for a local agent (stdio)"
	@echo "  mcp-test         - Run MCP server tests"
	@echo "  mcp-format       - Format MCP server code with ruff"
	@echo "  mcp-lint         - Lint MCP server code with ruff"
	@echo ""
	@echo "Frontend Commands (require Bun >= 1.5.0):"
	@echo "  frontend-install - Install frontend dependencies with bun"
	@echo "  frontend-dev     - Run frontend dev server"
	@echo "  frontend-build   - Typecheck and build frontend for production"
	@echo "  frontend-lint    - Lint frontend code"
	@echo "  frontend-typecheck - Check the types of the frontend"
	@echo "  frontend-test    - Run frontend unit tests"
	@echo "  frontend-clear-cache - Clear Vite cache and restart the frontend container"
	@echo ""
	@echo "Docker Commands:"
	@echo "  docker-up        - Start development environment (hot-reload)"
	@echo "  docker-up-lite   - The same without the two GPU services (SAM3 and the model server)"
	@echo "  docker-down      - Stop development services"
	@echo "  docker-up-prod   - Start production environment (optimized build)"
	@echo "  docker-down-prod - Stop production services"
	@echo "  docker-up-mcp    - Start the MCP server over HTTP, next to the running services"
	@echo "  docker-down-mcp  - Stop the MCP server"
	@echo "  docker-up-solo   - Start SOLO mode (minimal, IndexedDB storage)"
	@echo "  docker-down-solo - Stop SOLO mode services"
	@echo "  docker-up-team   - Start TEAM mode (full stack: Postgres, MinIO, Redis, Workers)"
	@echo "  docker-down-team - Stop TEAM mode services"
	@echo "  docker-logs      - View logs (usage: make docker-logs service=backend|api-core|frontend)"
	@echo "  docker-build     - Rebuild all Docker images"
	@echo "  docker-rebuild   - Rebuild images, stop, and restart services (build -> down -> up)"
	@echo "  docker-rebuild-service - Rebuild one service (usage: make docker-rebuild-service service=frontend)"
	@echo "  docker-rebuild-prod - Rebuild production images (build -> down -> up)"
	@echo "  docker-clean     - Remove images of AnnotateANU that a rebuild replaced"
	@echo "  docker-restart   - Restart services (usage: make docker-restart service=backend|api-core|frontend)"
	@echo "  docker-shell     - Open shell in container (usage: make docker-shell service=backend|api-core|frontend)"
	@echo ""
	@echo "Deployments, each with its own version, data and ports (docker/README.md):"
	@echo "  production-deploy version=1.2.3 - Back up, update to a release and check it"
	@echo "  production-rollback - Start the version from before"
	@echo "  production-backup - Back up the database and the images"
	@echo "  production-status - What runs, and the newest backup"
	@echo "  dev-deploy       - Put the code as it is here on the deployment for trying things"
	@echo "  dev-refresh      - The same, with a fresh copy of the data of production"
	@echo "  dev-status       - What runs there"
	@echo "  test-deployment  - Try these commands on deployments with made-up data (some minutes)"

# Development
# docker-compose.override.yml holds machine-specific settings (host address, ports,
# GPU) and is gitignored. Compose only auto-loads an override file when no -f flag
# is given, and every target here passes -f, so it has to be added explicitly.
# The wildcard makes it optional: a fresh clone with no override still works.
COMPOSE_FILE := docker/docker-compose.yml
COMPOSE_OVERRIDE := docker/docker-compose.override.yml
# Compose v2 is a plugin of docker; the standalone program is the fallback for machines that have only that
DOCKER_COMPOSE ?= $(if $(shell docker compose version 2>/dev/null),docker compose,docker-compose)
COMPOSE := $(DOCKER_COMPOSE) -f $(COMPOSE_FILE) $(if $(wildcard $(COMPOSE_OVERRIDE)),-f $(COMPOSE_OVERRIDE),)
# `restart` knows only the services of the profiles it is given, and touches only containers that exist
COMPOSE_ALL := $(COMPOSE) --profile dev --profile prod --profile mcp
export DOCKER_BUILDKIT := 1

# Without compiled files every test run imports the apps from source, which takes several seconds
unexport PYTHONDONTWRITEBYTECODE

# How many processes a test suite uses: WORKERS, or else its part of the cores. Postgres needs some too, and `check` runs the suites next to each other
CORES := $(shell nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)
XDIST = -n $(or $(WORKERS),$(shell n=$$(($(CORES) / $(1))); echo $$((n > 4 ? n : 4)))) --dist worksteal

dev:
	@echo "Starting development environment..."
	@echo "This will start both backend and frontend services using Docker Compose"
	$(COMPOSE) up

# The disposable stack that the browser tests use too, with the servers that reload. It has a database and files of its own, so the development stack can run next to it
dev-native: check-bun test-db-up
	@apps/web/tests/stack.sh dev

install:
	@$(MAKE) --no-print-directory -j5 frontend-install backend-install core-install model-server-install mcp-install

bootstrap: install test-db-up
	@echo "✓ Ready. Try: make check"

# Checks
#
# The parts run at the same time, and each prints its output in one piece at its end.
PARALLEL = $(MAKE) --no-print-directory --output-sync=target --keep-going -j

lint-all: frontend-lint backend-lint core-lint model-server-lint mcp-lint gpu-lock-check

check-fast: check-bun
	@$(PARALLEL) lint-all frontend-typecheck frontend-test
	@echo "✓ check-fast passed"

check: check-bun
	@$(PARALLEL) lint-all frontend-build frontend-test core-test mcp-test backend-test model-server-test
	@echo "✓ check passed"

test-changed: check-bun
	@tools/test-changed.sh

# A project of its own, away from the development stack. The data is in memory and gone when it stops
TEST_DB := $(DOCKER_COMPOSE) -f docker/docker-compose.test.yml

test-db-up:
	@$(TEST_DB) up -d --wait --quiet-pull

test-db-down:
	@$(TEST_DB) down

e2e-browser: check-bun
	@cd apps/web && bunx puppeteer browsers install chrome >/dev/null

E2E_WORKERS ?= 8
test-e2e: e2e-browser test-db-up
	@tools/test-e2e.sh --workers $(E2E_WORKERS)

test-e2e-fast: e2e-browser test-db-up
	@tools/test-e2e.sh --workers $(E2E_WORKERS) --read-only

clean:
	@echo "Cleaning cache and build files..."
	@echo "Cleaning backend..."
	@cd apps/api-inference && find . -type d -name "__pycache__" -exec rm -rf {} + 2>/dev/null || true
	@cd apps/api-inference && find . -type f -name "*.pyc" -delete 2>/dev/null || true
	@cd apps/api-inference && find . -type d -name ".pytest_cache" -exec rm -rf {} + 2>/dev/null || true
	@cd apps/api-inference && find . -type d -name ".ruff_cache" -exec rm -rf {} + 2>/dev/null || true
	@echo "Cleaning frontend..."
	@cd apps/web && rm -rf dist .vite 2>/dev/null || true
	@echo "✓ Cleanup complete"

# Backend commands
backend-install:
	@echo "Installing backend dependencies..."
	@cd apps/api-inference && uv sync --frozen
	@echo "✓ Backend dependencies installed"

backend-run:
	@echo "Starting SAM3 API..."
	@cd apps/api-inference/src && PYTHONPATH=. uv run python app/main.py

# The browser asks SAM3 on this port, so this fits `make docker-up-lite`: stop the `backend` container first if it runs
backend-run-mock:
	@cd apps/api-inference/src && SAM3_MOCK=true CORE_API_URL=$${CORE_API_URL-http://localhost:18711} uv run --frozen uvicorn app.main:app --host 127.0.0.1 --port 18710

backend-test:
	@echo "Running backend tests..."
	@cd apps/api-inference && uv run --frozen pytest -q src/tests

backend-format:
	@echo "Formatting backend code..."
	@cd apps/api-inference && uv run --frozen ruff check --fix src/
	@cd apps/api-inference && uv run --frozen ruff format src/

backend-lint:
	@echo "Linting backend code..."
	@cd apps/api-inference && uv run --frozen ruff check src/

# API Core commands
core-install:
	@echo "Installing api-core dependencies..."
	@cd apps/api-core && uv sync --frozen
	@echo "✓ API Core dependencies installed"

core-run:
	@echo "Starting API Core service..."
	@cd apps/api-core/src && PYTHONPATH=. uv run python app/main.py

core-test:
	@echo "Running api-core tests..."
	@cd apps/api-core && uv run --frozen pytest -q $(call XDIST,2) src/tests

core-test-unit:
	@cd apps/api-core && uv run --frozen pytest -q -m "not db" src/tests

core-format:
	@echo "Formatting api-core code..."
	@cd apps/api-core && uv run --frozen ruff check --fix src/
	@cd apps/api-core && uv run --frozen ruff format src/

core-lint:
	@echo "Linting api-core code..."
	@cd apps/api-core && uv run --frozen ruff check src/

# Model server commands
model-server-install:
	@cd apps/model-server && uv sync --frozen

model-server-test:
	@echo "Running model server tests..."
	@cd apps/model-server && uv run --frozen pytest -q src/tests

model-server-format:
	@cd apps/model-server && uv run --frozen ruff check --fix src/
	@cd apps/model-server && uv run --frozen ruff format src/

model-server-lint:
	@echo "Linting model server code..."
	@cd apps/model-server && uv run --frozen ruff check src/

# PyTorch and CUDA, which the images of the backend and the model server share
gpu-lock:
	@tools/gpu-lock.sh

gpu-lock-check:
	@tools/gpu-lock.sh --check

# MCP server commands
mcp-install:
	@cd apps/mcp-server && uv sync --frozen

mcp-login:
	@cd apps/mcp-server && uv run annotateanu-mcp login

mcp-test:
	@echo "Running MCP server tests..."
	@cd apps/mcp-server && uv run --frozen pytest -q $(call XDIST,4)

mcp-format:
	@cd apps/mcp-server && uv run --frozen ruff check --fix src/
	@cd apps/mcp-server && uv run --frozen ruff format src/

mcp-lint:
	@echo "Linting MCP server code..."
	@cd apps/mcp-server && uv run --frozen ruff check src/
	@cd apps/mcp-server && uv run --frozen ruff format --check src/

# Frontend commands

# Bun installs, lints, checks the types, tests and runs Vite. The version is the one of "packageManager" in apps/web/package.json and of the Docker image.
BUN_MIN := 1.5.0

check-bun:
	@command -v bun >/dev/null 2>&1 || { \
		echo "✗ bun not found. apps/web requires Bun >= $(BUN_MIN): https://bun.com/docs/installation"; exit 1; }
	@if [ "$$(printf '%s\n' $(BUN_MIN) "$$(bun --version)" | sort -V | head -n 1)" != "$(BUN_MIN)" ]; then \
		echo "✗ Bun $$(bun --version) is too old: apps/web requires Bun >= $(BUN_MIN)"; \
		echo "  Fix: bun upgrade"; \
		exit 1; \
	fi

frontend-install: check-bun
	@echo "Installing frontend dependencies..."
	@cd apps/web && bun install --frozen-lockfile
	@echo "✓ Frontend dependencies installed"

frontend-dev: check-bun
	@echo "Starting frontend dev server..."
	@cd apps/web && bun run dev

frontend-build: check-bun
	@echo "Building frontend for production..."
	@cd apps/web && bun run build

frontend-lint: check-bun
	@cd apps/web && bun run lint

frontend-typecheck: check-bun
	@cd apps/web && bun run typecheck

frontend-test: check-bun
	@cd apps/web && bun run test

# Docker commands

docker-up:
	@echo "Starting Docker services (development mode)..."
	$(COMPOSE) --profile dev up -d
	@echo ""
	@echo "✓ Services started:"
	@echo "  Backend API (SAM3): http://localhost:18710"
	@echo "  Backend Docs: http://localhost:18710/docs"
	@echo "  API Core (BYOM): http://localhost:18711"
	@echo "  API Core Docs: http://localhost:18711/docs"
	@echo "  Frontend: http://localhost:18712"
	@echo "  Redis: localhost:6379 (internal)"

# Services that already run are left alone, so this does not free the GPU of a full stack: make docker-down first
docker-up-lite:
	$(COMPOSE) --profile dev up -d postgres redis api-core api-core-worker frontend
	@echo ""
	@echo "✓ Services started, without SAM3 and the model server:"
	@echo "  API Core: http://localhost:18711"
	@echo "  Frontend: http://localhost:18712"
	@echo "  For invented SAM3 results in the browser: make backend-run-mock"

docker-down:
	@echo "Stopping Docker services..."
	$(COMPOSE) --profile dev down

docker-up-prod:
	@echo "Starting Docker services (production mode)..."
	$(COMPOSE) --profile prod up -d
	@echo ""
	@echo "✓ Production services started:"
	@echo "  Backend API (SAM3): http://localhost:18710"
	@echo "  Backend Docs: http://localhost:18710/docs"
	@echo "  API Core (BYOM): http://localhost:18711"
	@echo "  API Core Docs: http://localhost:18711/docs"
	@echo "  Frontend (Production): http://localhost:3000"
	@echo "  Redis: localhost:6379 (internal)"

docker-down-prod:
	@echo "Stopping production services..."
	$(COMPOSE) --profile prod down

docker-up-mcp:
	$(COMPOSE) --profile mcp up -d --build --no-deps mcp-server
	@echo "✓ MCP server: http://localhost:18714/mcp (needs an access token from your Profile page)"

docker-down-mcp:
	$(COMPOSE) --profile mcp rm --stop --force mcp-server

docker-up-solo:
	@echo "Starting Docker services (SOLO mode - minimal)..."
	$(DOCKER_COMPOSE) -f docker/docker-compose.solo.yml up -d
	@echo ""
	@echo "✓ SOLO MODE Services started:"
	@echo "  Backend API: http://localhost:8000"
	@echo "  Frontend: http://localhost:3000"

docker-down-solo:
	@echo "Stopping SOLO mode services..."
	$(DOCKER_COMPOSE) -f docker/docker-compose.solo.yml down

docker-up-team:
	@echo "Starting Docker services (TEAM mode - full stack)..."
	$(DOCKER_COMPOSE) -f docker/docker-compose.team.yml up -d
	@echo ""
	@echo "✓ TEAM MODE Services started:"
	@echo "  Traefik Dashboard: http://localhost:8080"
	@echo "  Frontend: http://localhost"
	@echo "  API Inference (SAM3): http://localhost/api/v1/sam3"
	@echo "  API Core: http://localhost/api/v1"
	@echo "  MinIO Console: http://localhost:9001"
	@echo "  PostgreSQL: localhost:5432"
	@echo "  Redis: localhost:6379"

docker-down-team:
	@echo "Stopping TEAM mode services..."
	$(DOCKER_COMPOSE) -f docker/docker-compose.team.yml down

docker-logs:
ifdef service
	@echo "Viewing logs for $(service)..."
	$(COMPOSE) logs -f $(service)
else
	@echo "Viewing all logs..."
	$(COMPOSE) logs -f
endif

docker-build:
	@echo "Building Docker images..."
	$(COMPOSE) build --parallel

# --renew-anon-volumes matters for `frontend`: docker-compose.yml mounts an
# anonymous volume at /app/node_modules, which survives a plain recreate and would
# otherwise shadow the freshly built node_modules with the previous dependency set.
docker-rebuild:
	@echo "Rebuilding Docker services (build -> down -> up)..."
	@echo "Step 1/3: Building images..."
	@$(COMPOSE) --profile dev build --parallel
	@echo ""
	@echo "Step 2/3: Stopping services..."
	@$(COMPOSE) --profile dev down
	@echo ""
	@echo "Step 3/3: Starting services..."
	@$(COMPOSE) --profile dev up -d --renew-anon-volumes
	@echo ""
	@echo "✓ Services rebuilt and restarted:"
	@echo "  Backend API (SAM3): http://localhost:18710"
	@echo "  Backend Docs: http://localhost:18710/docs"
	@echo "  API Core (BYOM): http://localhost:18711"
	@echo "  API Core Docs: http://localhost:18711/docs"
	@echo "  Frontend: http://localhost:18712"
	@echo "  Redis: localhost:6379 (internal)"

docker-rebuild-prod:
	@echo "Rebuilding production Docker services (build -> down -> up)..."
	@echo "Step 1/3: Building production images..."
	@$(COMPOSE) --profile prod build --parallel
	@echo ""
	@echo "Step 2/3: Stopping services..."
	@$(COMPOSE) --profile prod down
	@echo ""
	@echo "Step 3/3: Starting services..."
	@$(COMPOSE) --profile prod up -d
	@echo ""
	@echo "✓ Production services rebuilt and restarted:"
	@echo "  Backend API (SAM3): http://localhost:18710"
	@echo "  Backend Docs: http://localhost:18710/docs"
	@echo "  API Core (BYOM): http://localhost:18711"
	@echo "  API Core Docs: http://localhost:18711/docs"
	@echo "  Frontend (Production): http://localhost:3000"
	@echo "  Redis: localhost:6379 (internal)"

# Rebuild a single service without cycling the whole stack.
# Usage: make docker-rebuild-service service=frontend
docker-rebuild-service:
ifdef service
	@echo "Rebuilding $(service)..."
	$(COMPOSE) up -d --build --renew-anon-volumes $(service)
	@echo "✓ $(service) rebuilt and restarted"
else
	@echo "Error: Please specify service (e.g., make docker-rebuild-service service=frontend)"
	@exit 1
endif

# Images of AnnotateANU that a rebuild replaced and no container uses. Other projects on this machine, tagged images and volumes stay
docker-clean:
	docker image prune --force --filter label=com.annotateanu.app=true

docker-restart:
ifdef service
	@echo "Restarting $(service) service..."
	$(COMPOSE_ALL) restart $(service)
else
	@echo "Restarting all services..."
	$(COMPOSE_ALL) restart
endif

docker-shell:
ifdef service
	@echo "Opening shell in $(service) container..."
	$(COMPOSE) exec $(service) sh
else
	@echo "Error: Please specify service (e.g., make docker-shell service=backend)"
endif


frontend-clear-cache:
	rm -rf apps/web/node_modules/.vite
	$(COMPOSE_ALL) restart frontend

# Deployments

production-deploy:
	@tools/deployment.py production deploy $(version)

production-rollback:
	@tools/deployment.py production rollback

production-backup:
	@tools/deployment.py production backup --files

production-status:
	@tools/deployment.py production status

dev-deploy:
	@tools/deployment.py dev deploy

dev-refresh:
	@tools/deployment.py dev deploy --copy-from annotateanu-production

dev-status:
	@tools/deployment.py dev status

test-deployment:
	@tools/test-deployment.py
