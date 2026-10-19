# Arctic v2: Audit fixes

The founder's audit of the live Arctic Engine found 37 issues: 18 on the contributor side (C) and 19 on the console side (A). The live product is not being changed. This page shows how v2 removes each issue, and where. Everything below is built and covered by the e2e run (`web/e2e/run.mjs`) unless marked **proposed**. Paths are `/v1/…` on the named surface.

## How the fixes group

```mermaid
flowchart LR
    R1["One source for every number<br/>ledger aggregation; counts computed on read;<br/>one QC facet query"] --> X1["C2 C3 C8 C15 C16 A7 A8 A9 A15 A19"]
    R2["Server-enforced rules<br/>go-live checklist, is_test, read-only params"] --> X2["C1 C12 C13 A2 A14 A16"]
    R3["One profile, one language list<br/>users fields, /meta/languages, prefill"] --> X3["C9 C14 C18 A10 A11 A18"]
    R4["Builder and templates<br/>answer key, points, pass mark, media blocks"] --> X4["A4 A5 A6"]
    R5["QC throughput<br/>score bands, qc/next lease, qc/bulk"] --> X5["A1 C15"]
    R6["Plain copy + Phthalo UI"] --> X6["C4 C5 C6 C7 C10 C11 C17 A17"]
    R7["API hygiene<br/>CORS on errors, pagination, indexes"] --> X7["A3 A12 A13"]
```

## Contributor side

| ID | Issue | v2 fix | Where |
|---|---|---|---|
| C1 | Test jobs are public | A job is visible only when `live` and its project has `is_test != true`; anything else is a 404 for contributors | `projects.is_test` · `GET /explore`, `/explore/{id}`, apply, claim |
| C2 | Pay shows "INR 0–0" | Pay is set in the create call (`payment`); go-live fails while a paid job has ₹0; cards get a ready `pay.label` | `POST /projects/{id}/jobs` · go-live checklist · `JobCard.pay` |
| C3 | "Hired" counts look fake | `active_contributors` is computed on read from `enrollments`; no stored or typed numbers | `enrollments {job_id, stage}` index · Explore card |
| C4 | Internal jargon in copy | Contributor copy written in plain words; states mapped to labels in the app | contributor-web |
| C5 | No language filter; cards lack pay, time, steps | Filters by language and category, with pagination; cards show pay, `est_minutes`, location and `steps_to_qualify` | `GET /explore?language=&category=&cursor=` · Explore |
| C6 | Overview is a wall of text | `overview[{title, body}]` sections and a `requirements[]` list, shown in a job panel | `jobs` presentation fields · job panel |
| C7 | Home has no next step | Home shows one "Next step" card from the enrollment stage | `GET /me/jobs` · Home |
| C8 | Home and earnings disagree on money | Both read `totals` from one ledger aggregation; no stored balance | `GET /me/earnings` (D10) |
| C9 | Assessment re-asks name, phone, email | The profile lives once on `users`; `GET /explore/{id}` returns `prefill`; the form starts from it (D35) | `users` · `ExploreDetail.prefill` |
| C10 | "Type OK" instruction box | `instructions` is a display block, never an input; `consent` is a single "I agree" toggle | `BlockField` |
| C11 | No mic/setup check; no visible autosave | `MicCheck` before recording; debounced autosave with a visible Saved state | `MicCheck.tsx` · `PUT /items/{id}/draft` · Task page |
| C12 | Contributor can edit project params | `payload.params` is shown read-only; the server keeps only answers keyed by the form's block ids | `forms.clean_answers` · `work_items.payload.params` |
| C13 | Test tasks visible | Same rule as C1: claim and items only for live, non-test jobs where the user is `active` | claim |
| C14 | Language codes instead of names | `/meta/languages` returns `{code: name}`; cards carry `language_name` | `GET /meta/languages` |
| C15 | Submissions pending 6–9 weeks | QC throughput (A1). Submit returns `expected_review_minutes` (p50 of `reviews.wait_s`); Submissions shows it per attempt | `POST /items/{id}/submit` · `GET /me/attempts` |
| C16 | Earnings header bug | Header and rows come from one call (`LedgerPage.totals` + `items`) | `GET /me/earnings` |
| C17 | Payout method never asked | Offer accept needs a UPI id (body or profile): `422` with `field: upi_id`. `payout_dispatch` fails a row with no UPI id | `POST /jobs/{id}/offer/accept` · `users.upi_id` |
| C18 | Profile languages empty | Languages and dialects picked at apply are added to the profile; Profile edits them (validated codes) | `POST /jobs/{id}/apply` · `PATCH /me` |

