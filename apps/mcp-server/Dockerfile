FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.13.16 /uv /bin/

WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_PYTHON_DOWNLOADS=never PATH="/app/.venv/bin:$PATH"

COPY pyproject.toml uv.lock README.md ./
RUN uv sync --frozen --no-dev --no-cache --no-install-project
COPY src/annotateanu_mcp ./src/annotateanu_mcp
RUN uv sync --frozen --no-dev --no-cache --no-editable

RUN useradd --create-home --uid 1000 mcp
USER mcp

EXPOSE 18714
CMD ["annotateanu-mcp", "http"]
