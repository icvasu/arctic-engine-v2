# Arctic v2 — Data & API contract

This file is the source of truth for `api/` and `web/`. If code and this file disagree, the code is wrong.

## 1. Principles

1. **13 collections, fixed.** A new kind of work (video, CV, RL…) is a new row in `templates` + a block renderer in `web/`. Never a new collection.
2. **One fact, one home.** Everything else references it by id. Derived numbers (balances, counts, stats) are computed on read (aggregation) or kept as `$inc` counters on the owner doc — never copied by hand. Every money figure shown anywhere is a ledger aggregation.
3. **Immutable history.** `forms` publish new versions; `attempts`, `reviews`, `ledger`, `events` are append-only (state moves forward, rows are never deleted).
4. **Every write that matters emits an event** (`events`), in the same request, so audit and async work share one stream.
5. **Indexes live in one file:** `api/app/db/indexes.py`. Applied by `python -m app.db.migrate` (a deploy pre-step). Request code never creates indexes.
6. **No hidden time bombs:** leases (claims, review leases, queue jobs) expire lazily in the query that takes them. No reaper cron.
7. **Every state machine is one function with an explicit transition table** (`transition_job`, `transition_enrollment`, `transition_item`, `transition_attempt`, `transition_ledger`). The table is part of the Mongo filter, so an illegal move cannot be written and fails with a clear 409.
8. **Transactions.** Every write path that touches more than one document runs in one Mongo multi-document transaction (`app/db/tx.py: in_transaction`, snapshot read concern, majority write concern, driver retries on transient errors): task submit (item + attempt(s) + ledger + queue + event), QC decide incl. the reviewer-layer advance (attempt + item + review + enrollment or ledger + event), assessment submit (enrollment + attempt + event), offer accept (profile + enrollment + event), and each ledger approve / pay / payout move (row + queue + event). Bulk decide is one transaction per attempt, never one big one. Claim stays a single atomic `find_one_and_update` (no transaction). Every read and write inside passes `session=`; a failure anywhere rolls the whole step back, so a retry starts clean. Requires a replica set (a single node is fine locally).

## 2. Surfaces and roles

One codebase, two separately deployed API surfaces (`API_SURFACE`):

| Surface | Audience | Users | Auth |
|---|---|---|---|
| `contributor` | public internet, 1 lakh+ users | role `contributor` | phone or email OTP (creates the user on first login, records `source`) |
| `console` | internal team + contractors | roles `admin`, `manager`, `qc`, `reviewer` | email + password (argon2) |

JWTs carry `aud=contributor` or `aud=console`; a token from one surface is rejected (401) by the other, and a user can only obtain a token for the surface their role belongs to. `POST /v1/auth/dev-login` exists on both surfaces only when `APP_ENV=local`. `API_SURFACE=all` (local/test only) serves the contributor surface at `/v1` and the console at `/console/v1`; in every other mode a surface is served at `/v1`.

| Role | Can |
|---|---|
| `admin` | Everything. Users, projects, templates, payouts. |
| `manager` | Projects they are a member of: jobs, builders, lifecycle, data, enrollments, payout approval for their jobs. |
| `qc` | External QC. Sees and decides at layer `qc` for projects they are a member of. |
| `reviewer` | Internal reviewer. Decides at `reviewer`; can also act at `qc`. Never twice on the same attempt. |
| `contributor` | Explore live jobs, apply, assess, work, see own earnings and profile. |

Staff project access = `memberships`. Admin bypasses. Contributors reach a job through `enrollments`.

## 3. Collections

All docs use a string `_id` with a type prefix (`usr_…`, `job_…`), ULID-based so ids sort by creation time. Timestamps are UTC datetimes. Every doc has `created_at`; mutable docs have `updated_at` and `rev` (int, optimistic concurrency).

