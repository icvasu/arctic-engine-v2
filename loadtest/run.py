"""Load test for the hot paths, through the public API only (no DB shortcuts).

Setup (console API): admin creates a project and a job with no assessment/offer, publishes a one-block task
form, imports work items, and goes live. Contributors sign up by OTP (local dev code) and apply, becoming
active immediately.

Load: every virtual contributor loops claim -> save draft -> submit; reviewers loop qc/next -> accept.
Explore is hit alongside. Reports throughput and p50/p95/p99 per endpoint, plus correctness checks
(no item claimed twice, every accepted attempt has exactly one ledger row).

Run (API on :8000 contributor, :8001 console, or one `all` API for both):
    uv run --with httpx loadtest/run.py --users 300 --reviewers 10 --items 5000 --seconds 60
"""

import argparse
import asyncio
import json
import random
import statistics
import time
from collections import defaultdict
from pathlib import Path

import httpx

PASSWORD = "loadtest-only-2026"
LAT: dict[str, list[float]] = defaultdict(list)
ERR: dict[str, int] = defaultdict(int)
CLAIMED: dict[str, str] = {}  # item_id -> user; a second claimer of the same in-flight item is a bug
DOUBLE_CLAIMS: list[str] = []


async def call(c: httpx.AsyncClient, name: str, method: str, url: str, **kw) -> httpx.Response:
    t = time.perf_counter()
    r = await c.request(method, url, **kw)
    LAT[name].append((time.perf_counter() - t) * 1000)
    if r.status_code >= 400:
        ERR[f"{name} {r.status_code}"] += 1
    return r


def pct(xs: list[float], p: float) -> float:
    return statistics.quantiles(xs, n=100)[int(p) - 1] if len(xs) >= 2 else (xs[0] if xs else 0.0)


async def setup(console: str, items: int, reviewers: int) -> tuple[str, list[str]]:
    async with httpx.AsyncClient(base_url=console, timeout=60) as c:
        tok = (await c.post("/v1/auth/login", json={"email": "aditi@arctic.ai", "password": "arctic-demo-2026"})).raise_for_status().json()
        c.headers["Authorization"] = f"Bearer {tok['access_token']}"
        templates = (await c.get("/v1/templates")).raise_for_status().json()
        tpl = next(t for t in templates if t["key"] == "image_classification")
        proj = (await c.post("/v1/projects", json={"name": f"Load test {int(time.time())}", "client": "loadtest", "description": "", "is_test": False})).raise_for_status().json()
        job = (
            await c.post(
                f"/v1/projects/{proj['id']}/jobs",
                json={
                    "title": "Load test: label images",
                    "summary": "Synthetic job for the load test.",
                    "language": "en",
                    "template_ids": [tpl["id"]],
                    "est_minutes": 1,
                    "location": "Remote",
                    "overview": [{"title": "What you'll do", "body": "Pick a label."}],
                    "requirements": [],
                    "payment": {"rate_inr": 2, "unit": "task"},
                },
            )
        ).raise_for_status().json()
        lifecycle = job["lifecycle"] | {
            "assessment": job["lifecycle"]["assessment"] | {"enabled": False},
            "offer": job["lifecycle"]["offer"] | {"enabled": False},
            "tasks": job["lifecycle"]["tasks"] | {"daily_cap": 100000},
            "qc": job["lifecycle"]["qc"] | {"layers": ["qc"], "sample_rate": 100},
        }
        job = (await c.patch(f"/v1/jobs/{job['id']}", json={"rev": job["rev"], "lifecycle": lifecycle})).raise_for_status().json()
        block = {"id": "b1", "type": "image_classify", "label": "Label", "required": True, "options": ["Street", "Indoor", "Nature"]}
        (await c.put(f"/v1/jobs/{job['id']}/forms/task", json={"blocks": [block]})).raise_for_status()
        (await c.post(f"/v1/jobs/{job['id']}/forms/task/publish")).raise_for_status()
        for start in range(0, items, 1000):
            batch = [{"payload": {"image_url": "/samples/sample.jpg", "n": i}} for i in range(start, min(items, start + 1000))]
            (await c.post(f"/v1/jobs/{job['id']}/items", json={"items": batch})).raise_for_status()
        job = (await c.get(f"/v1/jobs/{job['id']}")).raise_for_status().json()
        (await c.patch(f"/v1/jobs/{job['id']}", json={"rev": job["rev"], "status": "live"})).raise_for_status()
        # A QC vendor team: one account per reviewer, all members of the project.
        tag = int(time.time())
        emails = [f"qc{i}-{tag}@loadtest.example.com" for i in range(reviewers)]
        ids = []
        for e in emails:
            u = (await c.post("/v1/users", json={"email": e, "name": e.split("@")[0], "role": "qc", "password": PASSWORD})).raise_for_status().json()
            ids.append(u["id"])
        (await c.put(f"/v1/projects/{proj['id']}/members", json={"user_ids": ids})).raise_for_status()
        return job["id"], emails


