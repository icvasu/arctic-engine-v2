"""Lease → run → done | retry with backoff | dead. Mongo is the source of truth; no broker needed."""

import logging
import random
import socket
from collections.abc import Awaitable, Callable
from datetime import timedelta
from typing import Any

from pymongo import ReturnDocument

from app.db import collections as c
from app.db.client import Db, Doc
from app.domain.common import utcnow

Handler = Callable[[Db, dict[str, Any]], Awaitable[None]]

LEASE = timedelta(minutes=5)
BASE_BACKOFF_S = 5.0
MAX_BACKOFF_S = 3600.0

log = logging.getLogger("app.worker")


def worker_id() -> str:
    return f"{socket.gethostname()}:{random.randrange(1 << 32):08x}"


def backoff(attempts: int) -> timedelta:
    """Exponential with full jitter: up to 5s, 10s, 20s … capped at an hour."""
    ceiling = min(MAX_BACKOFF_S, BASE_BACKOFF_S * 2 ** (attempts - 1))
    return timedelta(seconds=random.uniform(ceiling / 2, ceiling))


async def lease(db: Db, kinds: list[str], me: str) -> Doc | None:
    """Take one runnable job: pending and due, or leased by a worker whose lease lapsed."""
    now = utcnow()
    return await db[c.QUEUE].find_one_and_update(
        {
            "kind": {"$in": kinds},
            "$or": [
                {"status": "pending", "run_after": {"$lte": now}},
                {"status": "leased", "lease_until": {"$lt": now}},
            ],
        },
        {
            "$set": {"status": "leased", "lease_until": now + LEASE, "leased_by": me, "updated_at": now},
            "$inc": {"attempts": 1, "rev": 1},
        },
        sort=[("run_after", 1)],
        return_document=ReturnDocument.AFTER,
    )


async def _finish(db: Db, job: Doc, me: str, fields: Doc) -> None:
    # Only the current lease holder may finish; a lapsed worker's late result is dropped.
    await db[c.QUEUE].update_one(
        {"_id": job["_id"], "status": "leased", "leased_by": me},
        {"$set": {**fields, "lease_until": None, "updated_at": utcnow()}, "$inc": {"rev": 1}},
    )


async def run_one(db: Db, handlers: dict[str, Handler], kinds: list[str], me: str) -> bool:
    """Run at most one job. Returns False when there was nothing to do."""
    job = await lease(db, kinds, me)
    if job is None:
        return False
    if job["attempts"] > job["max_attempts"]:  # it keeps dying mid-run (crash loop)
        await _finish(db, job, me, {"status": "dead", "last_error": "lease expired too many times"})
        return True
    try:
        await handlers[job["kind"]](db, job["payload"])
    except Exception as exc:
        error = f"{type(exc).__name__}: {exc}"
        if job["attempts"] >= job["max_attempts"]:
            log.error("job dead", extra={"job_id": job["_id"], "kind": job["kind"], "error": error})
            await _finish(db, job, me, {"status": "dead", "last_error": error})
        else:
            delay = backoff(job["attempts"])
            log.warning(
                "job failed; retrying",
                extra={
                    "job_id": job["_id"],
                    "kind": job["kind"],
                    "error": error,
                    "retry_in_s": delay.total_seconds(),
                },
            )
            await _finish(db, job, me, {"status": "pending", "last_error": error, "run_after": utcnow() + delay})
        return True
    await _finish(db, job, me, {"status": "done", "last_error": None})
    log.info("job done", extra={"job_id": job["_id"], "kind": job["kind"]})
    return True