| # | Collection | Purpose | Key fields |
|---|---|---|---|
| 1 | `users` | One per person; the one profile | `email` (unique if set), `phone` (unique if set), `name`, `role`, `languages[]`, `dialects[]`, `upi_id`, `source{}` (utm / apna job id, first login only), `trust` (0–100), `status` (`pending`/`active`/`blocked`), `password_hash` (staff, never returned), `otp{hash, expires_at, tries}` (transient, never returned) |
| 2 | `memberships` | Staff ↔ project | `user_id`, `project_id` (unique pair) |
| 3 | `projects` | Client engagement | `name`, `client`, `description`, `status` (`active`/`archived`), `is_test` |
| 4 | `templates` | Catalog of work types | `key` (unique with `version`), `version`, `name`, `category`, `description`, `blocks[]`, `qc_views[]`, `metric`, `exports[]`, `item_fields[]`, `active` |
| 5 | `jobs` | Hiring + work unit | `project_id`, `title`, `summary`, `language` (code from `/meta/languages`), `category`, `overview[{title, body}]`, `requirements[]`, `est_minutes`, `location`, `template_ids[]`, `status` (`draft`/`live`/`paused`/`closed`), `assessment_form_id`, `task_form_id`, `lifecycle{}`, `qc_journey{}`, `application_flow[]`, `task_flow{}`, `stats{items}` |
| 6 | `forms` | Assessment or task layout | `job_id`, `kind` (`assessment`/`task`), `version` (0 = never published), `status`, `blocks[]` (draft), `published{"<version>": blocks[]}` — published versions are immutable |
| 7 | `enrollments` | Contributor's funnel row per job | `job_id`, `user_id` (unique pair), `stage` (`assessment`/`assessment_review`/`offered`/`active`/`rejected`/`removed`), `application{}`, `assessment_score`, `assessment_attempts`, `today`, `today_count` (daily cap counter) |
| 8 | `work_items` | One unit of data to label | `job_id`, `seq`, `payload{}` (incl. read-only `params{}`, worker-written `meta{}`), `is_gold`, `gold_answers{}`, `state`, `holder_id`, `lease_until`, `excluded_user_ids[]`, `worked_by[]`, `attempt_count` |
| 9 | `attempts` | Anything a contributor hands in | `kind` (`assessment`/`task`), `job_id`, `user_id`, `work_item_id`, `form_id`, `form_version`, `answers{}`, `auto_score`, `state` (`draft`/`submitted`/`accepted`/`rejected`/`rework`/`superseded`), `stage` (`qc`/`reviewer`/null), `submitted_at`, `updated_at`, `review_lease{by, until}` |
| 10 | `reviews` | One decision, one layer | `attempt_id`, `job_id`, `layer`, `reviewer_id`, `decision`, `reasons[]`, `rubric{}`, `comment`, `wait_s` (submit → decision) |
| 11 | `ledger` | Money rows | `user_id`, `job_id`, `attempt_id` (unique), `units`, `rate_inr`, `amount_paise` (int), `status` (`pending`/`approved`/`paid`/`failed`), `payout_ref` |
| 12 | `events` | Audit + outbox | `type`, `actor_id`, `ref` (`{collection, id}`), `job_id`, `data{}`, `dispatched` (bool) |
| 13 | `queue` | Background work | `kind`, `payload{}`, `status` (`pending`/`leased`/`done`/`dead`), `run_after`, `attempts`, `max_attempts`, `lease_until`, `leased_by`, `idempotency_key` (unique), `last_error` |

Money is integer **paise**. Never floats. `jobs.stats.items` is the stored seq counter (`$inc` on import); `ready`, `in_qc`, `accepted`, `applicants`, `active` are computed on read from `work_items` / `enrollments`.

### Embedded job config (shape)

```jsonc
"lifecycle": {
  "assessment": {"enabled": true, "pass_score": 70, "max_attempts": 2, "manual_review": false},
  "offer":      {"enabled": true, "auto_send": true, "terms": "…"},
  "tasks":      {"distribution": "exclusive|open|consensus", "consensus_k": 3, "claim_ttl_hours": 4, "daily_cap": 200, "gold_rate": 5},
  "qc":         {"layers": [] | ["qc"] | ["reviewer"] | ["qc","reviewer"], "sample_rate": 100, "auto_checks": true},
  "payment":    {"enabled": true, "unit": "task|audio_minute|hour", "rate_inr": 25, "release": "on_accept|weekly"}
},
"qc_journey": {"decisions": ["accept","rework","reject","escalate"], "reasons": [], "rubric": [{"id","label"}], "views": [], "allow_fix": false, "comment_on_reject": true, "blind": true},
"application_flow": [{"id","type":"profile|languages|device_check|screening|documents|consent","label","enabled"}],
"task_flow": {"steps": [{"id","type":"guidelines|warmup|work|self_check|feedback","label","enabled"}], "autosave": true, "shortcuts": true, "time_limit_min": 0}
```

