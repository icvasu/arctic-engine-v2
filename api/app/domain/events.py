from typing import Any

from app.domain.common import Doc, Model


class Ref(Model):
    collection: str
    id: str


class Event(Doc):
    type: str
    actor_id: str | None
    actor_name: str | None = None
    ref: Ref
    job_id: str | None
    data: dict[str, Any]
    dispatched: bool
