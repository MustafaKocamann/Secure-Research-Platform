FROM node:24-bookworm-slim AS frontend

WORKDIR /frontend

COPY pyrit_dashboard/frontend/package.json pyrit_dashboard/frontend/package-lock.json ./
RUN npm ci

COPY pyrit_dashboard/frontend/index.html pyrit_dashboard/frontend/research.html pyrit_dashboard/frontend/tsconfig.json pyrit_dashboard/frontend/vite.config.ts ./
COPY pyrit_dashboard/frontend/src ./src
RUN npm run build

FROM python:3.13-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends gcc libpq-dev && rm -rf /var/lib/apt/lists/*

COPY pyproject.toml uv.lock ./
RUN pip install --no-cache-dir uv && uv sync --frozen --no-dev --no-install-project
ENV PATH="/app/.venv/bin:$PATH"

RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('BAAI/bge-m3')"

ENV HF_HUB_OFFLINE=1

COPY app/ ./app/
COPY --from=frontend /frontend/dist ./pyrit_dashboard/frontend/dist

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