async def contributor(base: str, job_id: str, n: int, users: int, stop: float, done: list[int]) -> None:
    await asyncio.sleep(5 * n / users)  # 5 s ramp-up: real sign-ups arrive spread out, not in one millisecond
    async with httpx.AsyncClient(base_url=base, timeout=30) as c:
        email = f"load{n}-{int(time.time())}@loadtest.example.com"
        await call(c, "otp.request", "POST", "/v1/auth/otp/request", json={"email": email})
        r = await call(c, "otp.verify", "POST", "/v1/auth/otp/verify", json={"email": email, "code": "000000"})
        if r.status_code != 200:
            return  # counted in ERR by call()
        c.headers["Authorization"] = f"Bearer {r.json()['access_token']}"
        await call(c, "apply", "POST", f"/v1/jobs/{job_id}/apply", json={"application": {}, "languages": ["en"]})
        while time.time() < stop:
            if random.random() < 0.1:
                await call(c, "explore", "GET", "/v1/explore", params={"language": "en"})
            r = await call(c, "claim", "POST", f"/v1/jobs/{job_id}/claim")
            if r.status_code == 204:
                await asyncio.sleep(1)
                continue
            if r.status_code != 200:
                await asyncio.sleep(0.5)
                continue
            item = r.json()["item"]["id"]
            if CLAIMED.get(item, email) != email:
                DOUBLE_CLAIMS.append(item)
            CLAIMED[item] = email
            answers = {"b1": random.choice(["Street", "Indoor", "Nature"])}
            await call(c, "draft", "PUT", f"/v1/items/{item}/draft", json={"answers": answers})
            r = await call(c, "submit", "POST", f"/v1/items/{item}/submit", json={"answers": answers})
            if r.status_code == 200:
                done[0] += 1
                CLAIMED.pop(item, None)


async def reviewer(console: str, email: str, stop: float, decided: list[int]) -> None:
    async with httpx.AsyncClient(base_url=console, timeout=30) as c:
        tok = (await c.post("/v1/auth/login", json={"email": email, "password": PASSWORD})).json()
        c.headers["Authorization"] = f"Bearer {tok['access_token']}"
        while time.time() < stop:
            r = await call(c, "qc.next", "POST", "/v1/qc/next", json={"layer": "qc", "kind": "task"})
            if r.status_code != 200:
                await asyncio.sleep(0.5)
                continue
            aid = r.json()["attempt"]["id"]
            r = await call(c, "qc.decide", "POST", f"/v1/attempts/{aid}/reviews", json={"decision": "accept"})
            if r.is_success:
                decided[0] += 1


async def money_check(console: str, job_id: str) -> tuple[int, int]:
    """Every accepted task must have exactly one ledger row (pay once, never twice)."""
    async with httpx.AsyncClient(base_url=console, timeout=60) as c:
        tok = (await c.post("/v1/auth/login", json={"email": "aditi@arctic.ai", "password": "arctic-demo-2026"})).json()
        c.headers["Authorization"] = f"Bearer {tok['access_token']}"
        rows, cursor = 0, None
        while True:
            page = (await c.get("/v1/ledger", params={"job_id": job_id, "limit": 100, **({"cursor": cursor} if cursor else {})})).json()
            rows += len(page["items"])
            if not (cursor := page["next_cursor"]):
                break
        accepted = (await c.get(f"/v1/jobs/{job_id}")).json()["stats"]["accepted"]
        return rows, accepted


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--contributor", default="http://localhost:8000")
    ap.add_argument("--console", default="http://localhost:8001")
    ap.add_argument("--users", type=int, default=200)
    ap.add_argument("--reviewers", type=int, default=8)
    ap.add_argument("--items", type=int, default=5000)
    ap.add_argument("--seconds", type=int, default=60)
    a = ap.parse_args()

    print(f"setup: job with {a.items} items …")
    job_id, qc_emails = await setup(a.console, a.items, a.reviewers)
    stop = time.time() + a.seconds
    done, decided = [0], [0]
    t0 = time.time()
    await asyncio.gather(
        *(contributor(a.contributor, job_id, i, a.users, stop, done) for i in range(a.users)),
        *(reviewer(a.console, e, stop, decided) for e in qc_emails),
    )
    secs = time.time() - t0

    rows = []
    print(f"\n{a.users} contributors + {a.reviewers} reviewers for {secs:.0f}s")
    print(f"{'endpoint':<12}{'calls':>8}{'rps':>8}{'p50 ms':>9}{'p95 ms':>9}{'p99 ms':>9}")
    for name, xs in sorted(LAT.items()):
        row = {"endpoint": name, "calls": len(xs), "rps": len(xs) / secs, "p50": pct(xs, 50), "p95": pct(xs, 95), "p99": pct(xs, 99)}
        rows.append(row)
        print(f"{name:<12}{row['calls']:>8}{row['rps']:>8.1f}{row['p50']:>9.1f}{row['p95']:>9.1f}{row['p99']:>9.1f}")
    print(f"\nsubmitted {done[0]} · QC decided {decided[0]} · errors {dict(ERR) or 'none'} · double claims {len(DOUBLE_CLAIMS)}")
    ledger_rows, accepted = await money_check(a.console, job_id)
    print(f"integrity: {accepted} accepted tasks · {ledger_rows} ledger rows · {'OK' if ledger_rows == accepted else 'MISMATCH'}")
    out = Path(__file__).parent / "results"
    out.mkdir(exist_ok=True)
    (out / f"run-{int(t0)}.json").write_text(
        json.dumps({"args": vars(a), "seconds": secs, "rows": rows, "submitted": done[0], "decided": decided[0], "errors": ERR, "double_claims": DOUBLE_CLAIMS}, indent=2)
    )


if __name__ == "__main__":
    asyncio.run(main())
