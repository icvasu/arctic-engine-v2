# Arctic v2: Low-level design

> Shapes, indexes and endpoints: [CONTRACT.md](CONTRACT.md) (the builders own it). This page explains how the code is laid out and how the tricky paths work, as built. **Proposed** marks what is designed but not built.

## 1. API module map (`api/app/`)

```mermaid
flowchart TB
    M["main.py<br/>app factory, surfaces, middleware"] --> R1["api/contributor/*"]
    M --> R2["api/console/*"]
    R1 & R2 --> S["services/*<br/>rules + state moves"]
    S --> T["services/transitions.py<br/>CAS moves from explicit tables"]
    S --> D["domain/*<br/>pydantic models, enums"]
    S --> DB["db/*<br/>client, indexes, migrate, pages"]
    S --> EV["services/events.py emit"]
    S --> QU["services/queue.py enqueue"]
    S --> TR["templates/registry.py<br/>catalog + block defaults"]
    W["worker/runner.py<br/>lease, backoff, dead"] --> H["worker/handlers/*"]
    H --> S
```

| Path | Responsibility | Rule |
|---|---|---|
| `main.py` | `create_app(surface)`. Mounts contributor at `/v1`, console at `/v1` (or `/console/v1` when `API_SURFACE=all`). Error handlers, request-id + access log middleware, CORS outermost, `redirect_slashes=False` | No business logic |
| `config.py` | `Settings` from env (`APP_ENV`, `API_SURFACE`, `MONGODB_URI`, `JWT_SECRET`, `CORS_ORIGINS`, `LOG_LEVEL`, `MEDIA_BUCKET`) | The only place env is read; refuses `all` outside local/test |
| `auth.py` | argon2 passwords, JWT issue/verify with audience, `contributor_user` / `console_user`, `require(*roles)`, project and job access checks | All access checks live here |
| `errors.py` | `AppError` subclasses → RFC 7807 | One class per HTTP status |
| `logging.py` | JSON formatter with request id; level case-insensitive; pymongo at WARNING | |
| `ids.py` | Prefixed ULIDs (`usr_`, `job_`, `att_` …) | Ids sort by time |
| `api/common.py` | Shared router: `/meta/languages`, `/me`, `/auth/dev-login` (local) | Mounted by both surfaces |
| `api/contributor/` | `auth` (OTP), `me` (profile, jobs, attempts, earnings), `explore`, `funnel` (apply, assessment, offer), `work` (claim, item, draft, submit) | Thin: parse, auth, call a service |
| `api/console/` | `auth` (password), `overview`, `users`, `projects`, `jobs` (+ forms, items, enrollments, checklist), `qc`, `ledger`, `events` | Same |
| `domain/` | Pydantic models per area (`users`, `projects`, `jobs`, `forms`, `work`, `reviews`, `ledger`, `events`, `queue`, `languages`) | Pure; no I/O |
| `services/` | One module per area (next table) | Every write that matters emits an event |
| `templates/registry.py` | 13 templates, `BASIC_BLOCKS`, `GRADABLE_BLOCKS`, `DISPLAY_BLOCKS`, `BLOCK_DEFAULTS` | Upserted into `templates` by migrate |
| `db/` | `client.py` (pymongo `AsyncMongoClient`), `collections.py` (the 13 names), `indexes.py`, `migrate.py`, `pages.py` (cursor paging) | Only `migrate.py` creates indexes |
| `seed.py` | Demo workspace built through the real services. `--reset` empties every collection but keeps indexes, so apis and workers can keep running | Local only |
| `worker/` | `__main__.py` (poll loop, schedules `event_dispatch` per 10 s bucket), `runner.py` (lease, backoff, dead), `handlers/` one file per kind | Handlers are idempotent |
| `tests/` | pytest against a real local mongod (`test_console`, `test_funnel`, `test_grading`, `test_qc`, `test_work`, `test_worker`) | No in-memory fake DB |

### Service functions per area

