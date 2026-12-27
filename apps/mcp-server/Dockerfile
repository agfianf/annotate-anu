# syntax=docker/dockerfile:1
FROM python:3.12-slim

# Right after the base and the same in every Python image, so that they share this layer
COPY --from=ghcr.io/astral-sh/uv:0.13.16 /uv /uvx /bin/

WORKDIR /app
ENV UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1 UV_PYTHON_DOWNLOADS=never PATH="/app/.venv/bin:$PATH"

COPY pyproject.toml uv.lock README.md ./
# Downloads stay in a cache of the builder, so a changed lockfile only fetches what is new
RUN --mount=type=cache,target=/root/.cache/uv uv sync --frozen --no-dev --no-install-project
COPY src/annotateanu_mcp ./src/annotateanu_mcp
RUN --mount=type=cache,target=/root/.cache/uv uv sync --frozen --no-dev --no-editable

RUN useradd --create-home --uid 1000 mcp
USER mcp

# For `make docker-clean`, which removes old images by this label
LABEL com.annotateanu.app=true

EXPOSE 18714
CMD ["annotateanu-mcp", "http"]