`POST /projects/{id}/jobs` accepts an optional `payment: {rate_inr > 0, unit}` merged into `lifecycle.payment`, so pay is set in the same call.

### Block (inside `forms.blocks`)

`{id, type, label, help?, required, options?[], correct?, points?, config?{}}`. `type` must be in `BASIC_BLOCKS` ∪ the job's templates' `blocks`; the server rejects anything else on save and on publish (422, `invalid_types`). `BASIC_BLOCKS` = heading, instructions, short_text, long_text, single_choice, multi_choice, rating, consent, image_prompt, video_prompt, audio_prompt. Display blocks (heading, instructions, image_prompt, video_prompt, audio_prompt) are never graded and never need an answer; media comes from `config.src` or the item's `payload.image_url|video_url|audio_url`. `correct` is never sent to contributors. Answers are keyed by block id; any other key (e.g. `params`) is dropped by the server.

## 4. Indexes (`api/app/db/indexes.py`)

| Collection | Index | Serves |
|---|---|---|
| users | `{email:1}` unique partial (email is a string); `{phone:1}` unique partial (phone is a string) | login, OTP |
| memberships | `{user_id:1, project_id:1}` unique; `{project_id:1}` | access checks, team list |
| projects | `{status:1, created_at:-1}`; `{is_test:1}` | list, explore filter |
| templates | `{key:1, version:1}` unique; `{category:1, active:1}` | catalog |
| jobs | `{project_id:1, created_at:-1}`; `{status:1, created_at:-1}` | project page, explore |
| forms | `{job_id:1, kind:1}` unique | builder |
| enrollments | `{job_id:1, user_id:1}` unique; `{user_id:1, updated_at:-1}`; `{job_id:1, stage:1}` | funnel, my jobs, admin funnel, stats |
| work_items | `{job_id:1, state:1, seq:1}`; `{holder_id:1, state:1}`; `{job_id:1, seq:1}` unique | **claim**, my in-flight, data grid |
| attempts | `{stage:1, job_id:1, submitted_at:1}` partial `stage` is a string; `{work_item_id:1, user_id:1}`; `{user_id:1, submitted_at:-1}`; `{user_id:1, job_id:1, kind:1, state:1}` unique partial `state='draft'` | **QC queue**, history, one open draft per user per job |
| reviews | `{attempt_id:1, created_at:1}`; `{reviewer_id:1, created_at:-1}`; `{job_id:1, created_at:-1}` | review trail, reviewer stats, p50 review wait |
| ledger | `{attempt_id:1}` unique; `{user_id:1, created_at:-1}`; `{status:1, job_id:1}` | idempotent pay, wallet, payout runs |
| events | `{ref.id:1, created_at:1}`; `{job_id:1, created_at:-1}`; `{dispatched:1, created_at:1}` partial `dispatched=false`; TTL 400 days on `created_at` | audit, outbox |
| queue | `{status:1, kind:1, run_after:1}`; `{idempotency_key:1}` unique; `{lease_until:1}` partial `status='leased'` | worker lease |

Sharding plan (when one replica set is not enough): `work_items`, `attempts` and `events` shard on `{job_id: "hashed"}`; everything else stays unsharded.

## 5. State machines

**Job**: `draft → live | closed`, `live → paused | closed`, `paused → live | closed`. Going live is gated server-side by `go_live_checks` (the same list `GET /jobs/{id}/checklist` returns): pay set above ₹0 when paid, overview has a section, task form published, assessment form published if enabled, ≥1 work item, project not a test project. Failure is a 422 problem with `code: "go_live_checks_failed"` and `unmet: [labels]`.

**Explore visibility**: a job is visible to contributors (explore, apply, assessment, offer, claim) only when `status=live` and its project has `is_test != true`. Anything else is a 404.

