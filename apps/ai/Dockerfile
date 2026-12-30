FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.11.20 /uv /bin/uv
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never PATH="/app/.venv/bin:$PATH"

# Dependencies first, so changing our code does not reinstall them.
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev
# The model is also kept apart from our other code, because it is a 133 MB download.
COPY sourcebound_ai/embedding.py sourcebound_ai/__init__.py ./sourcebound_ai/
RUN python -m sourcebound_ai.embedding
COPY sourcebound_ai ./sourcebound_ai

RUN useradd --system app
USER app
EXPOSE 8100
HEALTHCHECK --interval=5s --timeout=3s --start-period=20s --retries=5 \
  CMD ["python", "-c", "import urllib.request as r; r.urlopen('http://127.0.0.1:8100/health', timeout=2)"]
CMD ["uvicorn", "sourcebound_ai.main:app", "--host", "0.0.0.0", "--port", "8100"]
