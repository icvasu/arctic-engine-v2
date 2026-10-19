# Arctic v2: User flows

> Endpoints are from [CONTRACT.md](CONTRACT.md) §7. Contributor endpoints are at `/v1` on the contributor api; console endpoints are at `/v1` on the console api. Screens keep the current Arctic Engine flow: sidebar shells on both surfaces. Every flow here runs in the browser e2e journey (`web/e2e/run.mjs`) unless marked **proposed**.

| Persona (seed) | Role | Surface | Sign in |
|---|---|---|---|
| Aditi (`aditi@arctic.ai`) | Admin | console :5184 | `/admin/login`, password `arctic-demo-2026` |
| Rohan (`rohan@arctic.ai`) | Manager | console | same |
| Meera (`meera@vendor.qc`) | QC (external) | console | same |
| Kabir (`kabir@arctic.ai`) | Reviewer (internal) | console | same |
| Sana (`sana@gmail.com`), Arjun (`arjun@gmail.com`) | Contributor | contributor :5183 | `/login`, OTP `000000` locally |

## 1. Admin (Aditi)

```mermaid
flowchart LR
    A["/admin/login"] --> O["Overview<br/>GET /overview"]
    A --> P["People<br/>POST /users, PATCH /users/{id}"]
    A --> C["Projects<br/>POST /projects, is_test flag"]
    C --> D["Members<br/>PUT /projects/{id}/members"]
    D --> E["Hand over to Manager"]
    A --> F["Payouts<br/>POST /ledger/approve, POST /ledger/pay"]
    A --> G["Audit<br/>GET /events"]
    P --> H["Block a user<br/>status blocked: every token stops working"]
```

## 2. Manager (Rohan): from empty job to live and monitored

```mermaid
flowchart TB
    S["Project page"] --> N["New job popup<br/>template gallery: Voice, Video and Physical AI,<br/>LLM and RL, Vision; pick one or more"]
    N --> C["POST /projects/{id}/jobs<br/>title, language, pay, overview saved at once"]
    C --> AB["Assessment tab<br/>drag blocks, answer key, points, pass mark"]
    AB --> TB["Task tab<br/>palette = Basics + chosen templates' blocks"]
    TB --> P1["Publish forms<br/>POST .../forms/{kind}/publish"]
    P1 --> L["Lifecycle tab<br/>assessment, offer, distribution, QC layers, payment"]
    L --> Q["QC journey tab<br/>decisions, reasons, rubric, views"]
    Q --> AF["Application flow tab<br/>profile, languages, device check, consent"]
    AF --> TF["Task flow tab<br/>guidelines, warmup, work, self check"]
    TF --> D["Data tab<br/>POST /jobs/{id}/items (inline or manifest_url)"]
    D --> GL{"Go live<br/>PATCH /jobs/{id} status live"}
    GL -- "422 go_live_checks_failed" --> FIX["Checklist shows what is missing<br/>GET /jobs/{id}/checklist"]
    FIX --> GL
    GL -- "ok" --> M["Monitor<br/>Overview, funnel (GET /jobs/{id}/enrollments), QC backlog"]
```

## 3. Contributor (Sana): explore to earnings

```mermaid
flowchart TB
    E["Explore (public)<br/>GET /explore?language=&category=<br/>test jobs never shown"] --> J["Job panel<br/>pay, time, steps, requirements"]
    J --> L["/login<br/>phone or email OTP"]
    L --> AP["Application<br/>prefilled from profile<br/>POST /jobs/{id}/apply"]
    AP --> AS{"Assessment on?"}
    AS -- "yes" --> AT["Assessment<br/>mic check, same renderer<br/>POST /jobs/{id}/assessment"]
    AS -- "no" --> OF
    AT --> GR{"Result"}
    GR -- "fail, tries left" --> AT
    GR -- "fail, none left" --> RJ["Rejected"]
    GR -- "needs a human" --> WR["Waiting for QC review"]
    WR --> OF
    GR -- "pass" --> OF{"Offer on?"}
    OF -- "yes (sent automatically)" --> OA["Accept offer<br/>UPI id required<br/>POST /jobs/{id}/offer/accept"]
    OF -- "no" --> W
    OA --> W["Claim<br/>POST /jobs/{id}/claim"]
    W --> T["Task<br/>autosave shows Saved, shortcuts"]
    T --> SB["Submit<br/>POST /items/{id}/submit<br/>shows expected review time"]
    SB --> W
    SB --> FB{"QC result<br/>Submissions page"}
    FB -- "rework" --> T
    FB -- "accept" --> ER["Earnings<br/>GET /me/earnings"]
    FB -- "reject" --> FD["Feedback with reasons"]
```