**Enrollment**: `apply → assessment` (if enabled) `| offered` (no assessment, offer enabled) `| active`. From `assessment`: `→ offered` (pass, offer enabled) `| active` (pass, no offer) `| assessment_review` (manual review or nothing gradable; `passed: null`) `| assessment` (fail with attempts left) `| rejected` (fail on the last attempt). `assessment_review → offered | active | rejected` (human decision in QC). `offered → active` on accept, which requires a `upi_id` (in the body or already on the profile). Any → `removed`. Languages picked during apply are added to the user's profile.

**Work item** (`distribution=exclusive`): `ready → in_progress` (claim) `→ in_qc | in_review` (submit, sampled; first layer) `| accepted` (not sampled or no layers). `in_qc → in_review` (accept with a next layer, or escalate) `| accepted` (last layer accept) `| rework` (same holder) `| ready` (reject; contributor added to `excluded_user_ids`). `in_review → accepted | rework | ready`. `rework → in_qc | in_review | accepted` on resubmit. `in_progress` with `lease_until < now` counts as `ready` for claim (lazy expiry, `in_progress → in_progress`).

**Shared items** (`open` / `consensus`): claims don't lock the item. A claim appends the contributor to `worked_by` (consensus: only while `len(worked_by) < consensus_k`; open: no cap, each contributor once) and opens their draft attempt, which is how the claim is remembered. Item `state` stays `ready`; each attempt is reviewed independently; a reject adds the author to `excluded_user_ids`. Aggregation is a later worker (`consensus_merge`).

**Attempt**: `draft → submitted | superseded` (a lapsed claim's draft), `submitted → submitted` (accepted at one layer, waiting on the next) `| accepted | rejected | rework`, `rework → superseded` on resubmit. A decision's filter includes the current `stage`, so exactly one decision per layer wins. `review_lease{by, until}` (10 min, from `POST /qc/next`) blocks other reviewers from deciding.

**Ledger**: `pending → approved → paid | failed`; `failed → approved` (retry). Created exactly once per accepted task attempt (unique `attempt_id`; a duplicate insert returns the existing row). `release=on_accept` creates it `approved`; `weekly` creates it `pending`. Amount = `round(rate_inr × 100 × units)` paise; units = 1 per task, `payload.meta.duration_s / 60` per audio minute (3 when unprobed), 0.25 per hour.

## 6. Claim (the hot path)

Before anything, return the caller's in-flight item if any (exclusive: index `holder_id,state` for `in_progress`/`rework`; shared: the caller's open `draft`/`rework` attempt). Then reserve one unit of the daily cap atomically on the enrollment (pipeline update on `today`/`today_count`; released if nothing is claimed; 429 when spent). Then one `find_one_and_update` on `work_items`:

```
exclusive:
  filter: {job_id, excluded_user_ids: {$ne: me},
           $or: [{state: "ready"}, {state: "in_progress", lease_until: {$lt: now}}]}
  sort:   {seq: 1}
  update: {$set: {state: "in_progress", holder_id: me, lease_until: now+ttl}, $addToSet: {worked_by: me}, $inc: {rev: 1}}
open / consensus:
  filter: {job_id, state: "ready", excluded_user_ids: {$ne: me}, worked_by: {$ne: me},
           ("worked_by.<k-1>": {$exists: false})   // consensus only: fewer than k so far}
  update: {$push: {worked_by: me}, $inc: {rev: 1}}
```

Nothing left → `204 No Content`.

## 7. API

All JSON under `/v1`. Errors are RFC 7807 `application/problem+json` with `request_id` (and extra fields such as `code`, `unmet`, `invalid_types`, `field`). Every response carries `X-Request-Id` and CORS headers (errors included). Lists are cursor-paginated: `?cursor=&limit=` → `Page = {items, next_cursor}`, cursor = last `_id`. Staff lists accept `q` search. `GET /healthz`, `GET /readyz` exist on both.

### Both surfaces

| Method & path | Body → Response |
|---|---|
| `GET /meta/languages` | → `{code: name}` (public) |
| `POST /auth/dev-login` | `{email}` → `Token` (APP_ENV=local only) |
| `GET /me` | → `User` |

### Contributor surface

