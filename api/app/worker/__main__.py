"""`python -m app.worker --kinds item_import,auto_check [--once]`"""

import argparse
import asyncio
import logging
from datetime import timedelta

from app.config import get_settings
from app.db.client import Db, connect
from app.domain.common import utcnow
from app.domain.queue import Kind
from app.logging import configure_logging
from app.services.queue import enqueue
from app.worker.handlers import HANDLERS
from app.worker.runner import run_one, worker_id

IDLE_SLEEP_S = 1.0
OUTBOX_EVERY = timedelta(seconds=10)

log = logging.getLogger("app.worker")


async def schedule_outbox(db: Db) -> None:
    """One `event_dispatch` job per 10-second bucket, however many workers race to add it."""
    bucket = int(utcnow().timestamp() // OUTBOX_EVERY.total_seconds())
    await enqueue(db, Kind.event_dispatch, {}, idempotency_key=f"event_dispatch:{bucket}", max_attempts=3)


async def main(kinds: list[str], once: bool) -> None:
    settings = get_settings()
    client = connect(settings.mongodb_uri)
    db = client[settings.mongodb_db]
    me = worker_id()
    log.info("worker started", extra={"kinds": kinds, "worker": me})
    try:
        while True:
            if Kind.event_dispatch in kinds:
                await schedule_outbox(db)
            ran = await run_one(db, HANDLERS, kinds, me)
            if not ran:
                if once:
                    return
                await asyncio.sleep(IDLE_SLEEP_S)
    finally:
        await client.close()


def cli() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.worker")
    parser.add_argument("--kinds", default=",".join(k.value for k in Kind), help="comma-separated queue kinds")
    parser.add_argument("--once", action="store_true", help="exit when the queue is empty")
    args = parser.parse_args()
    kinds = [k.strip() for k in args.kinds.split(",") if k.strip()]
    if unknown := set(kinds) - set(HANDLERS):
        parser.error(f"unknown kinds: {', '.join(sorted(unknown))}")
    configure_logging(get_settings().log_level)
    asyncio.run(main(kinds, args.once))


if __name__ == "__main__":
    cli()
