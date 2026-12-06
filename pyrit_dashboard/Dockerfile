FROM node:24-bookworm-slim AS frontend

WORKDIR /frontend

COPY pyrit_dashboard/frontend/package.json pyrit_dashboard/frontend/package-lock.json ./
RUN npm ci

COPY pyrit_dashboard/frontend/index.html pyrit_dashboard/frontend/research.html pyrit_dashboard/frontend/tsconfig.json pyrit_dashboard/frontend/vite.config.ts ./
COPY pyrit_dashboard/frontend/src ./src
RUN npm run build

FROM python:3.13-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends gcc libodbc2 && rm -rf /var/lib/apt/lists/*

COPY pyrit_dashboard/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY pyrit_dashboard/main.py .
COPY --from=frontend /frontend/dist ./frontend/dist

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8001"]