| Service | Key functions |
|---|---|
| `users` | `new_user_doc`, `create_user`, `patch_user`, `console_login`, `request_otp`, `verify_otp`, `update_profile`, `add_languages`, `names`, `job_titles` |
| `projects` | `create_project` (manager becomes a member), `set_members`, `patch_project` (`rev`), `test_project_ids` |
| `jobs` | `create_job` (+2 forms, presentation fields, optional `payment`), `patch_job`, `transition_job`, `go_live_checks`, `with_stats` (counts on read), `card`, `pay_of`, `steps_to_qualify`, `explorable` |
| `forms` | `allowed_block_types`, `validate_blocks` (422 `invalid_types`), `save_draft`, `publish`, `version_blocks`, `public_blocks` (strips `correct`), `clean_answers`, `missing_required` |
| `funnel` | `transition_enrollment`, `apply`, `prefill`, `submit_assessment`, `decide_assessment`, `accept_offer` (needs UPI) |
| `items` | `check_rows` (template `item_fields`), `insert_rows` (enqueue `media_probe`), `import_items` (inline ≤ 1000 or `item_import`) |
| `work` | `transition_item`, `transition_attempt`, `claim` (exclusive / shared), `held_item`, `save_draft`, `submit`, `expected_review_minutes`, `item_view` |
| `qc` | `queue` (`$facet` rows + stats), `lease_next`, `plan`, `decide`, `bulk_decide`, `attempt_view` (carries `qc_journey`) |
| `ledger` | `units_for`, `transition_ledger`, `create_for_attempt`, `approve`, `pay`, `totals` |
| `grading` | `grade_blocks`, `with_gold`, `word_similarity` (keeps Devanagari combining marks) |
| `events` / `queue` | `emit`, `enqueue` |
| `transitions` | `try_move`, `move`: the allowed-from set is part of the Mongo filter |

## 2. State machines

Every machine is one `transition_*` function over an explicit table. The table is part of the update filter, so an illegal move cannot be written; it fails with a 409 that names the current state.

### Job

```mermaid
stateDiagram-v2
    [*] --> draft: create
    draft --> live: go live (checks pass)
    draft --> closed
    live --> paused
    live --> closed
    paused --> live: go live (checks pass)
    paused --> closed
    closed --> [*]
```

Go-live checks (`GET /v1/jobs/{id}/checklist` shows the same list): pay above ₹0 when paid, an overview section, task form published, assessment published if enabled, at least one work item, project not a test project. Failure → `422 go_live_checks_failed` with `unmet[]`.

### Enrollment

```mermaid
stateDiagram-v2
    [*] --> assessment: apply, assessment on
    [*] --> offered: apply, no assessment, offer on
    [*] --> active: apply, no assessment, no offer
    assessment --> offered: pass, offer on
    assessment --> active: pass, offer off
    assessment --> assessment_review: manual review or nothing gradable
    assessment --> assessment: fail, attempts left
    assessment --> rejected: fail on last attempt
    assessment_review --> offered: QC accept, offer on
    assessment_review --> active: QC accept, offer off
    assessment_review --> rejected: QC reject
    offered --> active: accept offer (UPI required)
    active --> removed: removal (route proposed)
```

Offers are sent automatically on pass. A manual offer step (`offer.auto_send = false`) and an enrollment-removal route are **proposed**.

### Work item (exclusive)

```mermaid
stateDiagram-v2
    [*] --> ready: import
    ready --> in_progress: claim
    in_progress --> in_progress: lease expired, claimed again
    in_progress --> in_qc: submit, sampled, first layer qc
    in_progress --> in_review: submit, sampled, first layer reviewer
    in_progress --> accepted: submit, not sampled or no layers
    in_qc --> in_review: accept with next layer, or escalate
    in_qc --> accepted: accept at last layer
    in_qc --> rework: rework, same holder
    in_qc --> ready: reject, holder excluded
    in_review --> accepted: accept
    in_review --> rework: rework
    in_review --> ready: reject, holder excluded
    rework --> in_qc: resubmit
    rework --> in_review: resubmit
    rework --> accepted: resubmit, not sampled
    accepted --> [*]
```

Shared items (`open`, `consensus`): the item stays `ready`. A claim pushes the contributor onto `worked_by` (consensus: only while fewer than `consensus_k`) and the open draft attempt remembers the claim. Each attempt is reviewed on its own; a reject adds the author to `excluded_user_ids`. Merging consensus answers (`consensus_merge`) is **proposed**.

