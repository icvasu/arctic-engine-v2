# Arctic v2 API

FastAPI + MongoDB backend for Arctic v2. One codebase serves two separately deployable surfaces:

- **contributor**: the public app (explore, OTP sign-in, apply/assessment/offer, claim/draft/submit, earnings, profile)
- **console**: the internal app (projects, jobs, form builders, data, QC, payouts, people, audit)

`../docs/CONTRACT.md` is the source of truth for collections, indexes, state machines and routes.

## Run it locally

Requirements: Python 3.14, [uv](https://docs.astral.sh/uv/), `mongod` 8.x on your PATH.

```bash
cd api
uv sync
cp .env.example .env                      # optional; the defaults already point at the local mongod below

# 1. v2's own MongoDB on port 27019, as a single-node replica set (submit and QC decide use transactions).
#    Never use 27018: another project's database runs there.
mkdir -p .local/mongo
mongod --replSet rs0 --dbpath .local/mongo --port 27019 --bind_ip 127.0.0.1 --logpath .local/mongod.log &
mongosh --port 27019 --quiet --eval 'try { rs.status() } catch (e) { rs.initiate({_id: "rs0", members: [{_id: 0, host: "127.0.0.1:27019"}]}) }'   # first time only

# 2. Indexes + template registry, then demo data
uv run python -m app.db.migrate
uv run python -m app.seed --reset         # without --reset it refuses to touch a seeded DB

# 3a. Both surfaces in one process (local dev only): contributor at /v1, console at /console/v1
uv run uvicorn app.main:app --port 8000 --reload

# 3b. ...or each surface as its own process, the way they are deployed
API_SURFACE=contributor uv run uvicorn app.main:app --port 8000
API_SURFACE=console     uv run uvicorn app.main:app --port 8001

# 4. Background worker (all kinds by default; --once exits when the queue is empty)
uv run python -m app.worker
uv run python -m app.worker --kinds payout_dispatch,auto_check --once
```

OpenAPI docs: `http://localhost:8000/docs` (and `:8001/docs` in split mode).

### Demo sign-in (local seed only)

| Who | Surface | How |
|---|---|---|
| Aditi Rao (admin), Rohan Mehta (manager), Meera Iyer (qc), Kabir Shah (reviewer) | console | `POST /v1/auth/login` with `aditi@arctic.ai` / `rohan@arctic.ai` / `meera@vendor.qc` / `kabir@arctic.ai`, password **`arctic-demo-2026`** |
| Sana Qureshi, Arjun Nair (contributors) | contributor | `POST /v1/auth/otp/request {"email": "sana@gmail.com"}` then `/v1/auth/otp/verify` with code **`000000`** |
| anyone | both | `POST /v1/auth/dev-login {"email": …}` (only when `APP_ENV=local`) |

The seed has 5 explorable live jobs (voice ×2, physical AI, LLM, vision), a draft egocentric job, one live job in a test project (hidden from explore), Arjun's task waiting in QC and two older ledger rows.

### Configuration

All settings live in `app/config.py` (the only place that reads the environment):

| Env var | Default | Notes |
|---|---|---|
| `APP_ENV` | `local` | `local` / `test` / `staging` / `prod`. Dev-login and the fixed OTP exist only in `local`. |
| `API_SURFACE` | `all` | `contributor` / `console` / `all` (`all` is refused outside local/test) |
| `MONGODB_URI` | `mongodb://localhost:27019/?directConnection=true` | |
| `MONGODB_DB` | `arctic_v2` | |
| `JWT_SECRET` | dev value | must be set outside local |
| `JWT_TTL_MINUTES` | `720` | |
| `CORS_ORIGINS` | `:5183`, `:5184`, `:5173` on localhost | JSON list or comma list |
| `LOG_LEVEL` | `INFO` | |
| `MEDIA_BUCKET` | unset | optional object storage; unset locally (media is served from disk) |

### Checks

```bash
uv run ruff check        # lint
uv run mypy app          # strict typing
uv run pytest -q         # starts its own throwaway single-node replica set on a free port; needs `mongod` on PATH
```

## Layout

```
app/
  main.py          create_app(surface): lifespan (Mongo), request-id + JSON access log, problem+json errors, CORS, routers; `app` for uvicorn
  config.py        Settings (only place env is read)
  logging.py       JSON log lines carrying the request id
  errors.py        AppError hierarchy → RFC 7807
  ids.py           new_id("job") → "job_<ulid>"
  auth.py          JWT per audience, passwords (argon2), current-user deps, require(*roles), project/job access
  db/
    client.py      connect(), get_db(), Db/Doc types
    collections.py the 13 collection names
    indexes.py     every index (CONTRACT §4)
    migrate.py     python -m app.db.migrate: indexes + template registry upsert
    pages.py       cursor pagination and `q` search
  templates/registry.py   TEMPLATES (catalog), BASIC/GRADABLE/DISPLAY blocks, block defaults
  domain/          pydantic models per area: users, projects, jobs, forms, work, reviews, ledger, events, queue, languages
  services/        business rules, one module per area; every mutation emits an event
    transitions.py the compare-and-set helper every state machine uses
    users, projects, jobs, forms, items, funnel, work, qc, ledger, events, queue, grading
  api/
    common.py      routes both surfaces share (meta, me, dev-login)
    contributor/   auth (OTP), explore, me, funnel, work
    console/       auth (password), overview, users, projects, jobs, qc, ledger, events
  worker/          __main__ (CLI), runner (lease / backoff / dead), handlers/ one file per queue kind
  seed.py          python -m app.seed [--reset]
tests/             pytest against a real mongod
```

Rules of the road: routers stay thin (parse, check access, call a service, shape the response); services take the `db` handle explicitly; each state machine is one `transition_*` function with an explicit table; money is integer paise and every total is a ledger aggregation.

## Adding a new template

Add one dict to `TEMPLATES` in `app/templates/registry.py` (key, version, name, category, description, `blocks`, `qc_views`, metric, exports, `item_fields`) and run `uv run python -m app.db.migrate`. That's all on the backend: jobs can now select it, the builder palette and server-side block validation pick up its blocks, imports are validated against its `item_fields`, and new jobs' QC views include its `qc_views`.

If it needs a block type that doesn't exist yet, also add the type's defaults to `BLOCK_DEFAULTS` (and to `GRADABLE_BLOCKS` plus a rule in `services/grading.py` if it can be auto-graded), then add its renderer in `web/`. To change an existing template, bump its `version`: it becomes a new row, and jobs that use the old version keep it.

## Debugging

- **Request id.** Every response has `X-Request-Id` (you can send your own), and every error body includes `request_id`. Each request writes one JSON access-log line, and any log line written during it carries the same id:
  `{"logger": "app.http", "msg": "request", "request_id": "req_01M5…", "method": "POST", "path": "/v1/ledger/pay", "status": 200, "duration_ms": 2.4}`
  Grep the logs for the id to get everything that happened in that request, including the stack trace of a 500.
- **Events trail per ref.** Every mutation writes an `events` row with actor, ref and job. `GET /v1/events?ref_id=<attempt|item|job|ledger id>` on the console returns the history newest first, with actor names. Example for one task: `attempt.draft_saved → task.submitted → review.accept (qc) → review.accept (reviewer)`. Ledger rows have their own trail (`ledger.created`, `ledger.pay_requested`, `ledger.paid`). In mongosh: `db.events.find({"ref.id": "<id>"}).sort({created_at: 1})`.
- **Queue and dead letters.** Jobs that keep failing back off exponentially and end as `dead` with `last_error`:
  `db.queue.find({status: "dead"}).sort({updated_at: -1})`. To retry one after fixing the cause:
  `db.queue.updateOne({_id: "<id>"}, {$set: {status: "pending", run_after: new Date(), attempts: 0}})`.
  Jobs stuck `leased` with an old `lease_until` are picked up automatically by the next worker.
- **State errors.** An illegal move returns 409 naming the current state and the target (for example `work_items itm_… is 'accepted'; cannot move to 'rework'`). Stale `rev` on `PATCH /jobs/{id}` or `PATCH /projects/{id}` returns 409 with `current_rev`.
