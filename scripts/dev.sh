#!/usr/bin/env bash
# Arctic v2 local dev runner. No Docker: native mongod, uv and bun.
#
#   scripts/dev.sh dev              mongod + migrate + seed, then both apis, the worker and
#                                   both web apps in the foreground (Ctrl-C stops everything)
#   scripts/dev.sh with-mongo CMD   run CMD with mongod up (started and stopped if needed)
#   scripts/dev.sh seed             migrate + seed
#   scripts/dev.sh reset            wipe the local database dir, then migrate + seed
#
# Every port is overridable, e.g. CONSOLE_WEB_PORT=5194 make dev
# Works with macOS /bin/bash 3.2 (no `wait -n`, no associative arrays).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
API_DIR="$ROOT/api"
WEB_DIR="$ROOT/web"

MONGO_PORT="${MONGO_PORT:-27019}"
MONGO_DBPATH="${MONGO_DBPATH:-$API_DIR/.local/mongo}"
CONTRIBUTOR_API_PORT="${CONTRIBUTOR_API_PORT:-8000}"
CONSOLE_API_PORT="${CONSOLE_API_PORT:-8001}"
CONTRIBUTOR_WEB_PORT="${CONTRIBUTOR_WEB_PORT:-5183}"
CONSOLE_WEB_PORT="${CONSOLE_WEB_PORT:-5184}"
WORKER_KINDS="${WORKER_KINDS:-item_import,media_probe,auto_check,payout_dispatch,event_dispatch}"

# Optional local overrides (never committed; see .gitignore).
if [ -f "$ROOT/.env" ]; then set -a; . "$ROOT/.env"; set +a; fi

export APP_ENV="${APP_ENV:-local}"
export MONGODB_URI="${MONGODB_URI:-mongodb://127.0.0.1:${MONGO_PORT}/?directConnection=true}"
export MONGODB_DB="${MONGODB_DB:-arctic_v2}"
export JWT_SECRET="${JWT_SECRET:-local-dev-only-secret-not-for-prod-0001}"
export LOG_LEVEL="${LOG_LEVEL:-debug}"
export MEDIA_BUCKET="${MEDIA_BUCKET:-local}"
export PYTHONUNBUFFERED=1

STARTED_MONGO_PID=""
PIDS=""

log() { printf '\033[1m[dev]\033[0m %s\n' "$*"; }
die() { printf '\033[31m[dev] %s\033[0m\n' "$*" >&2; exit 1; }

port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

need() { command -v "$1" >/dev/null 2>&1 || die "$1 not found on PATH ($2)"; }

# Prefix every line of a stream with a coloured tag; flush per line.
prefix() {
  awk -v tag="$1" -v color="$2" '{ printf "\033[%sm%-12s\033[0m %s\n", color, tag, $0; fflush() }'
}

module_exists() {
  (cd "$API_DIR" && uv run --frozen python -c \
    "import importlib.util, sys; sys.exit(0 if importlib.util.find_spec('$1') else 1)") 2>/dev/null
}

# ------------------------------------------------------------------ mongo ----
mongo_up() {
  need mongod "brew install mongodb-community@8.2"
  # v2 always runs its own mongod; it never attaches to another project's.
  if port_open "$MONGO_PORT"; then
    if pgrep -f -- "--dbpath $MONGO_DBPATH" >/dev/null 2>&1; then
      log "v2 mongod already running on :$MONGO_PORT (another make dev/test), using it"
    else
      die "port :$MONGO_PORT is busy with something that is not the v2 mongod. Free it (lsof -nP -iTCP:$MONGO_PORT -sTCP:LISTEN) or pick another port: MONGO_PORT=27029 make dev"
    fi
  else
    mkdir -p "$MONGO_DBPATH"
    log "starting mongod :$MONGO_PORT  dbpath=${MONGO_DBPATH#$ROOT/}  log=${MONGO_DBPATH#$ROOT/}.log"
    mongod --replSet rs0 --port "$MONGO_PORT" --bind_ip 127.0.0.1 \
      --dbpath "$MONGO_DBPATH" --logpath "$MONGO_DBPATH.log" --logappend >/dev/null 2>&1 &
    STARTED_MONGO_PID=$!
    local i=0
    until port_open "$MONGO_PORT"; do
      i=$((i + 1))
      kill -0 "$STARTED_MONGO_PID" 2>/dev/null || die "mongod exited; see $MONGO_DBPATH.log"
      [ "$i" -lt 60 ] || die "mongod did not open :$MONGO_PORT in 30s"
      sleep 0.5
    done
  fi
  (cd "$API_DIR" && uv run --frozen python "$ROOT/scripts/mongo_rs_init.py" \
     "$MONGODB_URI" "127.0.0.1:$MONGO_PORT") | prefix mongo 32
}

mongo_down() {
  if [ -n "$STARTED_MONGO_PID" ] && kill -0 "$STARTED_MONGO_PID" 2>/dev/null; then
    log "stopping mongod (pid $STARTED_MONGO_PID)"
    kill -TERM "$STARTED_MONGO_PID" 2>/dev/null || true
    wait "$STARTED_MONGO_PID" 2>/dev/null || true
  fi
  STARTED_MONGO_PID=""
}

