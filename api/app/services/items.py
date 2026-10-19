"""Importing work items: inline (≤1000) or from a JSONL manifest via the `item_import` worker."""

from typing import Any

from pymongo import ReturnDocument

from app.db import collections as c
from app.db.client import Db, Doc
from app.domain.common import utcnow
from app.domain.queue import Kind
from app.domain.work import ImportRow
from app.errors import Conflict, ValidationFailed
from app.ids import new_id
from app.services.events import emit
from app.services.forms import job_templates
from app.services.queue import enqueue

MEDIA_FIELDS = ("audio_url", "video_url", "image_url")


def check_rows(rows: list[ImportRow], item_fields: set[str]) -> None:
    """Each payload must carry at least one field its templates know about."""
    bad = [i for i, row in enumerate(rows) if not item_fields & set(row.payload)]
    if bad:
        raise ValidationFailed(
            f"{len(bad)} item(s) have none of the template fields {sorted(item_fields)}",
            row_indexes=bad[:50],
        )


async def insert_rows(db: Db, actor_id: str | None, job: Doc, rows: list[ImportRow]) -> int:
    templates = await job_templates(db, job)
    check_rows(rows, {f for t in templates for f in t["item_fields"]})
    if not rows:
        return 0
    # Reserve a contiguous seq range atomically; stats.items doubles as the counter.
    counter = await db[c.JOBS].find_one_and_update(
        {"_id": job["_id"]}, {"$inc": {"stats.items": len(rows)}}, return_document=ReturnDocument.AFTER
    )
    assert counter is not None
    first_seq = counter["stats"]["items"] - len(rows) + 1
    now = utcnow()
    docs: list[Doc] = [
        {
            "_id": new_id("itm"),
            "job_id": job["_id"],
            "seq": first_seq + i,
            "payload": row.payload,
            "is_gold": row.is_gold,
            "gold_answers": row.gold_answers,
            "state": "ready",
            "holder_id": None,
            "lease_until": None,
            "excluded_user_ids": [],
            "worked_by": [],
            "attempt_count": 0,
            "created_at": now,
            "updated_at": now,
            "rev": 0,
        }
        for i, row in enumerate(rows)
    ]
    await db[c.WORK_ITEMS].insert_many(docs)
    for doc in docs:
        if any(doc["payload"].get(f) for f in MEDIA_FIELDS):
            await enqueue(db, Kind.media_probe, {"item_id": doc["_id"]}, idempotency_key=f"media_probe:{doc['_id']}")
    await emit(
        db,
        "items.imported",
        actor_id=actor_id,
        ref=(c.JOBS, job["_id"]),
        job_id=job["_id"],
        data={"count": len(docs), "first_seq": first_seq},
    )
    return len(docs)


async def import_items(
    db: Db, actor: Doc, job: Doc, items: list[ImportRow] | None, manifest_url: str | None
) -> dict[str, Any]:
    if bool(items) == bool(manifest_url):
        raise ValidationFailed("Send either `items` (≤1000) or `manifest_url`")
    if job["status"] == "closed":
        raise Conflict("Job is closed")
    if items:
        return {"inserted": await insert_rows(db, actor["_id"], job, items)}
    queued = await enqueue(
        db,
        Kind.item_import,
        {"job_id": job["_id"], "manifest_url": manifest_url, "actor_id": actor["_id"]},
        idempotency_key=f"item_import:{job['_id']}:{manifest_url}",
    )
    await emit(
        db,
        "items.import_queued",
        actor_id=actor["_id"],
        ref=(c.QUEUE, queued["_id"]),
        job_id=job["_id"],
        data={"manifest_url": manifest_url},
    )
    return {"inserted": 0, "queued_job_id": queued["_id"]}