## Console side

| ID | Issue | v2 fix | Where |
|---|---|---|---|
| A1 | QC backlog of 6,789 at 110.8 h average; no bulk, bands or assignment | Queue filters by job, kind and `auto_score` band; "Start reviewing" leases the oldest attempt for 10 min (`review_lease`) so nobody collides; bulk decide up to 200; stats show pending, oldest age and p50 wait | `GET /qc/queue` · `POST /qc/next` · `POST /qc/bulk` · QC page |
| A2 | Job pay and overview not saved on create | Create stores title, summary, language, category, overview, requirements, `est_minutes`, location and pay in one write | `POST /projects/{id}/jobs` |
| A3 | Lists capped at 50, no pagination | Cursor pagination (`?cursor=&limit=` → `{items, next_cursor}`) everywhere; staff lists take `q` search | all list endpoints · `MoreFooter` |
| A4 | Builder lacks answer key, points, pass mark | Blocks carry `correct` and `points`; lifecycle has `pass_score` and `max_attempts`; grading is server-side | FormBuilder · `lifecycle.assessment` |
| A5 | No video or image fields | `image_prompt`, `video_prompt`, `audio_prompt` are Basics; video, robotics and vision templates add their own blocks | `BASIC_BLOCKS` · template registry |
| A6 | Only transcription and recording batches | Import accepts any template; rows are validated against the job's templates' `item_fields`; gold rows carry `gold_answers` | `POST /jobs/{id}/items` · `item_import` |
| A7 | Offers accepted > offers sent | Sent and accepted are stages of the same enrollment row, so accepted cannot exceed sent | `enrollments.stage` (D6) |
| A8 | Score distribution 0 while rows have scores | The funnel table reads `assessment_score` straight from enrollments; no separate counter (a distribution chart from the same query is **proposed**) | `GET /jobs/{id}/enrollments` · Job funnel |
| A9 | Dashboard has no assessment data | Funnel by stage with scores per row; overview counts computed on read | `GET /jobs/{id}/enrollments` · `GET /overview` |
| A10 | Source unknown; profile 0% | `users.source` (utm / Apna job id) recorded at first OTP login; one profile record | `POST /auth/otp/verify` · `users.source` |
| A11 | Contributors list has empty fields | People reads the same flat profile fields; empty means not given, never lost | `GET /users` · People |
| A12 | CORS errors on error responses; 10–45 s loads | CORS is the outermost middleware, so errors and crash 500s carry it; every hot query has an index; laptop claim p50 is 40 ms | `app/main.py` · `indexes.py` · [loadtest](../loadtest/RESULTS.md) |
| A13 | Users and audit pages never load | Paginated, indexed `/users` and `/events` (with actor names) | People · Audit |
| A14 | Jobs go live empty | Server go-live gate: pay, overview, task form, assessment if on, at least one item, not a test project. Otherwise `422 go_live_checks_failed` + `unmet`; `GET /jobs/{id}/checklist` shows the same list | `PATCH /jobs/{id}` |
| A15 | Ledger shows raw ids; no payout provider | Ledger rows carry `user_name` and `job_title`, with totals by status; `payout_dispatch` pays idempotently through a stub (real provider **proposed**) | `GET /ledger` · Payouts |
| A16 | Test projects mixed in | `is_test` flag; project lists hide test projects unless `include_test=true`; test jobs cannot go live | `GET /projects?include_test=` |
| A17 | Consent labelled "Required" | The consent block renders its own sentence with one "I agree" toggle | `BlockField` consent |
| A18 | Batch language list ≠ job list | One list from `/meta/languages` for jobs, profiles, filters and validation | `domain/languages.py` |
| A19 | 5,768 unread notifications | No raw-event inbox. Staff see live counts (QC pending, oldest, p50 wait) computed by queries; the events stream is the audit trail | `GET /overview` · Audit |
