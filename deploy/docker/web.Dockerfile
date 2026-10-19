# syntax=docker/dockerfile:1.7
#
# Arctic v2 web apps: a static Vite build served by unprivileged nginx on :8080.
# One Dockerfile, two images, chosen by APP:
#   docker build -f deploy/docker/web.Dockerfile --build-arg APP=contributor -t contributor-web:dev .
#   docker build -f deploy/docker/web.Dockerfile --build-arg APP=console     -t console-web:dev .
# Build from the REPO ROOT (nginx.conf lives under deploy/).
#
# web/ is a bun workspace (apps/contributor, apps/console, packages/ui). The
# image is environment-agnostic: the SPA calls `/v1` same-origin (the Ingress
# routes <host>/v1 to the matching api), and optional per-env settings are read
# at runtime from /config.json, mounted from a ConfigMap.

ARG BUN_IMAGE=oven/bun:1.3-slim
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.29-alpine

# ---------------------------------------------------------------- build ----
FROM ${BUN_IMAGE} AS build
ARG APP
RUN test "$APP" = contributor || test "$APP" = console \
 || (echo "build-arg APP must be contributor or console" >&2; exit 1)
WORKDIR /web

# A frozen install needs every workspace member's package.json, so copy the
# manifests first (cached layer), then the sources.
COPY web/package.json web/bun.lock ./
COPY web/apps/contributor/package.json apps/contributor/
COPY web/apps/console/package.json     apps/console/
COPY web/packages/ui/package.json      packages/ui/
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile

COPY web/ ./
# Path filter = the same command the Makefile uses (`bun run --filter ./apps/<app> build`).
RUN bun run --filter "./apps/${APP}" build \
 && test -f "apps/${APP}/dist/index.html"

# -------------------------------------------------------------- runtime ----
FROM ${NGINX_IMAGE} AS runtime
ARG APP

# Replaces the whole main config (the image's conf.d/default.conf is not
# included by ours, so it is inert).
COPY deploy/docker/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /web/apps/${APP}/dist /usr/share/nginx/html

LABEL org.opencontainers.image.title="arctic-v2-${APP}-web"

# nginx-unprivileged already runs as uid 101; restated for clarity.
USER 101
EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
