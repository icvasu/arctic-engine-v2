# Arctic v2: Legacy mapping

**The live Arctic Engine is not touched.** It keeps running and serving real jobs. v2 is a new, separate product, built for the investor and team pitch, running locally and verified end to end. It may replace the legacy product later, through the cut-over plan at the end of this page.

Sources: `label-studio-lab/re-docs/03-arctic-backend.md`, `04-arctic-frontend.md`, and `arctic engine backend/app/repositories/mongo.py` (`CORE_COLLECTIONS`).

## 1. Roles: 10 → 5

```mermaid
flowchart LR
    SA["super_admin"] --> AD["admin"]
    TA["tech_admin"] --> AD
    FI["finance"] --> AD
    AU["auditor"] --> AD
    OA["ops_admin"] --> MG["manager"]
    CA["client_admin"] --> MG
    ML["ml_engineer"] --> MG
    RV["reviewer (QC)"] --> QC["qc"]
    SQ["senior_qa"] --> RE["reviewer"]
    CO["contributor"] --> CT["contributor"]
    FU["field_uploader (web only)"] --> CT
```

| Legacy role | v2 role | Why |
|---|---|---|
| `super_admin` | admin | same powers |
| `tech_admin` | admin | ops tooling is the console "under the hood" page |
| `finance` | admin (pays), manager (approves) | two-step money control without a sixth role |
| `auditor` | admin | read-only audit is the events trail; a read-only flag is a [question](QUESTIONS.md) |
| `ops_admin` | manager | runs jobs for projects they are a member of |
| `client_admin` | manager (scoped to client projects) or dropped | no client portal in v1; exports are shared instead |
| `ml_engineer` | manager | needs data and exports, scoped by project |
| `reviewer` (legacy QC) | qc | external first-layer QC |
| `senior_qa` | reviewer | internal second layer and escalations |
| `contributor` | contributor | same |
| `field_uploader` | contributor | uploading is a job with the speech collection template |

Dead code dropped with them: role inheritance (`ROLE_INHERITANCE`), QC allotments, per-role route trees beyond the two surfaces.

## 2. Collections: legacy → 13

The research note says 42; the current `CORE_COLLECTIONS` lists 45, plus `presignedUploadSessions`. All 46 are mapped.

| Legacy collection | v2 home | Kept / merged / dropped | Why |
|---|---|---|---|
| `users` | `users` | kept | one row per person |
| `organizations` | none | dropped | single org per deployment (D20) |
| `authFlowTokens`, `authSessions`, `authIdentities`, `otpSessions`, `emailOtps` | `users.otp{hash, expires_at, tries}` + `users.password_hash`; 12 h JWT | dropped | no auth collections (D21) |
| `projects` | `projects` | kept | |
| `jobTemplates`, `jobTemplateVersions` | `templates` | merged | key + version in one collection |
| `adminJobs`, `jobs` | `jobs` | merged | one job concept with embedded config |
| `batches` | `item_import` queue row + events | dropped | a batch is an import, not an entity |
| `tasks` | `work_items` | merged | |
| `assignments` | `work_items.holder_id` | merged | holder lives on the item |
| `goldenItems` | `work_items.is_gold` + `gold_answers` | merged | gold served blind in the same stream |
| `submissions` | `attempts` (kind task) | merged | D5 |
| `transcriptionDrafts` | `attempts` (state draft) | merged | D5 |
| `assessmentAttempts` | `attempts` (kind assessment) | merged | D5 |
| `callTranscriptions` | storage JSON + URL in `payload` / `answers` | merged | big content out of Mongo (D22, proposed) |
| `reviews` | `reviews` | kept | |
| `qcReviewSegments` (in `reviews` area) | `reviews.rubric` / region tags in answers | merged | |
| `qcClipReviews` | a TTS-eval job; ratings are `attempts` | merged | QC-native eval is just a job |
| `qcAllotments` | `memberships` | merged | project scope; job scope is a question |
| `qualityGateResults` | `attempts.auto_score` | merged | |
| `assessmentSets`, `forms` | `forms` | merged | D4 |
| `formShareLinks` | public job page | dropped | Explore links replace share tokens |
| `applications` | `enrollments` + profile fields on `users` | merged | D6; profile asked once (audit C9) |
| `certifications` (offers) | `enrollments.stage` | merged | D6 |
| `proctoringSessions` | later: summary in `attempts.answers._proctoring`, media in GCS | dropped for v1 | see §3 |
| `payoutLedger` | `ledger` | kept | D10 |
| `workflowEvents`, `auditLogs` | `events` | merged | D11 |
| `genstacCallLogs` | `events` (type `call.*`) | merged | |
| `outboxEvents` | `events.dispatched` | merged | D11 |
| `workerJobs` | `queue` | kept | D11 |
| `notifications` | `event_dispatch` → WhatsApp / SMS / email | dropped | no unread-inbox pile-up (A19) |
| `assets`, `artifactPackages`, `presignedUploadSessions` | GCS objects + URLs in docs | dropped | signed URLs are stateless (D13) |
| `exports`, `downloadRequests` | export queue kind + events | dropped | D27 (proposed) |
| `modelConfigs` | config + Secret Manager | dropped | few models; env is enough |
| `consentRecords` | `consent` block answer + `consent.given` event | merged | |
| `retentionPolicies` | GCS lifecycle rules + events TTL | dropped | policy is config, not data |
| `dataSubjectRequests` | later: `dsr_erase` queue kind + events | dropped for v1 | see §3 |