```mermaid
sequenceDiagram
    autonumber
    participant S as Sana (contributor-web)
    participant A as contributor-api
    participant M as Mongo
    S->>A: POST /v1/auth/otp/request {phone or email}
    S->>A: POST /v1/auth/otp/verify {code}
    A-->>S: JWT aud=contributor
    S->>A: POST /v1/jobs/{id}/claim
    A->>M: my in-flight item, else reserve daily slot and claim atomically
    A-->>S: item
    loop debounced autosave
        S->>A: PUT /v1/items/{id}/draft
        A-->>S: saved
    end
    S->>A: POST /v1/items/{id}/submit
    A-->>S: attempt + expected_review_minutes
```

## 4. QC (Meera): queue, review, decide

```mermaid
flowchart LR
    Q["QC queue<br/>GET /qc/queue by job, kind, score band<br/>rows + pending, oldest, p50 wait"] --> NX["Start reviewing<br/>POST /qc/next<br/>reserved for me 10 min"]
    NX --> R["Review screen<br/>AttemptView: pinned blocks, item, trail, qc_journey<br/>same renderer, read-only"]
    R --> D{"Decide<br/>POST /attempts/{id}/reviews"}
    D -- "accept" --> NXT["next layer, or accepted + ledger row"]
    D -- "rework" --> RW["back to the same contributor"]
    D -- "reject" --> RQ["item back to ready<br/>contributor excluded"]
    D -- "escalate" --> RV["reviewer layer"]
    NXT --> NX
    Q --> BK["Bulk decide up to 200<br/>POST /qc/bulk"]
```

QC is blind by default: the review screen never shows who did the work. A reviewer can't decide the same attempt at two layers.

## 5. Reviewer (Kabir): second layer and assessment reviews

```mermaid
flowchart LR
    RQ["Queue, layer reviewer<br/>(can also take qc)"] --> R["Review<br/>sees the QC decision and reasons"]
    R --> D{"Decide"}
    D -- "accept" --> AC["accepted + ledger row"]
    D -- "rework" --> RW["same holder"]
    D -- "reject" --> RJ["ready, author excluded"]
    RQ --> AR["Assessment attempts<br/>manual review or nothing gradable"]
    AR --> D2{"Decide"}
    D2 -- "accept" --> OF["enrollment offered or active"]
    D2 -- "reject" --> NO["enrollment rejected"]
```

## 6. Finance and payout

```mermaid
flowchart LR
    AC["Accepted at last layer<br/>or not sampled"] --> LR{"release"}
    LR -- "on_accept" --> AP["ledger approved"]
    LR -- "weekly" --> PE["ledger pending"]
    PE --> MA["Manager or admin approves<br/>POST /ledger/approve"]
    MA --> AP
    AP --> PY["Admin pays<br/>POST /ledger/pay"]
    PY --> PD["queue payout_dispatch per row"]
    PD --> PR["Payout provider (stub; real one proposed)"]
    PR -- "ok" --> PA["paid + payout_ref"]
    PR -- "no UPI id or error" --> FA["failed"]
    FA -- "retry" --> AP
```

## 7. End to end: submit to payout

```mermaid
sequenceDiagram
    autonumber
    participant C as Contributor
    participant CA as contributor-api
    participant DB as Mongo
    participant W as worker
    participant Q as QC (Meera)
    participant R as Reviewer (Kabir)
    participant SA as console-api
    participant P as Payout stub

    C->>CA: POST /v1/items/{id}/submit
    CA->>DB: item in_qc, attempt submitted (stage qc), event
    CA->>DB: queue auto_check (gold items only)
    CA-->>C: 200 + expected review time
    W->>DB: lease auto_check
    W->>DB: auto_score, trust EWMA, event
    Q->>SA: POST /v1/qc/next
    SA->>DB: set review_lease on the oldest attempt
    Q->>SA: POST /v1/attempts/{id}/reviews accept
    SA->>DB: attempt stage reviewer, review row, item in_review, event
    R->>SA: POST /v1/attempts/{id}/reviews accept
    SA->>DB: attempt accepted, review row, item accepted, ledger row (unique attempt_id), event
    Note over SA,DB: release weekly creates the row pending, approved later
    SA->>DB: POST /v1/ledger/pay → queue payout_dispatch per row
    W->>DB: lease payout_dispatch
    W->>P: send (UPI id from users)
    P-->>W: stub reference
    W->>DB: ledger paid + payout_ref, event
    W->>DB: event_dispatch marks events dispatched (delivery proposed)
```
