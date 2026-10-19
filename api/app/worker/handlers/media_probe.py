"""Fill `payload.meta` for media items. WAV files on disk are measured; everything else is marked unprobed
until a real prober (ffprobe service) is wired in."""

import asyncio
import wave
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from app.db import collections as c
from app.db.client import Db
from app.services.items import MEDIA_FIELDS


def _probe(url: str) -> dict[str, Any]:
    parsed = urlparse(url)
    path = Path(parsed.path)
    if parsed.scheme in ("", "file") and path.suffix.lower() == ".wav" and path.exists():
        with wave.open(str(path)) as audio:
            rate = audio.getframerate()
            return {"duration_s": round(audio.getnframes() / rate, 3), "sample_rate": rate, "probed": True}
    return {"probed": False, "reason": "no prober for this source"}


async def handle(db: Db, payload: dict[str, Any]) -> None:
    item = await db[c.WORK_ITEMS].find_one({"_id": payload["item_id"]})
    if item is None:
        return
    url = next(item["payload"][f] for f in MEDIA_FIELDS if item["payload"].get(f))
    meta = await asyncio.to_thread(_probe, url)
    await db[c.WORK_ITEMS].update_one(
        {"_id": item["_id"]}, {"$set": {"payload.meta": {**item["payload"].get("meta", {}), **meta}}}
    )