## 3. Legacy features not yet in v2

| Feature | Legacy | Lands in v2 as | When |
|---|---|---|---|
| Blue Machines calling | `calling.py`, webhooks, call sweeper | `conversational_calling` template + `call_dial` block; inbound webhook on contributor-api; `call_ingest` queue kind | Phase 2 |
| ASR pipeline (Gemini, Chirp) | `call_asr`, downloads-worker | `asr_prelabel` queue kind on media-worker (Spot); output JSON in GCS; STT template seeds segments from it | Phase 2 |
| Audio quality gates (DSP, pyannote, RNNoise, VAD) | quality workers | `MicCheck` in the browser is built (D29); `media_probe` measures local WAV only; SNR/clipping gates proposed | Phase 2 |
| Proctoring | `proctoringSessions` | application flow step `proctoring`; snapshots to GCS; summary in attempt | Phase 3 |
| Apna sync (OTP + Amaterasu job publishing) | `apna_*` | v2 OTP flow is built (hashed code on `users`); real SMS delivery via Apna and job publishing via `event_dispatch` on `job.live` are proposed. `users.source` already records the Apna job id | Phase 1 (SMS), Phase 2 (publish) |
| Governance: consents, retention, DSR | `governance.py` | consent block + events; GCS lifecycle; `dsr_erase` queue kind | Phase 3 |
| Offer PDF e-sign | `pdf-lib` offers | offer terms text + accept event in v1; PDF later | Phase 3 |
| Video pipeline (probe, chunk, prelabel) | gitops `video-*` workers | `media_probe` + `video_prelabel` on Spot | Phase 2 |
| STT op-log editing, transcript diff QC view | draft operations; `TranscriptReviewPane` | whole-answer drafts are built (D23); port the ASR-vs-final diff view into the QC screen | Phase 2 |
| Indic keyboards (23 languages) | `lib/scriptKeyboards` | port into `packages/ui` text blocks (grading already keeps Devanagari combining marks) | Phase 1 |
| Field upload (resumable, IndexedDB queue) | `features/field-upload` | `audio_record` block with resumable signed upload | Phase 2 |
| QC eval (clip rating) | `qc_eval.py` | a job on the TTS evaluation template (built) | done |
| Exports, CSV downloads | exports, downloads | export queue kind per template export (proposed) | Phase 1 |
| Referrals | `/referrals` | `enrollments.application.referrer` | Phase 3 |
| Fraud check, AI evaluate | handlers | trust signals in `auto_check`; LLM-assisted checks later | Phase 3 |

## 4. Cut-over plan (only if the founder chooses to replace legacy)

```mermaid
flowchart LR
    P0["P0 Pitch<br/>v2 runs locally<br/>legacy untouched"] --> P1["P1 Pilot<br/>v2 on its own GCP project<br/>1-2 new jobs, invited contributors"]
    P1 --> P2["P2 New work on v2<br/>all new jobs start on v2<br/>legacy finishes in-flight jobs"]
    P2 --> P3["P3 Move people and money<br/>users, trust seed, open balances"]
    P3 --> P4["P4 Legacy read-only<br/>90 days, exports archived"]
    P4 --> P5["P5 Decommission"]
```

| Step | What moves | How | Rollback |
|---|---|---|---|
| P1 | nothing from legacy | separate GCP project `arctic-v2` and cluster, per `deploy/README.md` | delete the project |
| P2 | new jobs only | ops creates jobs in v2 console | keep using legacy |
| P3 | `users` (phone, email, languages); trust seeded from legacy approval rate; open balances | one-shot script reads legacy Mongo read-only; balances become opening `ledger` rows with `attempt_id = "legacy:<id>"` (unique, so re-runs are safe) | v2 rows deleted; legacy still the truth |
| P3 | historic tasks and submissions | not migrated; exported to GCS as JSONL per job | n/a |
| P4 | contributor login | DNS for contributor app points to v2; legacy UI read-only | flip DNS back |
| P5 | legacy infra | scale to zero, then delete after final export | restore from Atlas snapshot |

Rules: legacy Mongo is only ever read, never written, by migration scripts. No in-flight job moves mid-way.
