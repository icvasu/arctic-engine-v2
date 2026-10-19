# Arctic v2: Decisions (ADR-lite)

Each row gives the decision, a one-line defence, what we turned down, and what it costs us. **Status:** built means it is in the code and passes the e2e run. Proposed means it is designed but not built and needs founder sign-off ([QUESTIONS.md](QUESTIONS.md)).

## Founding decisions (D1–D18)

| ID | Decision | Why (one line) | Rejected | Consequence | Status |
|---|---|---|---|---|---|
| D1 | New lean monorepo `arctic-v2` (`api/`, `web/`, `deploy/`, `docs/`, `loadtest/`). Legacy keeps running; v2 is a separate product that may replace it later. | Trimming 42+ collections and a 9.4k-line routes file costs more than a clean build on a fixed contract. | Refactor legacy in place | Two systems for a while; cut-over plan in [LEGACY_MAPPING](LEGACY_MAPPING.md). | built |
| D2 | Five fixed roles; staff scope via `memberships`; contributors via `enrollments`. | Ten legacy roles with inheritance made every check a puzzle. | Role trees; per-permission RBAC | Finance and auditor fold into admin. | built |
| D3 | Template = registry row + block renderer. Jobs mix templates; palette = Basics ∪ templates' blocks; the server rejects other types (`invalid_types`). | New work type ships as data + one component. | Per-modality code paths; LS XML configs | 13 templates seeded by migrate. | built |
| D4 | One `forms` schema for assessments and tasks; publish freezes a version; attempts pin `form_version`. | One builder, renderer and grader; QC sees what was answered. | Separate assessment sets | Editing live means publishing again. | built |
| D5 | One `attempts` collection for assessments, tasks and drafts. | One QC path and one history. | submissions + assessmentAttempts + drafts | `kind` drives small differences (no rework for assessments). | built |
| D6 | `enrollments`: one funnel row per (job, contributor), with the daily cap counter. | One place answers "where is Sana in this job?". | applications + certifications + offers | Funnel is one indexed query; offers can't exceed sends. | built |
| D7 | Job config embedded in the job doc, guarded by `rev`. | Always read together, small, one editor at a time. | Config collections | Two editors at once get 409, not silent loss. | built |
| D8 | Claim = one atomic `findOneAndUpdate`; lazy lease expiry; no reaper. | One round trip, no double assignment. | Redis queue; locks; cron | Load test: 0 double claims at 209 claims/s. | built |
| D9 | QC layers qc → reviewer; sample rate; escalate; reject excludes the author; rework returns to the holder. | Cheap QC first, expert second. | Single layer | Layers per job: none, qc, reviewer or both. | built |
| D10 | Ledger: append-only, integer paise, unique per attempt; release on accept or weekly; totals aggregated. | Exactly-once, auditable money. | Balance fields; floats | Load test: ledger rows = accepted (927 = 927). | built |
| D11 | `events` = audit + outbox; `queue` = Mongo-leased jobs; KEDA on queue counts; media workers on Spot, scale to zero. | One stream for audit and async; Mongo is the truth. | Kafka; Celery; Pub/Sub as truth | Workers poll (1 s idle). A Pub/Sub wake-up is **proposed**, only if needed. | built (Pub/Sub proposed) |
| D12 | All indexes in `api/app/db/indexes.py`, applied by `python -m app.db.migrate` (PreSync). | No surprise index builds; one diff to review. | `ensure_index` in requests | Migrate also upserts templates. | built |
| D13 | Media never flows through the api. | api pods stay tiny. | Proxying media | Local: files from disk. GCS + V4 signed URLs + CDN (`MEDIA_BUCKET`) **proposed**. | partly built |
| D14 | One block renderer (`BlockField`) in builder preview, contributor runner and QC review. | QC sees exactly what the contributor saw. | Separate QC viewers | `readOnly` and `showKey` props. Per-template QC views (waveform, transcript diff) **proposed**. | built |
| D15 | Hidden gold items + EWMA trust per contributor. | Measure the worker, not just the task. | Review-only quality | Built: gold scoring and trust EWMA (weight 0.2, once per attempt). Trust-driven sampling, promotion and auto-removal are **proposed**. | partly built |
| D16 | MongoDB with a sharding plan (`job_id` hashed). Frontend: Vite + React + TS + React Query. | Team knows both; payloads differ per template. | Postgres + JSONB; Next.js | Local mongod 8.2 replica set on :27019. | built |
| D17 | Two surfaces from one codebase: contributor (public) and console (staff). `API_SURFACE` picks routers; JWT audiences differ; contributor phone or email OTP at `/login`, console email + password at `/admin/login`. Web is a bun workspace: `apps/contributor`, `apps/console`, `packages/ui`. | Different users, risk and load: split deploys, not code. | One api; two codebases; microservices | Local: :8000 and :8001 (`/console/v1` only in `API_SURFACE=all`). Reading IAP identity in console-api, and real OTP/SMS delivery, are **proposed**. | built |
| D18 | Brand "Phthalo · Minimal": Paper `#F4F6F3`, Tint `#E7EEEA`, Phthalo `#0B3D2E` (only accent, < 10% of surface, only on things you can act on), Ink `#122019`, Muted `#69756E`, Surface `#FFFFFF`. Bricolage Grotesque 500, IBM Plex Sans, IBM Plex Mono. Teal low-poly iceberg mark. Current Arctic Engine screen flow. | Calm and premium; green means "you can click it"; no retraining. | Generic SaaS blue | Tokens in `packages/ui/src/theme.css`. | built |

