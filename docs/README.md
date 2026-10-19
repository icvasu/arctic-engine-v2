# Arctic v2 docs

Arctic v2 is a clean rebuild of the Arctic Engine data-labelling platform, aimed at Scale-AI-class work. It is a **new, separate product** for the investor and team pitch. It runs locally and is verified end to end: api tests, a browser journey across all four roles (`web/e2e/run.mjs`), and a load test ([`loadtest/RESULTS.md`](../loadtest/RESULTS.md): 188–209 claims/s on one laptop, 0 double claims, ledger = accepted). The live Arctic Engine is untouched and keeps running. Quick start: [../README.md](../README.md).

## Read in this order

| Doc | What it answers | Read time |
|---|---|---|
| [CONTRACT.md](CONTRACT.md) | The data and API contract: 13 collections, indexes, state machines, claim, endpoints, queue kinds. **Owned by the builders; the source of truth.** | 10 min |
| [HLD.md](HLD.md) | System context, two surfaces, components, sync and async paths, security, observability, scale numbers, cost | 10 min |
| [LLD.md](LLD.md) | Code layout, service functions, state diagrams, claim / submit / QC algorithms, idempotency, errors, frontend modules | 15 min |
| [DB.md](DB.md) | ER diagram, each collection, adding a template (video and CV worked), what we will never do | 10 min |
| [FLOWS.md](FLOWS.md) | Journeys for every role, and submit → QC → ledger → payout end to end | 8 min |
| [DECISIONS.md](DECISIONS.md) | D1–D37 with a one-line defence and a built / proposed status, including fixes from the live e2e run | 8 min |
| [AUDIT_FIXES.md](AUDIT_FIXES.md) | The 37 issues found in the live product and how v2 removes each | 6 min |
| [LEGACY_MAPPING.md](LEGACY_MAPPING.md) | Legacy roles and collections → v2; features still to port; cut-over plan | 8 min |
| [QUESTIONS.md](QUESTIONS.md) | Open questions, each with the default we build with | 4 min |

## The product in one minute

```mermaid
flowchart LR
    T["Templates<br/>voice, video and physical AI,<br/>LLM and RL, vision"] --> J["Job<br/>builders + lifecycle"]
    J --> F["Funnel<br/>apply, assess, offer"]
    F --> W["Work<br/>claim, label, submit"]
    W --> Q["Quality<br/>gold, QC, reviewer"]
    Q --> P["Pay<br/>ledger, UPI payout"]
    Q -. "trust score" .-> W
```

| | |
|---|---|
| **What it does** | Hires, tests, routes, checks and pays a crowd of 1 lakh+ contributors who label voice, video, robot, LLM and image data. |
| **Work types (13 templates)** | STT transcription, TTS evaluation, voice cloning, speech collection, voice-agent calling QA, video segmentation, egocentric actions, robot trajectory review, RLHF pairwise, SFT writing, response ranking, bounding boxes, image classification. |
| **How a job gets its powers** | A manager picks one or more templates. Each unlocks builder blocks, QC screens, a quality metric and export formats. |
| **Inside a job** | Overview, Assessment builder, Task builder (drag and drop), Job lifecycle, QC journey, Application flow, Task flow, Data. Going live is gated by a server checklist. |
| **Quality** | Hidden gold items set a trust score per contributor; QC then reviewer layers with a 10-minute review lease and bulk decisions; rework goes back to the same person. |
| **Money** | Append-only ledger in paise; paid on accept or weekly via UPI. |
| **Why it scales cheaply** | 13 fixed collections, one atomic claim query, media never through the api, workers that scale to zero. Infra ≈ ₹0.3 per item. |
| **Two surfaces** | Contributor app (public, phone or email OTP) and Console (staff, email + password, behind IAP). One codebase, `API_SURFACE` picks the routes. |
