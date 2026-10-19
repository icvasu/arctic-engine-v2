# Arctic v2: High-level design

> Contract: [CONTRACT.md](CONTRACT.md). Decisions: [DECISIONS.md](DECISIONS.md). Low-level detail: [LLD.md](LLD.md). Deploy files: [`deploy/README.md`](../deploy/README.md). Measured load: [`loadtest/RESULTS.md`](../loadtest/RESULTS.md).

> **Status:** Arctic v2 is a new, separate product built for the investor and team pitch. It runs locally and is verified end to end. The live Arctic Engine is never touched; it keeps running, and v2 may replace it later ([LEGACY_MAPPING](LEGACY_MAPPING.md)). Anything marked **proposed** is designed but not built.

## 1. System context: two surfaces, one core

```mermaid
flowchart LR
    subgraph People
        CT["Contributors<br/>1 lakh+, public internet"]
        STAFF["Console users<br/>Admin, Manager, QC, Reviewer"]
    end

    subgraph Contributor["Contributor surface (public)"]
        CW["contributor-web<br/>static SPA, Cloud CDN"]
        CAPI["contributor-api<br/>API_SURFACE=contributor<br/>aud=contributor, OTP"]
    end

    subgraph Console["Console surface (internal)"]
        IAP["IAP + Cloud Armor allowlist"]
        SW["console-web<br/>static SPA"]
        SAPI["console-api<br/>API_SURFACE=console<br/>aud=console, email + password"]
    end

    subgraph Core["Shared core (GKE Autopilot, asia-south1)"]
        WL["worker-light<br/>auto_check, payout_dispatch,<br/>event_dispatch (KEDA 1-10)"]
        WM["worker-media<br/>item_import, media_probe<br/>(Spot, KEDA 0-20)"]
        MIG["migrate Job<br/>ArgoCD PreSync"]
    end

    subgraph Data
        DB[("MongoDB Atlas<br/>13 collections")]
        GCS[("GCS + CDN media<br/>(proposed; disk locally)")]
    end

    subgraph External["External (stubs today)"]
        PAY["Payout provider<br/>(stub)"]
        NOTIF["OTP and notification delivery<br/>(proposed)"]
    end

    CT --> CW --> CAPI
    STAFF --> IAP --> SW --> SAPI
    CAPI & SAPI --> DB
    WL & WM --> DB
    WM --> GCS
    CT -. "media" .-> GCS
    WL --> PAY
    WL -. "event_dispatch" .-> NOTIF
    MIG --> DB
```

| | Contributor surface | Console surface |
|---|---|---|
| Users | 1 lakh+ contributors, public internet | internal team + contractors: Admin, Manager, QC, Reviewer |
| Web | `web/apps/contributor` (local :5183) | `web/apps/console` (local :5184) |
| API | `API_SURFACE=contributor`, served at `/v1` (local :8000) | `API_SURFACE=console`, served at `/v1` (local :8001) |
| Login | `/login`: phone or email OTP → JWT `aud=contributor`. First login creates the user and records `source`. | `/admin/login`: email + password (argon2) → JWT `aud=console` |
| Network (deploy) | public GCLB, Cloud Armor rate limit + WAF, Cloud CDN on web | own GCLB, IAP + Cloud Armor IP allowlist. The api still checks its own JWT; reading IAP identity is **proposed**. |
| Scale (deploy) | contributor-api HPA 3–60 on CPU and RPS | console-api HPA 2–6 |
| Isolation | console routes are not mounted, so they cannot be reached | the public never reaches these hosts |

`API_SURFACE=all` (local and test only) serves the contributor surface at `/v1` and the console at `/console/v1` in one process. The config refuses `all` in staging or prod. `make dev` runs the two surfaces as two processes, like production.

## 2. Components

