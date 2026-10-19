"""Money. One row per accepted task attempt (unique attempt_id), integer paise, totals always aggregated."""

from typing import Any

from pymongo.errors import DuplicateKeyError

from app.db import collections as c
from app.db.client import Db, Doc
from app.db.tx import Session, in_transaction
from app.domain.common import utcnow
from app.domain.ledger import Totals
from app.domain.queue import Kind
from app.ids import new_id
from app.services.events import emit
from app.services.queue import enqueue
from app.services.transitions import frozen, try_move

LEDGER_TRANSITIONS = frozen(
    {
        "pending": {"approved"},
        "approved": {"paid", "failed"},
        "failed": {"approved"},  # retry
        "paid": set(),
    }
)

# Fallback units when the item carries no measured duration (same numbers as the prototype).
DEFAULT_AUDIO_MINUTES = 3.0
DEFAULT_HOURS = 0.25


def units_for(job: Doc, item: Doc | None) -> float:
    unit = job["lifecycle"]["payment"]["unit"]
    if unit == "task":
        return 1.0
    duration_s = ((item or {}).get("payload", {}).get("meta") or {}).get("duration_s")
    if unit == "audio_minute":
        return round(duration_s / 60, 2) if duration_s else DEFAULT_AUDIO_MINUTES
    return DEFAULT_HOURS


async def transition_ledger(
    db: Db,
    row_id: str,
    to: str,
    *,
    actor_id: str | None,
    query: Doc | None = None,
    set_: Doc | None = None,
    session: Session | None = None,
) -> Doc | None:
    """The ledger state machine. Returns None when the row is not in a state that can move to `to`."""
    doc = await try_move(
        db[c.LEDGER],
        LEDGER_TRANSITIONS,
        {"_id": row_id, **(query or {})},
        to,
        field="status",
        set_=set_,
        session=session,
    )
    if doc is not None:
        await emit(
            db,
            f"ledger.{to}",
            actor_id=actor_id,
            ref=(c.LEDGER, row_id),
            job_id=doc["job_id"],
            data={"amount_paise": doc["amount_paise"]},
            session=session,
        )
    return doc


async def create_for_attempt(
    db: Db, attempt: Doc, job: Doc, item: Doc | None, *, actor_id: str | None, session: Session | None = None
) -> Doc | None:
    """Create the money row for an accepted task attempt, exactly once. Safe to call again.

    Looks before inserting (inside a transaction a duplicate-key error would abort it); the unique
    `attempt_id` index still settles a race between two writers outside a transaction.
    """
    payment = job["lifecycle"]["payment"]
    if attempt["kind"] != "task" or not payment["enabled"]:
        return None
    if existing := await db[c.LEDGER].find_one({"attempt_id": attempt["_id"]}, session=session):
        return existing
    units = units_for(job, item)
    now = utcnow()
    row: Doc = {
        "_id": new_id("led"),
        "user_id": attempt["user_id"],
        "job_id": job["_id"],
        "attempt_id": attempt["_id"],
        "units": units,
        "rate_inr": payment["rate_inr"],
        "amount_paise": round(payment["rate_inr"] * 100 * units),
        "status": "approved" if payment["release"] == "on_accept" else "pending",
        "payout_ref": None,
        "created_at": now,
        "updated_at": now,
        "rev": 0,
    }
    try:
        await db[c.LEDGER].insert_one(row, session=session)
    except DuplicateKeyError:
        return await db[c.LEDGER].find_one({"attempt_id": attempt["_id"]}, session=session)
    await emit(
        db,
        "ledger.created",
        actor_id=actor_id,
        ref=(c.LEDGER, row["_id"]),
        job_id=job["_id"],
        data={"amount_paise": row["amount_paise"], "status": row["status"]},
        session=session,
    )
    return row


async def approve(db: Db, actor: Doc, ids: list[str], job_ids: list[str] | None) -> tuple[list[str], dict[str, str]]:
    """One transaction per row: a failure on one row never undoes the others."""
    scope: Doc = {} if job_ids is None else {"job_id": {"$in": job_ids}}
    moved, skipped = [], {}
    for row_id in ids:

        async def move_row(session: Session, row_id: str = row_id) -> Doc | None:
            return await transition_ledger(db, row_id, "approved", actor_id=actor["_id"], query=scope, session=session)

        if await in_transaction(db, move_row):
            moved.append(row_id)
        else:
            skipped[row_id] = "not found, not yours, or not pending/failed"
    return moved, skipped


async def pay(db: Db, actor: Doc, ids: list[str]) -> tuple[list[str], dict[str, str]]:
    """Queue a payout per approved row (one transaction each). `payout_dispatch` moves it to paid/failed."""
    queued, skipped = [], {}
    for row_id in dict.fromkeys(ids):

        async def request(session: Session, row_id: str = row_id) -> str | None:
            row = await db[c.LEDGER].find_one({"_id": row_id}, session=session)
            if row is None:
                return "not found"
            if row["status"] != "approved":
                return f"status is {row['status']}"
            # rev in the key: a retry after `failed → approved` is a new payout, a double click is not.
            await enqueue(
                db,
                Kind.payout_dispatch,
                {"ledger_id": row_id},
                idempotency_key=f"payout:{row_id}:{row['rev']}",
                session=session,
            )
            await emit(
                db,
                "ledger.pay_requested",
                actor_id=actor["_id"],
                ref=(c.LEDGER, row_id),
                job_id=row["job_id"],
                session=session,
            )
            return None

        if reason := await in_transaction(db, request):
            skipped[row_id] = reason
        else:
            queued.append(row_id)
    return queued, skipped


async def totals(db: Db, query: Doc) -> Totals:
    out: dict[str, Any] = {}
    async for row in await db[c.LEDGER].aggregate(
        [{"$match": query}, {"$group": {"_id": "$status", "paise": {"$sum": "$amount_paise"}}}]
    ):
        out[row["_id"]] = row["paise"]
    return Totals(**out, total=sum(out.values()))