### Attempt

```mermaid
stateDiagram-v2
    [*] --> draft: first save
    draft --> submitted: submit
    draft --> superseded: claim lapsed, draft replaced
    submitted --> submitted: accepted at one layer, waits on next
    submitted --> accepted: last layer accept, or not sampled
    submitted --> rejected: reject
    submitted --> rework: rework (tasks only)
    rework --> superseded: holder resubmits
    accepted --> [*]
    rejected --> [*]
    superseded --> [*]
```

`stage` (`qc` / `reviewer` / null) says which layer a `submitted` attempt waits on. `review_lease{by, until}` reserves it for one reviewer for 10 minutes.

### Ledger

```mermaid
stateDiagram-v2
    [*] --> approved: accept, release on_accept
    [*] --> pending: accept, release weekly
    pending --> approved: manager or admin approves
    approved --> paid: payout_dispatch ok
    approved --> failed: no UPI id or provider error
    failed --> approved: retry
    paid --> [*]
```

Amount = `round(rate_inr × 100 × units)` paise. Units: 1 per task; `payload.meta.duration_s / 60` per audio minute (3 when unprobed); 0.25 per hour.

## 3. Claim

```text
claim(user, job):                                     # job must be live, project not test, enrollment active
  if item = in_flight(user, job): return item          # exclusive: in_progress or rework I hold; shared: my open draft
  reserve_daily_slot(enrollment, cap)                  # pipeline update on today/today_count; 429 when spent
  if exclusive:
    item = work_items.find_one_and_update(
      {job_id, excluded_user_ids: {$ne: me},
       $or: [{state: ready}, {state: in_progress, lease_until: {$lt: now}}]},
      sort {seq: 1},
      {$set: {state: in_progress, holder_id: me, lease_until: now + ttl}, $addToSet: {worked_by: me}, $inc: {rev: 1}})
  else:                                                 # open / consensus
    item = work_items.find_one_and_update(
      {job_id, state: ready, excluded_user_ids: {$ne: me}, worked_by: {$ne: me},
       "worked_by.<k-1>": {$exists: false}},            # consensus only
      {$push: {worked_by: me}, $inc: {rev: 1}})
    open a draft attempt for it; supersede my stale drafts on other items
  if not item: release_daily_slot(); return 204
  emit item.claimed
```

| Concern | Rule |
|---|---|
| Two users, one item | `findOneAndUpdate` is atomic per document; the loser gets the next item. Load test: 0 double claims at 209 claims/s. |
| Lease expiry | Lazy, in the filter. No cron. A lapsed holder's submit fails with 409. |
| Gold | Gold rows are imported between normal rows (the seed uses `gold_every`), so `seq` order serves them blind. |
| Hot job | Random `seq` bucket start for jobs above ~500 claims/s: **proposed**. |

## 4. Submit

```text
submit(user, item_id, answers):
  item, job = held_item(user, item_id)                  # holder + state in (in_progress, rework), lease valid
  blocks = form version pinned by my draft (else latest published)
  answers = clean_answers(blocks, answers)              # drop unknown keys, e.g. params
  missing_required → 422 with missing_block_ids
  sampled = layers and random() * 100 < sample_rate
  stage = layers[0] if sampled else null
  exclusive: transition_item({_id, holder_id: me}, in_qc | in_review | accepted, from {in_progress, rework}, $inc attempt_count)
  shared:    $inc attempt_count
  my rework attempts on this item → superseded
  draft → submitted (or insert a submitted attempt), set answers, stage, submitted_at
  if not sampled: attempt → accepted; ledger.create_for_attempt (unique attempt_id)
  if item.is_gold and auto_checks: enqueue auto_check (key auto_check:<attempt>)
  emit task.submitted
  return attempt, expected_review_minutes             # p50 reviews.wait_s over the job's last 200 reviews
```

Lowering the sample rate automatically for high-trust contributors is **proposed**. Today, `trust` is measured but routing does not read it.

## 5. QC: next, decide, bulk