| Component | Does | Runs as | Why this shape |
|---|---|---|---|
| **contributor-web** | Explore → job panel → application → assessment → tasks → submissions → earnings → profile | nginx image + Cloud CDN | Fast first paint on cheap phones |
| **console-web** | Staff sidebar: overview, projects, jobs (8 tabs), QC, payouts, people, audit | nginx image behind IAP | Internal only |
| **packages/ui** | Phthalo · Minimal tokens, shell, `BlockField` renderer, catalog, HTTP client, types | bun workspace package | One look and one renderer for both apps (D14, D18) |
| **contributor-api** | Contributor routes ([CONTRACT §7](CONTRACT.md)) | FastAPI + pymongo native async, `API_SURFACE=contributor` | Hot path scales alone (D17) |
| **console-api** | Staff routes ([CONTRACT §7](CONTRACT.md)) | same image, `API_SURFACE=console` | Small, private, changes often |
| **worker-light** | `auto_check`, `payout_dispatch`, `event_dispatch` | same image, `python -m app.worker --kinds …`; KEDA on queue counts | Small CPU, always on |
| **worker-media** | `item_import`, `media_probe` | same image, Spot nodes, KEDA 0–20 | Bursty; scales to zero |
| **migrate** | `python -m app.db.migrate`: every index + upsert of the template registry | ArgoCD PreSync Job | Indexes never built by requests (D12) |
| **MongoDB** | 13 collections, the only source of truth | Atlas (M30 → M50, shard later); locally mongod 8.2 single-node replica set on :27019 | Team knows it; flexible payloads (D16) |
| **Media** | Audio, video, images | locally served from disk (`MEDIA_BUCKET` unset); GCS + V4 signed URLs + CDN is **proposed** | Media never flows through the api (D13) |
| **Payout provider** | UPI transfer per ledger row | stub in `payout_dispatch` (fails the row if no UPI id); real provider **proposed** | Idempotent by `ledger._id` |
| **OTP / notifications** | Deliver OTP codes and event notices | **proposed**. Locally the OTP is `000000`; `event_dispatch` logs events and marks them dispatched. | Async; never blocks a request |

## 3. Request paths (sync)

| Path | Endpoint | DB work | Target p99 (prod) |
|---|---|---|---|
| Claim next item | `POST /v1/jobs/{id}/claim` | in-flight check + daily-cap reserve on enrollment + one `findOneAndUpdate` on `work_items` | **< 150 ms** |
| Open item | `GET /v1/items/{id}` | item + pinned form version + my draft + last feedback | < 200 ms |
| Autosave draft | `PUT /v1/items/{id}/draft` | one upsert on `attempts` (one open draft per user, job and kind) | < 150 ms |
| Submit | `POST /v1/items/{id}/submit` | item CAS, attempt CAS, maybe ledger insert, event, maybe `auto_check` enqueue | **< 250 ms** |
| QC queue | `GET /v1/qc/queue` | one `$facet` over the partial QC index: rows + stats | < 300 ms |
| QC next | `POST /v1/qc/next` | one `findOneAndUpdate` setting `attempts.review_lease` (10 min) | < 150 ms |
| QC decide | `POST /v1/attempts/{id}/reviews` | attempt CAS on `stage`, review insert, item move, maybe ledger, event | < 300 ms |
| QC bulk | `POST /v1/qc/bulk` | up to 200 decisions, one at a time | < 5 s |
| Explore | `GET /v1/explore` | live, non-test jobs + counts computed on read | < 200 ms |

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant A as contributor-api
    participant M as Mongo
    B->>A: POST /v1/jobs/{id}/claim
    A->>M: in-flight item? else reserve daily slot
    A->>M: findOneAndUpdate work_items (index job_id, state, seq)
    M-->>A: item (in_progress, lease_until)
    A-->>B: item
    loop debounced autosave (about 0.8 s after a change)
        B->>A: PUT /v1/items/{id}/draft
    end
    B->>A: POST /v1/items/{id}/submit
    A->>M: item CAS, attempt submitted, ledger if not sampled, event, auto_check if gold
    A-->>B: attempt + expected_review_minutes (p50 of reviews.wait_s)
```

## 4. Async paths

```mermaid
flowchart LR
    SVC["service write"] -->|"emit"| EV[("events<br/>dispatched=false")]
    SVC -->|"enqueue (unique idempotency_key)"| Q[("queue<br/>pending")]
    Q -->|"lease: findOneAndUpdate"| W["worker<br/>(polls, 1 s idle sleep)"]
    W -->|"done (TTL 7 days)"| Q
    W -->|"fail: backoff with jitter"| Q
    Q -->|"attempts reach max"| DLQ["status dead<br/>(kept)"]
    EV -->|"event_dispatch every 10 s"| OUT["deliver (stub: log)<br/>mark dispatched"]
    KEDA["KEDA"] -. "count pending per kind" .-> Q