# --------------------------------------------------------- migrate / seed ----
migrate_and_seed() {
  if module_exists app.db.migrate; then
    log "migrate (indexes + template catalog)"
    (cd "$API_DIR" && uv run --frozen python -m app.db.migrate) 2>&1 | prefix migrate 35
  else
    log "app.db.migrate not found yet, skipping"
  fi
  if module_exists app.seed; then
    log "seed (demo personas)"
    (cd "$API_DIR" && uv run --frozen python -m app.seed) 2>&1 | prefix seed 35
  else
    log "app.seed not found yet, skipping"
  fi
}

sync_deps() {
  need uv "brew install uv"
  need bun "curl -fsSL https://bun.sh/install | bash"
  log "uv sync (api)"
  (cd "$API_DIR" && uv sync --frozen) 2>&1 | prefix uv 90
  log "bun install (web workspace)"
  (cd "$WEB_DIR" && bun install --frozen-lockfile) 2>&1 | prefix bun 90
}

# -------------------------------------------------------------------- dev ----
start() { # start <tag> <color> <dir> <cmd...>
  local tag=$1 color=$2 dir=$3
  shift 3
  (cd "$dir" && exec "$@") > >(prefix "$tag" "$color") 2>&1 &
  PIDS="$PIDS $!"
}

cleanup() {
  trap - INT TERM EXIT
  echo
  log "stopping..."
  for pid in $PIDS; do kill -TERM "$pid" 2>/dev/null || true; done
  # Give uvicorn / vite a moment for graceful shutdown, then force.
  sleep 2
  for pid in $PIDS; do kill -KILL "$pid" 2>/dev/null || true; done
  { wait $PIDS; } 2>/dev/null || true   # reap quietly (no "Terminated" job noise)
  mongo_down
  log "stopped"
}

cmd_dev() {
  for p in "$CONTRIBUTOR_API_PORT" "$CONSOLE_API_PORT" "$CONTRIBUTOR_WEB_PORT" "$CONSOLE_WEB_PORT"; do
    if port_open "$p"; then
      die "port :$p is busy. Override it, e.g. CONSOLE_WEB_PORT=5194 make dev (vars: CONTRIBUTOR_API_PORT CONSOLE_API_PORT CONTRIBUTOR_WEB_PORT CONSOLE_WEB_PORT)"
    fi
  done
  trap cleanup INT TERM EXIT

  sync_deps
  mongo_up
  migrate_and_seed

  local uvicorn="uv run --frozen uvicorn app.main:app --host 127.0.0.1 --reload --reload-dir app"
  start contrib-api 36 "$API_DIR" env API_SURFACE=contributor \
    CORS_ORIGINS="[\"http://localhost:$CONTRIBUTOR_WEB_PORT\"]" $uvicorn --port "$CONTRIBUTOR_API_PORT"
  start console-api 34 "$API_DIR" env API_SURFACE=console \
    CORS_ORIGINS="[\"http://localhost:$CONSOLE_WEB_PORT\"]" $uvicorn --port "$CONSOLE_API_PORT"
  if module_exists app.worker.__main__; then
    start worker 33 "$API_DIR" uv run --frozen python -m app.worker --kinds "$WORKER_KINDS"
  else
    log "app.worker has no __main__ yet, not starting the worker"
  fi
  # The Vite configs read WEB_PORT and API_URL and proxy /v1 to the api.
  start contrib-web 96 "$WEB_DIR/apps/contributor" env WEB_PORT="$CONTRIBUTOR_WEB_PORT" \
    API_URL="http://127.0.0.1:$CONTRIBUTOR_API_PORT" bun run dev
  start console-web 94 "$WEB_DIR/apps/console" env WEB_PORT="$CONSOLE_WEB_PORT" \
    API_URL="http://127.0.0.1:$CONSOLE_API_PORT" bun run dev

  log "contributor  web http://localhost:$CONTRIBUTOR_WEB_PORT   api http://localhost:$CONTRIBUTOR_API_PORT"
  log "console      web http://localhost:$CONSOLE_WEB_PORT   api http://localhost:$CONSOLE_API_PORT"
  log "mongo        $MONGODB_URI  db=$MONGODB_DB      Ctrl-C stops everything"

  # bash 3.2 has no `wait -n`: poll, and tear everything down if any child dies.
  while :; do
    for pid in $PIDS; do
      if ! kill -0 "$pid" 2>/dev/null; then
        log "a process exited (pid $pid); shutting down the rest"
        exit 1
      fi
    done
    sleep 1
  done
}

cmd_with_mongo() {
  [ $# -gt 0 ] || die "usage: scripts/dev.sh with-mongo CMD..."
  trap mongo_down EXIT
  mongo_up
  "$@"
}

cmd_reset() {
  if port_open "$MONGO_PORT"; then
    die "something is listening on :$MONGO_PORT; stop 'make dev' first"
  fi
  log "removing ${MONGO_DBPATH#$ROOT/}"
  rm -rf "$MONGO_DBPATH" "$MONGO_DBPATH.log"
  trap mongo_down EXIT
  mongo_up
  migrate_and_seed
}

case "${1:-dev}" in
  dev) cmd_dev ;;
  with-mongo) shift; cmd_with_mongo "$@" ;;
  seed) trap mongo_down EXIT; mongo_up; migrate_and_seed ;;
  reset) cmd_reset ;;
  *) die "unknown command: $1 (dev | with-mongo CMD... | seed | reset)" ;;
esac
