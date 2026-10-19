"""Enqueue background work. The worker (app/worker) leases and runs it."""

from datetime import datetime, timedelta
from typing import Any

from pymongo.errors import DuplicateKeyError

from app.db import collections as c
from app.db.client import Db, Doc
from app.db.tx import Session
from app.domain.common import utcnow
from app.domain.queue import Kind
from app.ids import new_id


async def enqueue(
    db: Db,
    kind: Kind,
    payload: dict[str, Any],
    *,
    idempotency_key: str,
    max_attempts: int = 5,
    delay: timedelta = timedelta(0),
    run_after: datetime | None = None,
    session: Session | None = None,
) -> Doc:
    """Insert a job once per idempotency key; a repeat returns the existing job.

    Looks before inserting: inside a transaction a duplicate-key error would abort the transaction.
    """
    if existing := await db[c.QUEUE].find_one({"idempotency_key": idempotency_key}, session=session):
        return existing
    now = utcnow()
    doc: Doc = {
        "_id": new_id("q"),
        "kind": kind.value,
        "payload": payload,
        "status": "pending",
        "run_after": run_after or now + delay,
        "attempts": 0,
        "max_attempts": max_attempts,
        "lease_until": None,
        "leased_by": None,
        "idempotency_key": idempotency_key,
        "last_error": None,
        "created_at": now,
        "updated_at": now,
        "rev": 0,
    }
    try:
        await db[c.QUEUE].insert_one(doc, session=session)
    except DuplicateKeyError:
        existing = await db[c.QUEUE].find_one({"idempotency_key": idempotency_key})
        assert existing is not None
        return existing
    return doc