```text
lease_next(user, filters):                            # POST /qc/next
  find_one_and_update(
    {state: submitted, stage in layers my role can decide, job in my projects, filters (job, kind, score band),
     $or: [{review_lease: null}, {review_lease.until < now}, {review_lease.by: me}]},
    sort {submitted_at: 1, _id: 1},
    {$set: {review_lease: {by: me, until: now + 10 min}}})
  emit review.leased ; return AttemptView or 204

decide(user, attempt_id, body):                        # POST /attempts/{id}/reviews
  attempt must be submitted with a stage my role can decide          # qc: qc | reviewer: qc, reviewer | admin: both
  lease held by someone else and live → 409
  I already reviewed this attempt at another layer → 409            # never twice on one attempt
  decision in qc_journey.decisions; comment if reject and comment_on_reject; known reasons and rubric ids
  plan:
    accept   → next layer ? (submitted, next, in_review) : (accepted, null, accepted)
    escalate → (submitted, reviewer, in_review); 409 from the reviewer layer
    rework   → (rework, null, rework); 422 for assessments
    reject   → (rejected, null, ready)
  transition_attempt({_id, stage: layer}, …, set stage, review_lease null)   # stage in filter = one winner per layer
  insert review {layer, decision, reasons, rubric, comment, wait_s}
  assessment: accepted/rejected → enrollment moves
  task: move item (reject → ready, holder cleared, author excluded; rework keeps holder); accepted → ledger row
  emit review.<decision>

bulk_decide(user, ids ≤ 200, body): decide each in turn → {done[], failed{id: reason}}
```

`AttemptView` = `{attempt, job_title, qc_journey, blocks, item, reviews}`. It carries `qc_journey` so external QC never needs to read the job config (D31). QC view toggles (`qc_journey.views`) label the review screen today. Per-view rendering (waveform, ASR-vs-final transcript diff) is **proposed**, to be ported from the legacy `TranscriptReviewPane`.

## 6. Consistency, idempotency and concurrency

There are no multi-document transactions. Each step is a compare-and-set on one document, in an order where a retry or a duplicate is harmless.

| Operation | Guard | On replay or race |
|---|---|---|
| Apply | unique `(job_id, user_id)` | 409; the UI reloads the enrollment |
| Draft save | unique partial index: one open draft per (user, job, kind) | upsert; last write wins |
| Submit | item CAS from `{in_progress, rework}` with `holder_id` | second submit → 409 |
| Decide | attempt CAS with `stage` in the filter | loser → 409 |
| Review lease | `review_lease` CAS | a different attempt is leased |
| Ledger row | unique `attempt_id`; a duplicate insert returns the existing row | no double pay (load test: ledger = accepted) |
| Enqueue | unique `queue.idempotency_key` | no-op |
| auto_check trust | `auto_score: null` in the filter | trust moves once |
| Worker finish | only the current lease holder may finish | late result dropped |
| Import | unique `(job_id, seq)` | no duplicates |
| Job / project edit | `{_id, rev}` filter | 409 with `current_rev` |
| Counters | `jobs.stats.items` by `$inc`; every other count computed on read | cannot drift |

**Transactions (D36, built):** submit, QC decide (including the reviewer-layer advance), assessment submit, offer accept and ledger moves each run in one multi-document transaction (`app/db/tx.py: in_transaction`, snapshot reads, majority writes, driver retries on transient errors). A crash between steps (say, after the attempt is accepted but before the ledger insert) rolls everything back, so the attempt is still waiting at its layer and a retry succeeds with exactly one ledger row. Bulk decide is one transaction per attempt. Claim stays a single `find_one_and_update`. Tests run against a single-node replica set and include fault-injection cases for decide and submit.

## 7. Error model (RFC 7807)

```json
{
  "type": "https://arctic.dev/problems/ValidationFailed",
  "title": "Validation failed",
  "status": 422,
  "detail": "Job cannot go live yet",
  "request_id": "req_01J…",
  "code": "go_live_checks_failed",
  "unmet": ["Task form published", "At least one work item"]
}
```

