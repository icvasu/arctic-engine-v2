"""`python -m app.db.migrate`: apply every index and upsert the template registry. Safe to re-run."""

import asyncio

from app.config import get_settings
from app.db import collections as c
from app.db.client import Db, connect
from app.db.indexes import ensure_indexes
from app.domain.common import utcnow
from app.ids import new_id
from app.templates.registry import TEMPLATES


async def upsert_templates(db: Db) -> int:
    """Rows are keyed by (key, version); a bumped version is a new row and old jobs keep the old one."""
    now = utcnow()
    for row in TEMPLATES:
        await db[c.TEMPLATES].update_one(
            {"key": row["key"], "version": row["version"]},
            {
                "$set": {**row, "active": True, "updated_at": now},
                "$setOnInsert": {"_id": new_id("tpl"), "created_at": now},
            },
            upsert=True,
        )
    return len(TEMPLATES)


async def migrate(db: Db) -> None:
    await ensure_indexes(db)
    await upsert_templates(db)


async def main() -> None:
    settings = get_settings()
    client = connect(settings.mongodb_uri)
    try:
        db = client[settings.mongodb_db]
        indexes = await ensure_indexes(db)
        count = await upsert_templates(db)
        print(f"migrate: {len(indexes)} indexes ensured, {count} templates upserted into {settings.mongodb_db}")
    finally:
        await client.close()


if __name__ == "__main__":
    asyncio.run(main())
