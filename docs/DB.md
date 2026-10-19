# Arctic v2: Database design

> Field names, indexes and state rules come from [CONTRACT.md](CONTRACT.md) (the builders own it) and are applied by `api/app/db/indexes.py`. This page explains the model as built. **Proposed** marks what is not built.

**One rule:** 13 fixed collections. A new kind of work is a new template in `api/app/templates/registry.py` plus a renderer branch in `web/packages/ui`. It is never a new collection.

## 1. Entity map

```mermaid
erDiagram
    users ||--o{ memberships : "staff on"
    projects ||--o{ memberships : "has staff"
    projects ||--o{ jobs : "contains"
    templates }o--o{ jobs : "powers (template_ids)"
    jobs ||--|| forms : "assessment form"
    jobs ||--|| forms : "task form"
    jobs ||--o{ enrollments : "funnel"
    users ||--o{ enrollments : "applies"
    jobs ||--o{ work_items : "data"
    work_items ||--o{ attempts : "task answers"
    forms ||--o{ attempts : "pinned form_version"
    users ||--o{ attempts : "hands in"
    attempts ||--o{ reviews : "one per layer"
    users ||--o{ reviews : "decides"
    attempts ||--o| ledger : "pays once"
    users ||--o{ ledger : "earns"
    events }o--|| jobs : "job_id"
    queue }o--o| events : "async work"

    users {
        string _id PK "usr_ULID"
        string email UK "partial unique"
        string phone UK "partial unique"
        string role "admin manager qc reviewer contributor"
        array languages
        array dialects
        string upi_id
        object source "first login only"
        int trust "0-100 EWMA"
        string status "pending active blocked"
    }
    memberships {
        string user_id FK
        string project_id FK
    }
    projects {
        string _id PK
        string name
        string client
        string status "active archived"
        bool is_test
    }
    templates {
        string key UK "unique with version"
        int version
        string category "voice physical_ai llm_rl vision"
        array blocks
        array qc_views
        string metric
        array item_fields
    }
    jobs {
        string _id PK
        string project_id FK
        string language
        string category
        array overview
        array requirements
        int est_minutes
        array template_ids
        string status "draft live paused closed"
        object lifecycle
        object qc_journey
        object stats "items only"
        int rev
    }
    forms {
        string job_id FK
        string kind "assessment task"
        int version
        array blocks "draft"
        object published "version to blocks"
    }
    enrollments {
        string job_id FK
        string user_id FK
        string stage
        int assessment_score
        int assessment_attempts
        string today
        int today_count
    }
    work_items {
        string job_id FK
        int seq
        object payload "params read-only, meta"
        bool is_gold
        string state
        string holder_id
        date lease_until
        array excluded_user_ids
        array worked_by
        int attempt_count
    }
    attempts {
        string kind "assessment task"
        string work_item_id FK
        string form_id FK
        int form_version
        object answers
        int auto_score
        string state
        string stage "qc reviewer null"
        object review_lease "by, until"
    }
    reviews {
        string attempt_id FK
        string layer
        string decision
        array reasons
        object rubric
        float wait_s
    }
    ledger {
        string attempt_id UK
        int amount_paise
        string status
        string payout_ref
    }
    events {
        string type
        object ref
        string job_id
        bool dispatched
    }
    queue {
        string kind
        string status
        date run_after
        string idempotency_key UK
    }
```

## 2. Collections at a glance

