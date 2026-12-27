# syntax=docker/dockerfile:1
FROM python:3.12-slim

# Right after the base and the same in every Python image, so that they share this layer
COPY --from=ghcr.io/astral-sh/uv:0.13.16 /uv /uvx /bin/

WORKDIR /app

# Downloads stay in a cache of the builder, so a changed lockfile only fetches what is new. Copied from there, as the cache is another file system.
ENV UV_LINK_MODE=copy
ENV UV_COMPILE_BYTECODE=1
ENV UV_PYTHON_DOWNLOADS=never

# --frozen installs exactly what uv.lock pins
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=uv.lock,target=uv.lock \
    --mount=type=bind,source=pyproject.toml,target=pyproject.toml \
    uv sync --frozen --no-dev

# Copy application code
COPY ./src /app/src

# Set environment variables
ENV PYTHONPATH=/app/src

# Expose port
EXPOSE 8001

# For `make docker-clean`, which removes old images by this label
LABEL com.annotateanu.app=true

# Command to run the application
CMD ["uv", "run", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001"]
