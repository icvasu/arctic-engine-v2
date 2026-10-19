# Load test results

Run on 2026-10-19 on one laptop (Apple M1 Pro, 10 cores). The same machine ran everything: MongoDB 8.2 (single-node replica set), the contributor API (4 uvicorn workers), the console API (2 workers), the background worker, both Vite dev servers, and the load generator. All traffic went through the public HTTP API only. Raw JSON for each run is in `results/`.

## What it exercises

| Who | Loop |
|---|---|
| Contributors | Sign up by OTP → apply → repeatedly claim → save draft → submit; 10% of loops also browse Explore |
| QC team (one account each, members of the project) | `qc/next` (leased item) → accept |

After each run the script checks:
- **No double claims:** no item is ever in progress for two people at once.
- **Money integrity:** ledger rows for the job equal the job's accepted tasks, so nobody is paid twice and no accepted task goes unpaid.

## Results

| Run | Contributors / reviewers / items | Duration | Claims/s | Submits/s | QC decisions/s | Claim p50 / p95 | Submit p50 / p95 | Errors | Double claims | Ledger = accepted |
|---|---|---|---|---|---|---|---|---|---|---|
| A | 200 / 8 / 3,000 | 46 s | 188 | 65 | 51 | 40 / 354 ms | 293 / 450 ms | 0 | 0 | – |
| B | 400 / 12 / 6,000 | 61 s | 209 | 98 | 15 | 279 / 863 ms | 762 / 1,112 ms | 0 | 0 | 927 = 927 ✓ |
| C · with transactions | 200 / 8 / 3,000 | 46 s | 188 | 65 | 65 | 39 / 298 ms | 281 / 362 ms | 0 | 0 | 3,000 = 3,000 ✓ |

- In run A, the backlog of 3,000 items was worked through completely in 46 s.
- Run C was made after submit and QC decide were wrapped in MongoDB transactions (D36). Every one of the 3,000 items was submitted **and** QC-accepted within the 46 s, with exactly one ledger row each. Throughput matched run A, so the transactions cost no measurable speed here.
- In run B, all 6,000 items were submitted in 61 s. The laptop's CPU was saturated (the load generator alone runs 412 concurrent clients), so latency rose and the QC loop got less CPU. Run B shows that **correctness holds under saturation**, not the latency target.

## What this means for 1 lakh+ active contributors

- **Demand at peak.** With 1 lakh active contributors, 10% working at once, and about 3 minutes per task, peak demand is about **55 claims/s and 55 submits/s** (the arithmetic is in `docs/HLD.md` §Scale).
- **What one laptop sustained.** 188–209 claims/s and 65–98 submits/s on a shared CPU. That's already above the 1-lakh peak before any horizontal scaling.
- **How production scales.** The contributor API is stateless and scales horizontally (HPA 3→60 pods). MongoDB Atlas runs on dedicated hardware: M30 at launch, M50 next, then sharding on `job_id` (see `docs/DB.md`).
- **Why the hot paths stay cheap.** Claim is one indexed `findOneAndUpdate`; submit is two indexed writes plus an outbox event. Nothing scans a collection.
- **Latency targets** (claim p99 < 150 ms, submit p99 < 250 ms) come from production sizing, not this laptop; run A's p50s (40 ms claim) show the per-request cost is small.

## A finding the test caught (and was fixed)

The first run fired every OTP request in the same millisecond, which put `otp/request` at a 1.3 s p50. A single request takes about 20 ms (it uses an HMAC, not a slow password hash). The script now ramps sign-ups over 5 s, as real traffic arrives.

## Reproduce

```bash
make dev            # or start the APIs however you like
cd api && API_SURFACE=contributor uv run uvicorn app.main:app --port 8100 --workers 4 &
cd api && API_SURFACE=console     uv run uvicorn app.main:app --port 8101 --workers 2 &
uv run --no-project --with httpx python loadtest/run.py --contributor http://localhost:8100 --console http://localhost:8101 \
  --users 200 --reviewers 8 --items 3000 --seconds 45
cd api && uv run python -m app.seed --reset   # clean demo data afterwards
```
