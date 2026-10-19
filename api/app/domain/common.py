"""Shared bits for the per-collection models."""

from datetime import UTC, datetime
from typing import Any, Self

from pydantic import AliasChoices, BaseModel, ConfigDict, Field


def utcnow() -> datetime:
    return datetime.now(UTC)


class Model(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)


class Strict(BaseModel):
    """Request bodies: unknown fields are a client bug, so reject them."""

    model_config = ConfigDict(extra="forbid")


class Doc(Model):
    """A stored document. Mongo's `_id` is exposed as `id` in JSON."""

    id: str = Field(validation_alias=AliasChoices("_id", "id"))
    created_at: datetime

    @classmethod
    def from_doc(cls, doc: dict[str, Any]) -> Self:
        return cls.model_validate(doc)


class Page[T](BaseModel):
    """Cursor pagination: pass `next_cursor` back as `?cursor=` for the next page."""

    items: list[T]
    next_cursor: str | None = None
