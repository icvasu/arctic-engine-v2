"""Cursor pagination. The cursor is the last `_id` seen; ULID ids sort by creation time."""

import re
from typing import Any

from pymongo.asynchronous.collection import AsyncCollection

from app.db.client import Doc

MAX_LIMIT = 200


async def page(
    coll: AsyncCollection[Doc],
    query: Doc,
    *,
    cursor: str | None,
    limit: int,
    newest_first: bool = True,
) -> tuple[list[Doc], str | None]:
    limit = max(1, min(limit, MAX_LIMIT))
    if cursor:
        query = {**query, "_id": {"$lt" if newest_first else "$gt": cursor}}
    docs = await coll.find(query).sort("_id", -1 if newest_first else 1).limit(limit + 1).to_list()
    more = len(docs) > limit
    docs = docs[:limit]
    return docs, (docs[-1]["_id"] if more else None)


def search(q: str | None, *fields: str) -> dict[str, Any]:
    """Case-insensitive substring match over `fields` for staff list `?q=`."""
    if not q:
        return {}
    pattern = {"$regex": re.escape(q.strip()), "$options": "i"}
    return {"$or": [{f: pattern} for f in fields]}
