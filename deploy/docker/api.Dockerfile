# syntax=docker/dockerfile:1.7
#
# Arctic v2 API image. The same image runs the api, both worker Deployments
# and the migrate Job; only the command differs.
#
# Build from the REPO ROOT (the context is shared with web.Dockerfile):
#   docker build -f deploy/docker/api.Dockerfile -t api:dev .
# BuildKit picks up deploy/docker/api.Dockerfile.dockerignore automatically.
#
# Pin UV_VERSION / PYTHON_IMAGE to digests once the first CI build is green.

ARG UV_VERSION=0.11
ARG PYTHON_IMAGE=python:3.14-slim-trixie

FROM ghcr.io/astral-sh/uv:${UV_VERSION} AS uv

# ---------------------------------------------------------------- build ----
FROM ${PYTHON_IMAGE} AS build
COPY --from=uv /uv /uvx /bin/

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/app/.venv

WORKDIR /app

# 1) Dependencies only: this layer is reused until uv.lock / pyproject change.
RUN --mount=type=cache,target=/root/.cache/uv \
    --mount=type=bind,source=api/uv.lock,target=uv.lock \
    --mount=type=bind,source=api/pyproject.toml,target=pyproject.toml \
    uv sync --frozen --no-dev --no-install-project

# 2) Source. arctic-api has no [build-system], so it is a "virtual" project:
#    the code is imported from /app (cwd), not installed into the venv.
COPY api/ /app/
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev \
 && python -m compileall -q /app/app

# -------------------------------------------------------------- runtime ----
FROM ${PYTHON_IMAGE} AS runtime

# Fixed numeric uid/gid so k8s runAsUser/runAsNonRoot can be verified.
RUN groupadd --system --gid 10001 app \
 && useradd --system --uid 10001 --gid app --no-create-home --shell /usr/sbin/nologin app

# Owned by root and read-only for the app user: the container never writes
# into /app, so readOnlyRootFilesystem works (only /tmp is an emptyDir).
COPY --from=build /app /app

ENV PATH=/app/.venv/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONFAULTHANDLER=1

WORKDIR /app
USER 10001:10001
EXPOSE 8000

# Workers / migrate override the command in their k8s manifests.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", \
     "--proxy-headers", "--forwarded-allow-ips", "*", \
     "--timeout-graceful-shutdown", "25", "--no-server-header"]