| HTTP | Class (`type` suffix) | Typical extras |
|---|---|---|
| 401 | `Unauthorized` | wrong audience, expired token, user not active |
| 403 | `Forbidden` | role not allowed on this surface or layer |
| 404 | `NotFound` | unknown id, or not visible (test or non-live job for contributors) |
| 409 | `Conflict`, `InvalidTransition` | `current`, `to`, `current_rev`, `leased_until` |
| 422 | `ValidationFailed` | `code: go_live_checks_failed` + `unmet`; `invalid_types`; `field: upi_id`; `missing_block_ids`; schema `errors[]` |
| 429 | `LimitReached` | daily cap spent |
| 500 | crash | generic problem with `request_id`, CORS headers included |

`204 No Content` from claim or `qc/next` means "nothing right now". It is not an error.

## 8. Frontend module map (`web/`, bun workspace)

```mermaid
flowchart TB
    subgraph apps
        CA["apps/contributor<br/>/login, /explore, /explore/:jobId, /home, /jobs/:jobId,<br/>/tasks, /tasks/:itemId, /submissions, /earnings, /profile"]
        CO["apps/console<br/>/admin/login, /overview, /projects, /jobs/:jobId/:tab,<br/>/qc, /qc/:attemptId, /payouts, /people, /audit"]
    end
    subgraph ui["packages/ui/src"]
        TH["theme.css<br/>Phthalo · Minimal tokens"]
        CP["components.tsx<br/>Shell, PageHead, Stat, Field, Modal, Seg, MoreFooter"]
        BL["blocks.tsx<br/>BlockField renderer"]
        CT["catalog.ts<br/>categories, blocks, QC view labels"]
        MO["model.ts<br/>API types"]
        HT["http.ts<br/>fetch client, ApiError"]
    end
    CA & CO --> CP & BL & HT
    BL --> CT --> MO
    CP --> TH
```

| Module | Holds | Rule |
|---|---|---|
| `packages/ui/src/model.ts` | TypeScript shapes of the API | Mirrors CONTRACT §3 and §7 |
| `packages/ui/src/catalog.ts` | `CATEGORIES`, `BASIC_BLOCKS`, `BLOCKS` meta, `paletteFor(templates)`, `qcViewsFor`, labels | Palette = Basics ∪ chosen templates' blocks |
| `packages/ui/src/blocks.tsx` | `BlockField {block, value, onChange, readOnly?, payload?, showKey?}` | One renderer for builder preview, contributor runner and QC review (D14) |
| `packages/ui/src/components.tsx` | Shell with sidebar, `Field` (label wraps its control), `Modal`, `Switch`, `Seg`, `StatusBadge`, `MoreFooter` (pagination) | No raw hex in apps |
| `packages/ui/src/http.ts` | One client: bearer token, problem+json → `ApiError` with request id | One transport |
| `packages/ui/src/theme.css` | Paper, Tint, Phthalo, Ink, Muted, Surface; Bricolage Grotesque, IBM Plex Sans and Mono | D18 |
| `apps/*/src/api.ts`, `queries.ts` | API instance per surface; React Query hooks | Server state only in React Query |
| `apps/console/src/builder/FormBuilder.tsx` | Drag-and-drop builder (dnd-kit) with answer key, points, pass mark | Server validates types again |
| `apps/console/src/pages/Job.tsx`, `JobConfig.tsx` | Tabs: Overview, Assessment, Task, Lifecycle, QC journey, Application flow, Task flow, Data | Saves with `rev`; go-live shows the checklist |
| `apps/console/src/pages/Qc.tsx` | Queue by layer and score band, "Start reviewing" (`qc/next`), review screen, bulk | Uses `AttemptView.qc_journey` |
| `apps/console/src/pages/Ops.tsx` | Overview, Payouts, People, Audit | Money from ledger totals |
| `apps/contributor/src/pages/*` | Explore, Job (application, assessment, offer), Task (debounced autosave with "Saved" state), MyTasks, Submissions, Earnings, Profile | Application form starts from the server `prefill` (D35) |
| `apps/contributor/src/MicCheck.tsx` | Mic level check before recording | |
| `web/e2e/run.mjs` | Headless browser journey across all four roles; screenshots in `web/e2e/shots/` | `make e2e` |

Adding a block type means a registry entry in `api/app/templates/registry.py`, a `BlockType` + meta in `catalog.ts`/`model.ts`, and a branch in `BlockField`. See [DB §5](DB.md#5-how-to-add-a-new-template).
