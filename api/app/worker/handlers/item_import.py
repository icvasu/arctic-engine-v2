"""Stream a JSONL manifest (one ImportRow per line) into work_items, 1000 rows per batch."""

import asyncio
import json
import urllib.request
from collections.abc import Iterator
from typing import Any

from app.db import collections as c
from app.db.client import Db
from app.domain.work import ImportRow
from app.services.items import insert_rows

BATCH = 1000


def _read_lines(url: str) -> Iterator[str]:
    with urllib.request.urlopen(url, timeout=60) as response:  # file:// and http(s)://
        for raw in response:
            if line := raw.decode().strip():
                yield line


def _next_batch(lines: Iterator[str]) -> list[ImportRow]:
    batch = []
    for line in lines:
        row = json.loads(line)
        batch.append(ImportRow.model_validate(row if "payload" in row else {"payload": row}))
        if len(batch) == BATCH:
            break
    return batch


async def handle(db: Db, payload: dict[str, Any]) -> None:
    job = await db[c.JOBS].find_one({"_id": payload["job_id"]})
    if job is None:
        raise LookupError(f"job {payload['job_id']} is gone")
    lines = _read_lines(payload["manifest_url"])
    while batch := await asyncio.to_thread(_next_batch, lines):
        await insert_rows(db, payload.get("actor_id"), job, batch)
