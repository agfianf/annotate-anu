# syntax=docker/dockerfile:1
# Slim base: the NVIDIA container runtime injects the host driver, and torch's pip wheels bundle their own CUDA runtime (nvidia-*-cu12), so no CUDA toolkit is needed here.
# torch is pinned to <2.11 in pyproject.toml because 2.11+ default wheels are CUDA 13 and need an NVIDIA driver >= 580.65. Keep that cap consistent with the host driver.
FROM python:3.12-slim

WORKDIR /code

# Shared libraries opencv-python-headless loads at import.
RUN apt-get update && apt-get install -y --no-install-recommends \
    libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:0.13.15 /uv /uvx /bin/

# Downloads stay in a cache of the builder, so a changed lockfile only fetches what is new. Copied from there, as the cache is another file system.
ENV UV_LINK_MODE=copy
ENV UV_COMPILE_BYTECODE=1
ENV UV_PYTHON_DOWNLOADS=never

# --frozen installs exactly what uv.lock pins, so image builds are reproducible instead of re-resolving on every rebuild. Do not add a `uv pip install` here without also updating uv.lock.
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=uv.lock,target=uv.lock \
    --mount=type=bind,source=pyproject.toml,target=pyproject.toml \
    uv sync --frozen --no-dev

COPY src/ ./src/

EXPOSE 8000

ENV PYTHONPATH=/code/src

# Run uvicorn directly: `app/main.py` honours DEBUG=true from .env by starting a reloader, which in a container means watching a bind mount and reloading the multi-GB model on every file touch. Compose files override this command anyway.
CMD ["uv", "run", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
