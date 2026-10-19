from fastapi import APIRouter

from app.api.common import Cursor, DbDep, Limit
from app.api.console.deps import Admin, Manager
from app.auth import ensure_job_access, job_ids_for
from app.db import collections as c
from app.db.client import Doc
from app.db.pages import page
from app.domain.ledger import IdsIn, LedgerEntry, LedgerPage, LedgerStatus, MoveResult
from app.services import ledger, users

router = APIRouter(prefix="/ledger", tags=["payouts"])


@router.get("")
async def list_ledger(
    db: DbDep,
    user: Manager,
    status: LedgerStatus | None = None,
    job_id: str | None = None,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> LedgerPage:
    query: Doc = {}
    if job_id:
        await ensure_job_access(db, user, job_id)
        query["job_id"] = job_id
    elif (scope := await job_ids_for(db, user)) is not None:
        query["job_id"] = {"$in": scope}
    totals = await ledger.totals(db, query)  # totals ignore the status filter: they *are* the per-status split
    if status:
        query["status"] = status
    docs, next_cursor = await page(db[c.LEDGER], query, cursor=cursor, limit=limit)
    names = await users.names(db, {d["user_id"] for d in docs})
    titles = await users.job_titles(db, {d["job_id"] for d in docs})
    rows = [
        LedgerEntry.from_doc({**d, "user_name": names.get(d["user_id"]), "job_title": titles.get(d["job_id"])})
        for d in docs
    ]
    return LedgerPage(items=rows, next_cursor=next_cursor, totals=totals)


@router.post("/approve")
async def approve(body: IdsIn, db: DbDep, user: Manager) -> MoveResult:
    moved, skipped = await ledger.approve(db, user, body.ids, await job_ids_for(db, user))
    return MoveResult(moved=moved, skipped=skipped)


@router.post("/pay")
async def pay(body: IdsIn, db: DbDep, user: Admin) -> MoveResult:
    """Queues one payout per approved row; the payout worker marks them paid or failed."""
    queued, skipped = await ledger.pay(db, user, body.ids)
    return MoveResult(moved=queued, skipped=skipped)
