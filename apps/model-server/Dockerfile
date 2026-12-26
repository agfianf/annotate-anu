# syntax=docker/dockerfile:1
# Slim base: the NVIDIA container runtime injects the host driver, and torch's
# pip wheels bundle their own CUDA runtime, so no CUDA toolkit is needed here.
FROM python:3.12-slim

WORKDIR /code

RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:0.13.15 /uv /uvx /bin/

# Downloads stay in a cache of the builder, so a changed lockfile only fetches what is new. Copied from there, as the cache is another file system.
ENV UV_LINK_MODE=copy
ENV UV_COMPILE_BYTECODE=1
ENV UV_PYTHON_DOWNLOADS=never

# --frozen installs exactly what uv.lock pins, so image builds are reproducible
# instead of re-resolving (and silently drifting) on every rebuild.
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=uv.lock,target=uv.lock \
    --mount=type=bind,source=pyproject.toml,target=pyproject.toml \
    uv sync --frozen --no-dev

COPY src/ ./src/

EXPOSE 8002

ENV PYTHONPATH=/code/src
ENV MODELS_DIR=/code/models

CMD ["uv", "run", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8002"]
