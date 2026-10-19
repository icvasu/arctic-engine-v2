from fastapi import APIRouter

from app.api.common import Cursor, DbDep, Limit
from app.api.console.deps import Staff
from app.auth import ensure_job_access, job_ids_for
from app.db import collections as c
from app.db.client import Doc
from app.db.pages import page
from app.domain.common import Page
from app.domain.events import Event
from app.services import users

router = APIRouter(prefix="/events", tags=["audit"])


@router.get("")
async def list_events(
    db: DbDep,
    user: Staff,
    ref_id: str | None = None,
    job_id: str | None = None,
    cursor: Cursor = None,
    limit: Limit = 100,
) -> Page[Event]:
    """The audit trail, newest first. Non-admins only see events of jobs in their projects."""
    query: Doc = {}
    if ref_id:
        query["ref.id"] = ref_id
    if job_id:
        await ensure_job_access(db, user, job_id)
        query["job_id"] = job_id
    scope = await job_ids_for(db, user)
    if scope is not None:  # managers/QC: only events of jobs in their projects
        query.setdefault("job_id", {"$in": scope})
    docs, next_cursor = await page(db[c.EVENTS], query, cursor=cursor, limit=limit)
    names = await users.names(db, {d["actor_id"] for d in docs})
    return Page(
        items=[Event.from_doc({**d, "actor_name": names.get(d["actor_id"])}) for d in docs],
        next_cursor=next_cursor,
    )
