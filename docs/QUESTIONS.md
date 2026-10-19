# Arctic v2: Open questions for the founder

Each question has a default we build with, so nothing is blocked. "Built" means the default is already in the code. Change the default and we change the build. The top 5 come first.

## Top 5

| # | Question | Default we picked | Why it matters |
|---|---|---|---|
| Q1 | Is trust **one number per person**, or per (person, template), e.g. great at Hindi STT but new to video? | One `users.trust`, EWMA on gold with weight 0.2 (built); per-template trust later on the enrollment | Drives sampling, promotion and auto-removal (D15) |
| Q2 | What removes a contributor automatically? | Nothing yet: admins block users by hand (built). Proposed rule: trust < 40 after ≥ 10 gold items → enrollment `removed` | Too strict loses people, too loose lets bad data through |
| Q3 | Which payout provider, and do we handle TDS / PAN in v1? | UPI id required at offer accept and a stub provider (built); PAN in the `documents` application step and TDS later | Real money; legal exposure |
| Q4 | Do we pay for rework and rejected work? | Pay once, only on final accept; rework unpaid until accepted; reject unpaid (built) | Sets contributor trust and cost per item |
| Q5 | Will v2 ever serve other companies as SaaS (multi-org)? | No: one org per deployment, clients isolated by project (D20, built) | Adding `organization_id` later touches every query |

## Quality and QC

| # | Question | Default |
|---|---|---|
| Q6 | Gold rate per job? | 5% of items, spread through `seq` |
| Q7 | Can trusted contributors skip QC (lower sample rate)? | Not built: one sample rate per job. Proposed: trust ≥ 85 → job rate ÷ 3, never below 10% |
| Q8 | Can QC fix answers (`allow_fix`) instead of sending rework? | Off, and removed from the UI for now; later, reviewer layer only, saved as a new attempt |
| Q9 | Consensus jobs: review each attempt or merge first? | Review each attempt (built); `consensus_merge` worker proposed |
| Q10 | How many rejections before an item is pulled? | No limit yet; each reject excludes that author. Proposed: after 3 rejects, park the item for a reviewer |
| Q11 | Should QC scope be finer than project (per job)? | Project only (memberships) |
| Q12 | Are contributors told who reviewed them? | No; reviews are blind both ways by default |

## Workforce and funnel

| # | Question | Default |
|---|---|---|
| Q13 | Assessment retakes: how many and how soon? | `max_attempts` 2, no cool-down |
| Q14 | Offer: auto-send on pass, or manager approves? | Auto-send (built); a manual offer step is proposed |
| Q15 | Daily cap per contributor? | 200 tasks per job per day |
| Q16 | Claim lease length? | 4 hours; rework holds reset the lease |
| Q17 | Audio-minute pay: measured from file duration? | Yes: `payload.meta.duration_s / 60` from `media_probe`; 3 minutes when unprobed (built) |

## Platform and ops

| # | Question | Default |
|---|---|---|
| Q18 | Data residency: India only? | Yes, asia-south1 for Mongo, GCS and compute |
| Q19 | Auditor: separate read-only access? | Admin only; read-only flag later if a client asks |
| Q20 | Client portal (client_admin) in v1? | No; clients get exports and a shared report |
| Q21 | Event retention 400 days enough for disputes and audits? | Yes; older events archived to GCS JSONL |
| Q22 | Console login: email + password only, or add SSO? | Email + password (built) behind IAP (deploy); reading IAP identity or Google SSO later |
| Q23 | Who gets notified, on which channel? | Contributors: WhatsApp then SMS; staff: email digest only |
| Q24 | Does the pitch demo need Blue Machines calling live? | No; calling template runs with a recorded sample |
| Q26 | Which SMS / WhatsApp provider sends OTPs? | Not built; locally the code is `000000`. Default: Apna's OTP service |
