# Arctic v2

A clean rebuild of the Arctic Engine data-labelling platform: voice and STT, TTS eval, voice cloning, calling QA, video and physical AI, LLM and RL, and vision. Designed for 1 lakh+ active contributors and 10 lakh+ work items.

**This is a new, separate product** for the investor and team pitch. It runs locally and is verified end to end. The live Arctic Engine is never touched by this repo: legacy keeps running, and v2 is an alternative that may replace it later ([cut-over plan](docs/LEGACY_MAPPING.md#4-cut-over-plan-only-if-the-founder-chooses-to-replace-legacy)).

## Layout

```
arctic-v2/
  api/                 FastAPI + pymongo async, one image for both surfaces and all workers
    app/api/contributor   public routes (OTP, explore, funnel, work, earnings)
    app/api/console       staff routes (projects, jobs, builders, data, QC, payouts, people, audit)
    app/services/         business rules and state machines
    app/templates/        template registry (the 13 work types)
    app/db/               indexes.py, migrate.py
    app/worker/           queue runner + handlers
    app/seed.py           demo workspace
  web/                 bun workspace
    apps/contributor      public app   (/login, phone or email OTP)
    apps/console          staff console (/admin/login, email + password)
    packages/ui           Phthalo · Minimal theme, shell, block renderer, HTTP client
    e2e/                  headless browser journey across all roles
  loadtest/            load generator + RESULTS.md
  deploy/              docker, k8s (Kustomize), ArgoCD, CI (design only, not applied)
  scripts/             dev.sh
  docs/                design docs (start at docs/README.md)
```

## Quick start

Needs mongod 8.2, uv and bun. No Docker.

```bash
make dev
```

| Open | URL | Sign in |
|---|---|---|
| Contributor app | http://localhost:5183 | any email or phone, e.g. `sana@gmail.com`; OTP `000000` |
| Console | http://localhost:5184/admin/login | `aditi@arctic.ai`, `rohan@arctic.ai`, `meera@vendor.qc` or `kabir@arctic.ai`; password `arctic-demo-2026` |

| Process | Port | Override |
|---|---|---|
| mongod (own replica set, dbpath `api/.local/mongo`, db `arctic_v2`) | :27019 | `MONGO_PORT` |
| contributor API (`API_SURFACE=contributor`, `/v1`) | :8000 | `CONTRIBUTOR_API_PORT` |
| console API (`API_SURFACE=console`, `/v1`) | :8001 | `CONSOLE_API_PORT` |
| worker (all queue kinds) | – | `WORKER_KINDS` |
| contributor web (Vite, proxies `/v1`) | :5183 | `CONTRIBUTOR_WEB_PORT` |
| console web (Vite, proxies `/v1`) | :5184 | `CONSOLE_WEB_PORT` |

Everything runs in the foreground with prefixed logs; Ctrl-C stops it all. `make dev` migrates and seeds on start. `make reset` wipes and reseeds.

### Test

| Command | Runs |
|---|---|
| `make test` | api pytest against a real local mongod + web typecheck |
| `make lint` | ruff, ruff format, mypy, web typecheck |
| `make e2e` (stack running) | reseed, then `node web/e2e/run.mjs`: the browser journey across all four roles, with screenshots in `web/e2e/shots/` |
| `make loadtest` (stack running) | 200 contributors + 8 QC for 45 s |

### Load test headline ([loadtest/RESULTS.md](loadtest/RESULTS.md))

On one laptop running everything (Mongo, both apis, worker, web and the load generator):

| Claims/s | Submits/s | Double claims | Ledger rows = accepted tasks | Needed at 1-lakh peak |
|---|---|---|---|---|
| **188–209** | **65–98** | **0** | **yes** (927 = 927) | ~55/s |

## Demo personas

| Person | Role | Surface | What to show |
|---|---|---|---|
| Aditi | Admin | console | overview, people, projects, payouts (approve, pay), audit |
| Rohan | Manager | console | new job → template gallery → builders → lifecycle → go-live checklist → import → monitor |
| Meera | QC (external) | console | QC queue by score band, Start reviewing (10 min lease), decide, bulk |
| Kabir | Reviewer (internal) | console | second layer, escalations, assessment reviews |
| Sana | Contributor | contributor | explore → apply (prefilled) → assessment → offer (UPI) → tasks → earnings |
| Arjun | Contributor | contributor | an already active worker: claim, submit, rework loop |

## Docs

| Doc | |
|---|---|
| [docs/README.md](docs/README.md) | Index and 1-minute overview |
| [docs/CONTRACT.md](docs/CONTRACT.md) | Data and API contract (owned by the builders; source of truth) |
| [docs/HLD.md](docs/HLD.md) | High-level design, scale, cost |
| [docs/LLD.md](docs/LLD.md) | Code map, algorithms, errors |
| [docs/DB.md](docs/DB.md) | Database |
| [docs/FLOWS.md](docs/FLOWS.md) | User journeys |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Decisions D1–D37 |
| [docs/AUDIT_FIXES.md](docs/AUDIT_FIXES.md) | 37 live-product issues and their v2 fixes |
| [docs/LEGACY_MAPPING.md](docs/LEGACY_MAPPING.md) | Legacy → v2 and cut-over |
| [docs/QUESTIONS.md](docs/QUESTIONS.md) | Open questions with defaults |
| [deploy/README.md](deploy/README.md) | Deploy design (GKE, ArgoCD, KEDA) |

## Rules

- Local only: no remotes, no pushes.
- 13 collections, fixed. A new work type is a new template, never a new collection.
- Indexes live only in `api/app/db/indexes.py`.