Growth assumes 1 lakh active contributors and 10 lakh work items ([HLD §7](HLD.md#7-scale-numbers)).

| # | Collection | Writes | Reads | Indexes | Rows at target | Size |
|---|---|---|---|---|---|---|
| 1 | `users` | admin (staff), OTP sign-in, profile edits, apply (languages), `auto_check` (trust) | every request | `email` partial unique; `phone` partial unique | 1–2 lakh | ~0.2 GB |
| 2 | `memberships` | admin; project create (manager) | access checks | `user_id+project_id` unique; `project_id` | ~1k | tiny |
| 3 | `projects` | admin, manager (`rev`) | staff; explore filter | `status, created_at`; `is_test` | ~100s | tiny |
| 4 | `templates` | migrate only | builder, server validation | `key+version` unique; `category, active` | 13 today | tiny |
| 5 | `jobs` | manager (`rev`); import (`$inc stats.items`) | everyone | `project_id, created_at`; `status, created_at` | ~1k | ~20 MB |
| 6 | `forms` | manager (draft, publish) | builder, runner, QC | `job_id+kind` unique | 2 per job | ~100 MB |
| 7 | `enrollments` | apply, grading, QC (assessment review), offer accept | funnel, explore, claim (daily cap) | `job_id+user_id` unique; `user_id, updated_at`; `job_id, stage` | ~3–5 lakh | ~1 GB |
| 8 | `work_items` | import, `media_probe`, claim, submit, QC decide | claim, runner, data grid | `job_id, state, seq`; `holder_id, state`; `job_id+seq` unique | 10 lakh+ | ~1.5 GB + 0.5 GB idx |
| 9 | `attempts` | contributor (draft, submit), QC (lease, decide), `auto_check` | QC queue, history, runner | `stage, job_id, submitted_at` partial; `work_item_id, user_id`; `user_id, submitted_at`; one open draft (unique partial) | ~20 lakh | ~8 GB |
| 10 | `reviews` | QC, reviewer | review trail, reviewer stats, expected review time | `attempt_id, created_at`; `reviewer_id, created_at`; `job_id, created_at` | ~25 lakh | ~1.3 GB |
| 11 | `ledger` | accept (insert), manager/admin (approve), admin (pay), `payout_dispatch` | earnings, payouts, overview | `attempt_id` unique; `user_id, created_at`; `status, job_id` | ~15 lakh | ~0.5 GB |
| 12 | `events` | every service | audit page, `event_dispatch` | `ref.id`; `job_id`; `dispatched` partial; TTL 400 days | ~1 crore / yr | ~4 GB / yr |
| 13 | `queue` | services (enqueue), workers (lease) | workers, KEDA | `status, kind, run_after`; `idempotency_key` unique; `lease_until` partial; TTL 7 days on `updated_at` when `done` | small | < 0.5 GB (dead letters kept) |

### What each one holds, in one line

| Collection | One line | Why it is separate |
|---|---|---|
| `users` | the person, the one profile (name, email, phone, languages, dialects, upi_id, source), role, trust | read on every request; one place for the profile |
| `memberships` | staff X can see project Y | many-to-many; the access check needs its own index |
| `projects` | the client engagement; `is_test` hides it from contributors | groups jobs and staff |
| `templates` | the "powers" catalog: blocks, QC views, metric, exports, import fields | global and versioned |
| `jobs` | hiring + work unit with presentation fields and all config embedded | config is always read with the job (D7) |
| `forms` | assessment or task layout; published versions frozen | one schema for both (D4) |
| `enrollments` | one funnel row per (job, contributor) + the daily cap counter | replaces 4 legacy collections (D6) |
| `work_items` | one piece of data and who holds it | the claim hot path; shard on `job_id` |
| `attempts` | anything handed in: assessment, task, draft | one QC path (D5) |
| `reviews` | one decision at one layer, with how long it waited | append-only trail |
| `ledger` | one money row per accepted task | append-only, idempotent (D10) |
| `events` | audit log + outbox | one stream (D11) |
| `queue` | background jobs with leases | Mongo is the truth (D11) |

## 3. Where things live

| Question | Answer |
|---|---|
| A contributor's balance? | Not stored. Ledger aggregation by status (`totals`), the same call for home and earnings. |
| Job counts (ready, in QC, accepted, applicants, active)? | Computed on read from `work_items` and `enrollments`. Only `jobs.stats.items` is stored (`$inc` on import, it is the seq counter). |
| The profile (name, phone, languages, UPI)? | Flat fields on `users`. Application forms prefill from it; languages picked at apply are written back. |
| Media files? | On disk locally; GCS with signed URLs is **proposed**. Docs keep URLs only. |
| Gold answers? | `work_items.gold_answers`. Never sent to contributors. |
| Project parameters for a task? | `work_items.payload.params`, shown read-only; answer keys outside the form's block ids are dropped. |
| Why something was rejected? | `reviews.reasons[]` + `comment`. |
| Who is reviewing an attempt right now? | `attempts.review_lease{by, until}`. |
| Expected review time? | p50 of `reviews.wait_s` over the job's last 200 reviews. |
| Consent? | A `consent` block answer in the attempt, plus the apply event. |
| An OTP in flight? | `users.otp{hash, expires_at, tries}`; never returned. |

## 4. Fields added for the founder's audit (now in CONTRACT.md)

| Collection | Field | Audit items |
|---|---|---|
| `projects` | `is_test` | C1, C13, A16 |
| `jobs` | `category`, `overview[{title, body}]`, `requirements[]`, `est_minutes`, `location`; `payment` accepted on create | C2, C5, C6, A2 |
| `users` | `name`, `email`, `phone`, `languages`, `dialects`, `upi_id`, `source` (flat) | C9, C14, C17, C18, A10, A11 |
| `attempts` | `review_lease{by, until}` | A1 |
| `reviews` | `wait_s` | C15 |
| `work_items` | `worked_by[]`; `payload.params` read-only | C12 |

## 5. How to add a new template

No migration. No new collection.

```mermaid
flowchart LR
    A["1. Registry row<br/>api/app/templates/registry.py"] --> B["2. Block defaults<br/>BLOCK_DEFAULTS, GRADABLE_BLOCKS"]
    B --> C["3. Web types + meta<br/>packages/ui model.ts, catalog.ts"]
    C --> D["4. Renderer branch<br/>packages/ui blocks.tsx BlockField"]
    D --> E["5. Deploy<br/>migrate upserts the row"]
```

| Step | File | Notes |
|---|---|---|
| 1 | `api/app/templates/registry.py` `TEMPLATES` | Bump `version` when blocks change; old jobs keep the old row. |
| 2 | same file: `BLOCK_DEFAULTS`, `GRADABLE_BLOCKS`, `DISPLAY_BLOCKS` | Only for a new block type. Reuse first. |
| 3 | `web/packages/ui/src/model.ts` `BlockType`, `catalog.ts` `BLOCKS` | Name, icon, gradable, defaults. |
| 4 | `web/packages/ui/src/blocks.tsx` | One branch serves builder preview, contributor runner and QC review (D14). |
| 5 | `python -m app.db.migrate` (PreSync) | Upserts by `(key, version)`. |
| later | per-block answer validators, per-template metric functions, export mappers | **proposed**. Today the server checks block types and required answers, grades gradable blocks with `grade_blocks`, and drops unknown keys. |

### Worked example A: video object tracking (CVAT-style tracks)

| Piece | Value |
|---|---|
| Registry row | `key: video_tracking`, `version: 1`, `category: physical_ai`, `blocks: [video_tracks]`, `qc_views: [video_timeline, bbox_overlay]`, `metric: "MOTA / track IoU vs gold"`, `exports: ["CVAT XML", "MOT CSV"]`, `item_fields: [video_url, fps]` |
| New block | `video_tracks`: labels in `options[]`; media from `payload.video_url`; keyframes + interpolation in the renderer |
| Answer shape | `{tracks: [{id, label, frames: [{f, x, y, w, h, outside}]}]}` |
| Big answers | Over 256 KB the client uploads JSON to storage and `answers` keeps `{_blob, sha256}` (**proposed**, D22) |
| QC | `video_timeline` + `bbox_overlay` views; the same renderer read-only |
| DB change | None |

### Worked example B: CV polygon segmentation

| Piece | Value |
|---|---|
| Registry row | `key: polygon_segmentation`, `category: vision`, `blocks: [polygon]`, `qc_views: [bbox_overlay, gold_compare]`, `metric: "mask IoU vs gold"`, `exports: ["COCO segmentation", "YOLO-seg"]`, `item_fields: [image_url]` |
| New block | `polygon`: click to place points, a label per shape from `options[]` |
| Answer shape | `{shapes: [{label, points: [[x, y], …]}]}` in image pixels |
| Gold | Import rows with `is_gold: true` and `gold_answers.<block_id>` |
| DB change | None |

## 6. What we will never do

| Never | Instead | Why |
|---|---|---|
| Add a collection per template or per client | template row + block | 42+ legacy collections came from this habit |
| Copy a counter by read-modify-write | `$inc`, or compute on read | concurrent writers lose counts |
| Store a balance or a total | aggregate the ledger | stored totals drift (audit C8) |
| Use floats for money | integer paise | rounding errors in payouts |
| Edit or delete `attempts`, `reviews`, `ledger`, `events` | move state forward; append rows | audit and disputes need history |
| Change a published form in place | publish a new version; attempts pin `form_version` | QC must see what the contributor saw |
| Write a state without its transition table | `transition_*` with the table in the filter | illegal moves become impossible |
| Create indexes in request code | `indexes.py` + migrate job | surprise index builds take prod down |
| Put media bytes in Mongo or stream them through the api | URLs; signed storage URLs in prod | api stays cheap |
| Run a reaper cron for leases | lazy expiry in the query that takes the lease | one less moving part |
| Embed unbounded arrays (e.g. all attempts on an item) | separate rows with an index | 16 MB limit, hot docs |
| Put secrets or PII in `events.data` | ids only | events live 400 days |
| Query a hot path without an index | add it to `indexes.py` first | every hot query is listed in CONTRACT §4 |