| Method & path | Body → Response |
|---|---|
| `POST /auth/otp/request` | `OtpRequest {phone \| email}` → `{sent: true, channel, dev_code?}` (`dev_code: "000000"` only when local) |
| `POST /auth/otp/verify` | `OtpVerify {phone \| email, code, source?}` → `Token` |
| `PATCH /me` | `ProfilePatch {name?, email?, languages?, dialects?, upi_id?}` (partial; languages validated) → `User` |
| `GET /explore?language=&category=&cursor=&limit=` | → `Page<ExploreCard>`; public, `enrollment` filled when authed |
| `GET /explore/{job_id}` | → `ExploreDetail {job, enrollment, assessment?, prefill}`; `assessment` only while stage is `assessment` |
| `GET /me/jobs` | → `list<ExploreCard>` (my enrollments, newest first) |
| `GET /me/attempts?cursor=` | → `Page<MyAttempt {attempt, job_title, expected_review_minutes, last_review}>` |
| `GET /me/earnings?cursor=` | → `LedgerPage {items, next_cursor, totals}` (own rows) |
| `POST /jobs/{id}/apply` | `ApplyIn {application?, languages?, dialects?}` → `Enrollment` (201) |
| `POST /jobs/{id}/assessment` | `AssessmentIn {answers}` → `AssessmentResult {enrollment, score, passed}` (`passed: null` = human review) |
| `POST /jobs/{id}/offer/accept` | `OfferAcceptIn {upi_id?}` → `Enrollment` (422 `field: upi_id` when no UPI anywhere) |
| `POST /jobs/{id}/claim` | → `ClaimResult {item}` or 204 |
| `GET /items/{id}` | → `ItemView {item, form_version, blocks, draft, last_feedback, task_flow}` |
| `PUT /items/{id}/draft` | `DraftIn {answers}` → `Attempt` |
| `POST /items/{id}/submit` | `DraftIn {answers}` → `SubmitResult {attempt, expected_review_minutes}` |

`JobCard` = `{id, title, summary, language, language_name, category, overview, requirements, est_minutes, location, pay {paid, rate_inr, unit, label}, steps_to_qualify[], has_assessment, has_offer, active_contributors, application_flow, task_flow}`.

### Console surface

| Method & path | Role | Body → Response |
|---|---|---|
| `POST /auth/login` | – | `ConsoleLogin {email, password}` → `Token` |
| `GET /overview` | staff | → `Overview {live_jobs, active_contributors, qc_pending, qc_oldest_age_s, qc_p50_wait_s, approved_paise, paid_paise}` |
| `GET /users?role=&q=&cursor=` | admin | → `Page<User>` |
| `POST /users` | admin | `UserCreate` → `User` (201) |
| `PATCH /users/{id}` | admin | `UserPatch` → `User` |
| `GET /projects?q=&include_test=false&cursor=` | admin, manager | → `Page<Project>` (manager: own) |
| `POST /projects` | admin, manager | `ProjectCreate` → `Project` (201; manager becomes a member) |
| `GET /projects/{id}` | admin, manager | → `ProjectDetail {…, members[]}` |
| `PATCH /projects/{id}` | admin, manager | `ProjectPatch {rev, name?, client?, description?, is_test?, status?}` → `Project` (409 on stale rev) |
| `PUT /projects/{id}/members` | admin | `MembersPut {user_ids}` → `ProjectDetail` |
| `GET /templates?category=` | staff | → `list<Template>` |
| `POST /projects/{id}/jobs` | admin, manager | `JobCreate` → `Job` (201, creates both forms) |
| `GET /jobs?project_id=&status=&q=&cursor=` | staff | → `Page<Job>` |
| `GET /jobs/{id}` | staff | → `Job` |
| `PATCH /jobs/{id}` | admin, manager | `JobPatch {rev, …}` → `Job` (409 stale rev; 422 `go_live_checks_failed`) |
| `GET /jobs/{id}/checklist` | staff | → `Checklist {checks: [{key, label, ok}]}` |
| `GET /jobs/{id}/forms/{kind}` | staff | → `Form` |
| `PUT /jobs/{id}/forms/{kind}` | admin, manager | `FormPut {blocks}` → `Form` (422 `invalid_types`) |
| `POST /jobs/{id}/forms/{kind}/publish` | admin, manager | → `Form` (new immutable version) |
| `POST /jobs/{id}/items` | admin, manager | `ImportIn {items: [{payload, is_gold?, gold_answers?}] ≤ 1000 \| manifest_url}` → `ImportResult {inserted, queued_job_id?}` |
| `GET /jobs/{id}/items?state=&cursor=` | staff | → `Page<WorkItem>` (seq order) |
| `GET /jobs/{id}/enrollments?stage=&cursor=` | admin, manager | → `Page<EnrollmentRow>` (Enrollment + `user_name`) |
| `GET /qc/queue?layer=&job_id=&kind=&score_min=&score_max=&cursor=` | staff | → `QcQueue {items: [{attempt, job_title, waited_s}], next_cursor, stats {pending, oldest_age_s, p50_wait_s}, applied_filter}` |
| `POST /qc/next` | qc, reviewer, admin | `NextIn {layer?, job_id?, kind?, score_min?, score_max?}` → `AttemptView` (leased 10 min) or 204 |
| `GET /attempts/{id}` | staff | → `AttemptView {attempt, job_title, blocks, item, reviews}` (blind hides user for qc/reviewer) |
| `POST /attempts/{id}/reviews` | qc, reviewer, admin | `ReviewIn {decision, reasons?, rubric?, comment?}` → `Review` (201) |
| `POST /qc/bulk` | qc, reviewer, admin | `BulkReviewIn {attempt_ids ≤ 200, decision, …}` → `BulkResult {done, failed{id: reason}}` |
| `GET /ledger?status=&job_id=&cursor=` | admin, manager | → `LedgerPage` (rows carry `user_name`, `job_title`; `totals` by status) |
| `POST /ledger/approve` | admin, manager | `IdsIn {ids}` → `MoveResult {moved, skipped}` |
| `POST /ledger/pay` | admin | `IdsIn {ids}` → `MoveResult` (enqueues `payout_dispatch` per row) |
| `GET /events?ref_id=&job_id=&cursor=` | staff | → `Page<Event>` (with `actor_name`; non-admins must filter and see only their projects) |

