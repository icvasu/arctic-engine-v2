# Arctic v2: local developer entrypoints. No Docker needed: native mongod (8.2),
# uv and bun. Ports are overridable, e.g.  CONSOLE_WEB_PORT=5194 make dev
#
#   make dev     mongod :27019 + migrate + seed, then contributor api :8000,
#                console api :8001, worker, contributor web :5183, console web :5184
#                (foreground, prefixed logs, Ctrl-C stops everything)
#   make test    api pytest (against a local mongod) + web typecheck
#   make lint    ruff + mypy + web typecheck (+ web lint if defined)
#   make build   production web builds + api byte-compile (images are built in CI)
#   make seed    migrate + seed the local database
#   make reset   wipe the local database, then migrate + seed
#   make e2e     (stack running) reseed, then the browser journey across all four roles
#   make loadtest (stack running) 200 contributors + 8 QC for 45 s; see loadtest/RESULTS.md

SHELL := /bin/bash
.DEFAULT_GOAL := help

DEV := ./scripts/dev.sh
TEST_DB ?= arctic_v2_test

.PHONY: help dev test test-api test-web lint lint-api lint-web build seed reset deps e2e loadtest

help:
	@sed -n '1,14p' Makefile | sed 's/^# \{0,1\}//'

deps:
	cd api && uv sync --frozen
	cd web && bun install --frozen-lockfile

dev:
	@$(DEV) dev

test: test-api test-web

test-api:
	cd api && uv sync --frozen
	MONGODB_DB=$(TEST_DB) MONGO_DB=$(TEST_DB) APP_ENV=test \
	  $(DEV) with-mongo bash -c 'cd api && uv run --frozen pytest -q'

test-web:
	cd web && bun install --frozen-lockfile && bun run typecheck

lint: lint-api lint-web

lint-api:
	cd api && uv sync --frozen && uv run --frozen ruff check . && uv run --frozen ruff format --check . && uv run --frozen mypy app

lint-web:
	cd web && bun install --frozen-lockfile && bun run typecheck
	@if grep -q '"lint"' web/package.json; then cd web && bun run lint; fi

build:
	cd web && bun install --frozen-lockfile
	cd web && bun run --filter ./apps/contributor build
	cd web && bun run --filter ./apps/console build
	cd api && uv sync --frozen && uv run --frozen python -m compileall -q app
	@echo "web/apps/contributor/dist and web/apps/console/dist are ready"

seed:
	@$(DEV) seed

reset:
	@$(DEV) reset

e2e:
	cd api && uv run --frozen python -m app.seed --reset
	cd web && node e2e/run.mjs
	cd api && uv run --frozen python -m app.seed --reset

loadtest:
	uv run --no-project --with httpx python loadtest/run.py --users 200 --reviewers 8 --items 3000 --seconds 45
	cd api && uv run --frozen python -m app.seed --reset
