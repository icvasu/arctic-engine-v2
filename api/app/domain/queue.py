from datetime import datetime
from enum import StrEnum
from typing import Any

from app.domain.common import Doc


class QueueStatus(StrEnum):
    pending = "pending"
    leased = "leased"
    done = "done"
    dead = "dead"


class Kind(StrEnum):
    item_import = "item_import"
    media_probe = "media_probe"
    auto_check = "auto_check"
    payout_dispatch = "payout_dispatch"
    event_dispatch = "event_dispatch"


class QueueJob(Doc):
    kind: Kind
    payload: dict[str, Any]
    status: QueueStatus
    run_after: datetime
    attempts: int
    max_attempts: int
    lease_until: datetime | None
    leased_by: str | None
    idempotency_key: str
    last_error: str | None
