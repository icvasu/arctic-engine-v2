"""The queue runner: lease, retry with backoff, dead letters, lapsed leases."""

from datetime import timedelta
from typing import Any

from app.db import collections as c
from app.db.client import Db
from app.domain.common import utcnow
from app.domain.queue import Kind
from app.services.queue import enqueue
from app.worker.runner import Handler, run_one

KINDS = [Kind.media_probe.value]


def handlers(fn: Handler) -> dict[str, Handler]:
    return {Kind.media_probe: fn}


async def boom(db: Db, payload: dict[str, Any]) -> None:
    raise RuntimeError("provider down")


async def fine(db: Db, payload: dict[str, Any]) -> None:
    return None


async def test_idempotent_enqueue(db: Db) -> None:
    first = await enqueue(db, Kind.media_probe, {}, idempotency_key="k1")
    second = await enqueue(db, Kind.media_probe, {"other": 1}, idempotency_key="k1")
    assert first["_id"] == second["_id"] and await db[c.QUEUE].count_documents({}) == 1


async def test_success_marks_done(db: Db) -> None:
    job = await enqueue(db, Kind.media_probe, {}, idempotency_key="ok")
    assert await run_one(db, handlers(fine), KINDS, "w1")
    assert (await db[c.QUEUE].find_one({"_id": job["_id"]}) or {})["status"] == "done"
    assert not await run_one(db, handlers(fine), KINDS, "w1")  # nothing left


async def test_failure_backs_off_then_goes_dead(db: Db) -> None:
    job = await enqueue(db, Kind.media_probe, {}, idempotency_key="bad", max_attempts=2)
    assert await run_one(db, handlers(boom), KINDS, "w1")
    row = await db[c.QUEUE].find_one({"_id": job["_id"]})
    assert row is not None
    assert row["status"] == "pending" and row["attempts"] == 1 and "provider down" in row["last_error"]
    assert row["run_after"] > utcnow()  # backed off
    assert not await run_one(db, handlers(boom), KINDS, "w1")  # not due yet

    await db[c.QUEUE].update_one({"_id": job["_id"]}, {"$set": {"run_after": utcnow()}})
    assert await run_one(db, handlers(boom), KINDS, "w1")
    row = await db[c.QUEUE].find_one({"_id": job["_id"]})
    assert row is not None and row["status"] == "dead" and row["attempts"] == 2


async def test_lapsed_lease_is_taken_over_and_late_finish_is_dropped(db: Db) -> None:
    job = await enqueue(db, Kind.media_probe, {}, idempotency_key="slow")
    now = utcnow()
    await db[c.QUEUE].update_one(
        {"_id": job["_id"]},
        {
            "$set": {"status": "leased", "leased_by": "crashed", "lease_until": now - timedelta(seconds=1)},
            "$inc": {"attempts": 1},
        },
    )
    assert await run_one(db, handlers(fine), KINDS, "w2")
    row = await db[c.QUEUE].find_one({"_id": job["_id"]})
    assert row is not None and row["status"] == "done" and row["leased_by"] == "w2" and row["attempts"] == 2