Queue rows and stats come from one `$facet` aggregation over the same filter. Expected review time on submit = p50 `reviews.wait_s` over the job's last 200 reviews (null when there is no history).

## 8. Background work (`queue` kinds)

| Kind | Trigger | Does |
|---|---|---|
| `item_import` | import with `manifest_url` | stream JSONL manifest, validate against template `item_fields`, insert 1000/batch, bump `jobs.stats.items` |
| `media_probe` | item with a media url | duration, sample rate → `payload.meta` (WAV on disk today; other sources marked `probed: false`) |
| `auto_check` | task submitted on a gold item & `qc.auto_checks` | score against `gold_answers`, write `attempts.auto_score`, fold into `users.trust` (EWMA, 0.2) once |
| `payout_dispatch` | ledger pay | call payout provider (stub), mark `paid`/`failed` |
| `event_dispatch` | every 10 s (one job per bucket) | deliver undispatched `events` (stub: log), mark `dispatched` |

Worker = one process type, `python -m app.worker --kinds a,b [--once]`. Lease via `find_one_and_update` on `queue` (status pending & run_after ≤ now, or leased & lease_until < now). Exponential backoff with jitter; `dead` after `max_attempts`; only the current lease holder can finish a job. Mongo is the source of truth.

## 9. Changes from the first draft (and why)

- `users.email` unique index is now partial, plus a partial unique `phone`: OTP contributors may have only one of them, and a plain unique index would collide on `null`.
- `work_items.worked_by[]` added (the §6 claim filter already relied on it). Shared distributions are specified (no lock; item stays `ready`).
- `attempts.submitted → submitted` (layer advance) is an explicit transition; decisions filter on `stage` so a layer can only be decided once.
- `attempts` partial QC-queue index uses `{stage: {$type: "string"}}`; Mongo partial indexes cannot express `≠ null`.
- `jobs.stats` counters other than `items` are computed on read, so they can never drift.
- Item import body is `{items: [{payload, is_gold?, gold_answers?}]}` (gold items need their answer keys).
- `reviews.wait_s` + index `{job_id, created_at}` power the expected-review-time answer on submit.
- Grading keeps Unicode combining marks (the prototype's `\p{L}` stripped Devanagari vowel signs, making different Hindi words equal).
- Two surfaces, OTP/password auth, `is_test`, presentation fields, go-live gate, review leases, bulk QC, `upi_id` on offer accept (founder audit).
