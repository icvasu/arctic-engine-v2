"""Every index (CONTRACT §4). Applied by `python -m app.db.migrate`; request code never creates indexes."""

from dataclasses import dataclass, field
from typing import Any

from pymongo import ASCENDING as ASC
from pymongo import DESCENDING as DESC
from pymongo import IndexModel

from app.db import collections as c
from app.db.client import Db

EVENTS_TTL_SECONDS = 400 * 24 * 3600


@dataclass(frozen=True)
class Index:
    collection: str
    keys: list[tuple[str, int]]
    options: dict[str, Any] = field(default_factory=dict)

    @property
    def name(self) -> str:
        return "_".join(f"{k}_{d}" for k, d in self.keys)

    def model(self) -> IndexModel:
        return IndexModel(self.keys, name=self.name, **self.options)


UNIQUE = {"unique": True}

INDEXES: list[Index] = [
    # Contributors may sign up with a phone only (or email only), so both are unique when present.
    Index(c.USERS, [("email", ASC)], {"unique": True, "partialFilterExpression": {"email": {"$type": "string"}}}),
    Index(c.USERS, [("phone", ASC)], {"unique": True, "partialFilterExpression": {"phone": {"$type": "string"}}}),
    Index(c.MEMBERSHIPS, [("user_id", ASC), ("project_id", ASC)], UNIQUE),
    Index(c.MEMBERSHIPS, [("project_id", ASC)]),
    Index(c.PROJECTS, [("status", ASC), ("created_at", DESC)]),
    Index(c.PROJECTS, [("is_test", ASC)]),
    Index(c.TEMPLATES, [("key", ASC), ("version", ASC)], UNIQUE),
    Index(c.TEMPLATES, [("category", ASC), ("active", ASC)]),
    Index(c.JOBS, [("project_id", ASC), ("created_at", DESC)]),
    Index(c.JOBS, [("status", ASC), ("created_at", DESC)]),
    Index(c.FORMS, [("job_id", ASC), ("kind", ASC)], UNIQUE),
    Index(c.ENROLLMENTS, [("job_id", ASC), ("user_id", ASC)], UNIQUE),
    Index(c.ENROLLMENTS, [("user_id", ASC), ("updated_at", DESC)]),
    Index(c.ENROLLMENTS, [("job_id", ASC), ("stage", ASC)]),
    # The claim query (CONTRACT §6) walks this index in seq order.
    Index(c.WORK_ITEMS, [("job_id", ASC), ("state", ASC), ("seq", ASC)]),
    Index(c.WORK_ITEMS, [("holder_id", ASC), ("state", ASC)]),
    Index(c.WORK_ITEMS, [("job_id", ASC), ("seq", ASC)], UNIQUE),
    # The QC queue: oldest submitted first, only attempts that wait on a layer.
    Index(
        c.ATTEMPTS,
        [("stage", ASC), ("job_id", ASC), ("submitted_at", ASC)],
        {"partialFilterExpression": {"stage": {"$type": "string"}}},
    ),
    Index(c.ATTEMPTS, [("work_item_id", ASC), ("user_id", ASC)]),
    Index(c.ATTEMPTS, [("user_id", ASC), ("submitted_at", DESC)]),
    # At most one open draft per contributor per job and kind.
    Index(
        c.ATTEMPTS,
        [("user_id", ASC), ("job_id", ASC), ("kind", ASC), ("state", ASC)],
        {"unique": True, "partialFilterExpression": {"state": "draft"}},
    ),
    Index(c.REVIEWS, [("attempt_id", ASC), ("created_at", ASC)]),
    Index(c.REVIEWS, [("reviewer_id", ASC), ("created_at", DESC)]),
    Index(c.REVIEWS, [("job_id", ASC), ("created_at", DESC)]),  # p50 review wait per job
    Index(c.LEDGER, [("attempt_id", ASC)], UNIQUE),
    Index(c.LEDGER, [("user_id", ASC), ("created_at", DESC)]),
    Index(c.LEDGER, [("status", ASC), ("job_id", ASC)]),
    Index(c.EVENTS, [("ref.id", ASC), ("created_at", ASC)]),
    Index(c.EVENTS, [("job_id", ASC), ("created_at", DESC)]),
    Index(
        c.EVENTS,
        [("dispatched", ASC), ("created_at", ASC)],
        {"partialFilterExpression": {"dispatched": False}},
    ),
    Index(c.EVENTS, [("created_at", ASC)], {"expireAfterSeconds": EVENTS_TTL_SECONDS}),
    Index(c.QUEUE, [("status", ASC), ("kind", ASC), ("run_after", ASC)]),
    Index(c.QUEUE, [("idempotency_key", ASC)], UNIQUE),
    Index(
        c.QUEUE,
        [("lease_until", ASC)],
        {"partialFilterExpression": {"status": "leased"}},
    ),
    # Finished jobs expire after 7 days so the queue stays small; dead letters are kept for debugging.
    Index(
        c.QUEUE,
        [("updated_at", ASC)],
        {"partialFilterExpression": {"status": "done"}, "expireAfterSeconds": 7 * 24 * 3600},
    ),
]


async def ensure_indexes(db: Db) -> list[str]:
    created: list[str] = []
    for name in c.ALL:
        models = [ix.model() for ix in INDEXES if ix.collection == name]
        if models:
            created += [f"{name}.{n}" for n in await db[name].create_indexes(models)]
    return created
