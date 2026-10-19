"""Drain the outbox: deliver undispatched events (stub: log them) and mark them dispatched."""

import logging
from typing import Any

from app.db import collections as c
from app.db.client import Db

BATCH = 500
log = logging.getLogger("app.outbox")


async def handle(db: Db, payload: dict[str, Any]) -> None:
    events = await db[c.EVENTS].find({"dispatched": False}).sort("created_at", 1).limit(BATCH).to_list()
    for event in events:
        log.info("event", extra={"event_type": event["type"], "event_id": event["_id"], "ref": event["ref"]})
    if events:
        await db[c.EVENTS].update_many({"_id": {"$in": [e["_id"] for e in events]}}, {"$set": {"dispatched": True}})