```

| Kind | Trigger | Pool (deploy) | Notes |
|---|---|---|---|
| `item_import` | import with `manifest_url` | worker-media | Streams JSONL, 1000 rows per batch, validates `item_fields` |
| `media_probe` | item with a media url | worker-media | WAV on disk measured; anything else marked `probed: false` (wider probing **proposed**) |
| `auto_check` | submit on a gold item when `qc.auto_checks` | worker-light | Grades against `gold_answers`; trust EWMA (weight 0.2), once per attempt |
| `payout_dispatch` | `POST /v1/ledger/pay` | worker-light | Stub provider; no UPI id → row `failed` |
| `event_dispatch` | one job per 10 s bucket | worker-light | Stub delivery; HMAC-signed webhooks **proposed** |

Defaults: `max_attempts` 5, exponential backoff with full jitter capped at one hour, and only the current lease holder can finish a job. There is no Pub/Sub: workers poll Mongo, and KEDA scales on queue counts. A Pub/Sub wake-up is **proposed** only if polling cost ever matters.

## 5. Multi-tenancy and security

| Concern | Rule (built unless marked) |
|---|---|
| Surfaces | Separate deployments; a surface only mounts its own routers (D17). |
| Audiences | A JWT for one surface gets 401 on the other. A user can only get a token for their role's surface. The JWT lasts 12 h with no refresh token. A user who is blocked or not `active` is rejected on every request. |
| Tenant model | One org per deployment. Clients are isolated by **project**: staff see only projects in `memberships`; admin bypasses. |
| Test data | `projects.is_test` jobs are invisible to contributors (404) and blocked from going live. |
| Contributor scope | Only own enrollments, attempts, ledger rows and held items. |
| Blind QC | `qc_journey.blind` hides the contributor's identity from qc and reviewer. |
| Answer keys | `correct` and `gold_answers` are never sent to contributors; unknown answer keys (e.g. `params`) are dropped. |
| No double review | A reviewer can never decide the same attempt at two layers. |
| OTP | HMAC-hashed code on the user row, 10 min expiry, 5 tries. `dev_code` only when `APP_ENV=local`. |
| Passwords | argon2 hashes; never returned. |
| CORS | On every response, including errors and crash 500s (the middleware is outermost). |
| Rate limits | Cloud Armor at the edge (deploy) and the daily cap per enrollment (429). Per-user app limits are **proposed**. |
| Secrets | GCP Secret Manager via External Secrets (deploy). |

## 6. Observability

| Signal | How (built unless marked) |
|---|---|
| Request id | `X-Request-Id` in or generated, returned on every response, on every log line, and in every problem body. |
| Logs | JSON on stdout: `ts, level, logger, msg, request_id, method, path, status, duration_ms`. `LOG_LEVEL` is case-insensitive. pymongo driver logs are capped at WARNING so DEBUG stays readable. |
| Events trail | `GET /v1/events?ref_id=` shows the story of any item, attempt or payout, with actor names. Console page: **Audit**. |
| Dead letters | `queue.status = dead` with `last_error`, kept forever (only `done` expires). A console page with requeue is **proposed**. |
| Overview | `GET /v1/overview`: live jobs, active contributors, QC pending, oldest age, p50 wait, approved and paid money. |
| Metrics, traces | Prometheus / OpenTelemetry **proposed**. |

### SLOs (production targets)

| SLO | Target | Window |
|---|---|---|
| Contributor paths available (claim, item, draft, submit) | 99.9% | 30 days |
| Claim p99 | < 150 ms | 7 days |
| Submit p99 | < 250 ms | 7 days |
| Accepted → ledger row | 100% | always |
| Payout dispatched after `pay` | 99% < 15 min | 30 days |
| Oldest pending queue job, non-media | < 5 min | always |

## 7. Scale numbers

| Assumption | Value |
|---|---|
| Active contributors | 1,00,000 |
| Peak concurrently working | 10% = 10,000 |
| Average task time | 3 min |
| Requests per task | 1 claim + 1 open + ~6 draft saves + 1 submit + ~3 misc = ~12 |
| QC to contributor ratio | 1 : 20 → 500 QC and reviewers online |

| Number | Math | Result |
|---|---|---|
| Tasks per second (peak) | 10,000 / 180 s | **~55 /s** (claims and submits each) |
| Contributor API RPS | 10,000 × 12 / 180 s | ~670 RPS average, **~2,000 RPS** at 3× burst |
| QC API RPS | 500 × ~8 req / 60 s | ~70 RPS |
| Mongo writes | drafts ~330/s + submits ~55 × 4 + QC ~50 × 4 | ~750 writes/s, ~2,000/s burst |

### Measured on one laptop ([loadtest/RESULTS.md](../loadtest/RESULTS.md))

| Run | Contributors / reviewers / items | Claims/s | Submits/s | Claim p50 / p95 | Double claims | Ledger = accepted |
|---|---|---|---|---|---|---|
| A | 200 / 8 / 3,000 | 188 | 65 | 40 / 354 ms | 0 | – |
| B | 400 / 12 / 6,000 | 209 | 98 | 279 / 863 ms (CPU saturated) | 0 | 927 = 927 ✓ |

One shared laptop already did **3–4× the 1-lakh peak** of ~55/s, with zero double claims and money exact. Production adds pods (HPA 3–60) and dedicated Mongo.

### Storage growth (10 lakh items)

| Data | Math | Size |
|---|---|---|
| `work_items` | 10 lakh × 1.5 KB | 1.5 GB |
| `attempts` | ~20 lakh (rework, consensus, assessments) × 4 KB | 8 GB |
| `reviews` | ~25 lakh × 0.5 KB | 1.3 GB |
| `ledger` | ~15 lakh × 0.3 KB | 0.5 GB |
| `events` | ~10 per item ≈ 1 crore × 0.4 KB | 4 GB (TTL 400 days) |
| `queue` | only 7 days of `done` rows + dead letters | < 0.5 GB |
| Indexes | ~30% of data | ~5 GB |
| **Mongo total** | | **~21 GB** |
| Media (GCS) | voice: 10 lakh × 5 min × 64 kbps Opus ≈ 2.4 MB | ~2.4 TB voice; video 10–50× more |

### Mongo tier guidance

| Stage | Tier | Move up when |
|---|---|---|
| Pilot (< 5k actives) | Atlas M10/M20 | CPU > 60% or p99 over target |
| Launch (to ~30k actives, 10 lakh items) | **M30** (8 GB RAM) | hot indexes + recent items > 6 GB |
| 1 lakh actives | **M50** (32 GB RAM) | writes > ~5k/s sustained or data > 1 TB |
| Beyond | shard `work_items`, `attempts`, `events` on `{job_id: hashed}` | one job's claim rate > ~500/s → claim spreading (**proposed**) |

## 8. Cost model

Monthly list prices for GCP asia-south1 + Atlas on GCP. Verify before quoting a client.

| Line | Launch (~30k actives) | 1 lakh actives | Lever |
|---|---|---|---|
| contributor-api pods | $120 | $450 | HPA; 3 pods at night |
| console-api pods + IAP | $40 | $60 | 2 pods |
| worker-light | $40 | $120 | KEDA on queue counts |
| worker-media (Spot) | $30 | $200 | Spot + scale to zero |
| MongoDB Atlas | $400 (M30) | $1,450 (M50) | right-size; events TTL |
| GCS storage | $60 (2.5 TB) | $250 (10 TB) | Opus for voice; Nearline after 90 days |
| CDN egress | $150 | $600 | cache hit > 80% |
| Load balancers, logs, monitoring | $100 | $300 | sample 2xx logs |
| **Total infra** | **~$940 (~₹80k)** | **~$3,430 (~₹2.9 lakh)** | |
| Infra per item (10 lakh items/month) | | **~₹0.3** | vs ~₹25 labour per item: infra is ~1% |
| Payout fees | ~₹3–5 per transfer | | weekly release cuts transfer count ~5× |

**Takeaway:** labour and payout fees dominate. Infra stays ~1% of cost per item as long as media never flows through the api and Mongo stays on one replica set.