## Architect's additions (D19–D29)

| ID | Decision | Why (one line) | Rejected | Consequence | Status |
|---|---|---|---|---|---|
| D19 | FastAPI + **pymongo native async** (`AsyncMongoClient`); one image for both apis and all workers. | Motor is being retired in favour of the driver's own async API; one image means no skew. | Motor; Node api | Python 3.14 + uv in the image. | built |
| D20 | One org per deployment; no `organization_id`. Clients isolated by project. | Org columns on every query cost speed and bugs. | Multi-tenant SaaS now | SaaS later = a deployment per customer, or add the field then. | built |
| D21 | No auth collections: the OTP is an HMAC-hashed sub-doc on `users` (10 min, 5 tries); passwords argon2 on `users`; 12 h JWT, no refresh; blocking a user stops every token. | Keeps the 13-collection promise (legacy had 5 auth collections). | sessions, otpSessions, emailOtps | Per-device revoke is not possible. | built |
| D22 | Answers over 256 KB go to storage; `answers` keeps `{_blob, sha256}`. | Keeps hot docs small for video tracks and long transcripts. | Inline; GridFS | Needs the storage bucket. | proposed |
| D23 | Drafts are whole-answer upserts, debounced (~0.8 s) in the client. | Simple; at most 0.8 s of work lost. | Op-log editing | Very long STT files may need an op-log later. | built |
| D24 | `queue` rows in `done` expire 7 days after `updated_at`; dead letters are kept. | Queue stays small; history is in `events`. | Keep forever | Index in `indexes.py`. | built |
| D25 | Claim spreading for jobs above ~500 claims/s. | Removes contention on the first ready doc. | Redis per-job queues | Order becomes "roughly seq". | proposed |
| D26 | Outbound webhooks signed with HMAC-SHA256 + timestamp. | Static header secrets leak and can't rotate. | Static header | `event_dispatch` is a stub today. | proposed |
| D27 | Exports as a queue kind writing to storage, recorded in `events`. | Replaces three legacy collections with none. | Export collection | Per-template export mappers. | proposed |
| D28 | Tests run against real Mongo, not an in-memory fake. | Fakes hide index, unique-key and race bugs. | In-memory repo (legacy) | `make test` starts mongod if needed. | built |
| D29 | Client-side mic check before recording (`MicCheck`). | The cheapest QC never reaches QC. | Server-only audio gates | Server-side SNR/clipping gates in `media_probe` **proposed**. | built |

## Fixes from the live end-to-end run (D30–D35)

| ID | Decision | Why (one line) | Rejected | Consequence | Status |
|---|---|---|---|---|---|
| D30 | No trailing-slash redirects (`redirect_slashes=False`). | Behind the proxy a 307 points at another origin, and the browser drops the auth header. | FastAPI default redirects | Clients must call exact paths. | built |
| D31 | `AttemptView` carries `qc_journey`. | External QC never needs to read the job config. | QC fetches the job | One call renders the review screen. | built |
| D32 | `seed --reset` empties collections but keeps indexes. | Safe while apis and workers are running. | Drop the database | Reset is instant and index-safe. | built |
| D33 | `LOG_LEVEL` is case-insensitive; pymongo driver logs capped at WARNING. | `make dev` sets `LOG_LEVEL=debug`, and at DEBUG the driver's command logs drown the app's. | Strict uppercase | Readable DEBUG logs locally. | built |
| D34 | `Field` labels wrap their control. | Screen readers and clicks on labels work; better accessibility. | Sibling label + input | Every form gets it from `packages/ui`. | built |
| D35 | The application form initialises from the server `prefill`, not from an effect. | An effect race could blank fields a contributor had already typed. | `useEffect` copy | Nobody types their name twice (audit C9). | built |

## Still open (D36+)

| ID | Decision | Why (one line) | Rejected | Consequence | Status |
|---|---|---|---|---|---|
| D36 | Wrap submit and QC decide in Mongo multi-document transactions (also assessment submit, offer accept, ledger moves). | Each step was a safe CAS, but a crash between steps was not rolled back (an accepted task could stay unpaid). | Reconciler job | Slightly higher latency; needs a replica set (single node locally). Fault-injection tests prove rollback and a clean retry. | built |
| D37 | Every state machine is one `transition_*` function with an explicit table placed in the Mongo filter. | Illegal moves cannot be written and fail with a clear 409. | Free-form `$set` of state | Adding a state means editing one table. | built |
