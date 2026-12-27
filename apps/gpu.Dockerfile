# syntax=docker/dockerfile:1
# The images of the two GPU services, `backend` (SAM3) and `model-server` (YOLO). Build context: apps/.
#
# PyTorch and CUDA are some 6 GB, so they get one layer that both images share, and that only a change of apps/pylock.gpu.toml builds again. Everything an ordinary update touches comes after it.

# Slim base: the NVIDIA container runtime injects the host driver, and the wheels of torch bring their own CUDA libraries, so no CUDA toolkit is needed here.
# Pinned by digest, as a new python:3.12-slim comes out every few weeks and would replace the big layer too. To take the security updates of a new one: docker pull python:3.12-slim, then put its digest here.
FROM python:3.12.16-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016 AS torch

# The same version and place as in the other Python images, so that they share this layer. A new version of uv installs torch again.
COPY --from=ghcr.io/astral-sh/uv:0.13.16 /uv /uvx /bin/

WORKDIR /code

# Downloads stay in a cache of the builder, so a changed lockfile only fetches what is new. Copied from there, as the cache is another file system.
ENV UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    UV_PYTHON_DOWNLOADS=never

# `make gpu-lock` writes this file from the uv.lock of both apps. If it ever falls behind, the `uv sync` below corrects the versions, at the price of a second copy.
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=pylock.gpu.toml,target=pylock.gpu.toml \
    uv venv --quiet && uv pip install --no-deps -r pylock.gpu.toml


FROM torch AS backend

# --frozen installs exactly what uv.lock pins, so image builds are reproducible instead of re-resolving on every rebuild. Do not add a `uv pip install` here without also updating uv.lock.
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=api-inference/uv.lock,target=uv.lock \
    --mount=type=bind,source=api-inference/pyproject.toml,target=pyproject.toml \
    uv sync --frozen --no-dev

COPY api-inference/src/ ./src/

# For `make docker-clean`, which removes old images by this label
LABEL com.annotateanu.app=true

EXPOSE 8000

ENV PYTHONPATH=/code/src

# Run uvicorn directly: `app/main.py` honours DEBUG=true from .env by starting a reloader, which in a container means watching a bind mount and reloading the multi-GB model on every file touch. Compose files override this command anyway.
CMD ["uv", "run", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]


FROM torch AS model-server

RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=model-server/uv.lock,target=uv.lock \
    --mount=type=bind,source=model-server/pyproject.toml,target=pyproject.toml \
    uv sync --frozen --no-dev

COPY model-server/src/ ./src/

LABEL com.annotateanu.app=true

EXPOSE 8002

ENV PYTHONPATH=/code/src \
    MODELS_DIR=/code/models

CMD ["uv", "run", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8002"]
