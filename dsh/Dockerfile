# Public documentation and a hash-verified plugin mirror, reproducible from source.
FROM python:3.13-slim AS documentation
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY documentation/ /app/documentation/
COPY plugins/ /app/plugins/
COPY scripts/build_documentation.py scripts/mirror_gis_plugins.py /app/scripts/
COPY frontend/public/brand/ /app/frontend/public/brand/
RUN python scripts/mirror_gis_plugins.py
RUN uv run --no-project --with-requirements documentation/requirements.txt python scripts/build_documentation.py

# 前端构建产物由后端同源托管，因此在同一镜像内完成构建
FROM node:22-alpine AS frontend
WORKDIR /build
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
COPY --from=documentation /app/frontend/public/manual /build/public/manual
COPY --from=documentation /app/frontend/public/plugins /build/public/plugins
RUN npm run build

# Build the same native UI used locally, including the pinned host adapter.
FROM rust:1.100-slim AS rustgis
RUN apt-get update && apt-get install -y --no-install-recommends python3 git ca-certificates pkg-config libssl-dev clang && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY patches/rustgis-host.patch patches/rustgis-harness.patch patches/rustgis-render-qa.patch patches/rustgis-file-import.patch patches/rustgis-layout-picking.patch patches/rustgis-legend-box.patch /app/patches/
COPY frontend/public/brand/ /app/frontend/public/brand/
COPY vendor/rustgis-zh/ /app/vendor/rustgis-zh/
COPY scripts/build_rustgis_web.py /app/scripts/build_rustgis_web.py
RUN python3 /app/scripts/build_rustgis_web.py

FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

RUN apt-get update \
    && apt-get install -y --no-install-recommends fonts-wqy-microhei \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/backend
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy PYTHONPATH=/app/backend

COPY --from=rustgis /app/.data/rustgis-native/web-host /app/.data/rustgis-native/web-host
COPY --from=rustgis /app/patches/ /app/patches/

COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev

COPY backend/ ./
COPY --from=frontend /build/dist /app/frontend/dist

ENV PATH="/app/backend/.venv/bin:$PATH"
EXPOSE 7302
