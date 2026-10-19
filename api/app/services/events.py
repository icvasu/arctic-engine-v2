"""The audit trail + outbox. Every mutating service call writes one row here."""

from typing import Any

from app.db import collections as c
from app.db.client import Db
from app.db.tx import Session
from app.domain.common import utcnow
from app.ids import new_id


async def emit(
    db: Db,
    type_: str,
    *,
    actor_id: str | None,
    ref: tuple[str, str],
    job_id: str | None = None,
    data: dict[str, Any] | None = None,
    session: Session | None = None,
) -> None:
    collection, ref_id = ref
    await db[c.EVENTS].insert_one(
        {
            "_id": new_id("evt"),
            "type": type_,
            "actor_id": actor_id,
            "ref": {"collection": collection, "id": ref_id},
            "job_id": job_id,
            "data": data or {},
            "dispatched": False,
            "created_at": utcnow(),
        },
        session=session,
    )
