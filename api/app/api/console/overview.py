from fastapi import APIRouter

from app.api.common import DbDep
from app.api.console.deps import Staff
from app.auth import job_ids_for
from app.db import collections as c
from app.db.client import Doc
from app.domain.jobs import Overview
from app.services import ledger, qc

router = APIRouter(tags=["overview"])


@router.get("/overview")
async def overview(db: DbDep, user: Staff) -> Overview:
    """Headline numbers, scoped to the caller's projects, from the same queries the pages use."""
    scope = await job_ids_for(db, user)
    in_scope: Doc = {} if scope is None else {"job_id": {"$in": scope}}
    jobs_scope: Doc = {} if scope is None else {"_id": {"$in": scope}}
    queue = await qc.queue_stats(db, user)
    totals = await ledger.totals(db, in_scope)
    active = await db[c.ENROLLMENTS].distinct("user_id", {**in_scope, "stage": "active"})
    return Overview(
        live_jobs=await db[c.JOBS].count_documents({**jobs_scope, "status": "live"}),
        active_contributors=len(active),
        qc_pending=queue["pending"],
        qc_oldest_age_s=queue["oldest_age_s"],
        qc_p50_wait_s=queue["p50_wait_s"],
        approved_paise=totals.approved,
        paid_paise=totals.paid,
    )
