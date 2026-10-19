from enum import StrEnum
from typing import Any

from pydantic import Field

from app.domain.common import Doc, Model, Strict


class FormKind(StrEnum):
    assessment = "assessment"
    task = "task"


class Block(Model):
    id: str = Field(min_length=1)
    type: str
    label: str
    help: str | None = None
    required: bool = False
    options: list[str] | None = None
    correct: str | list[str] | None = None
    points: float | None = None
    config: dict[str, Any] | None = None


class PublicBlock(Model):
    """A block as a contributor sees it: same as Block minus the answer key."""

    id: str
    type: str
    label: str
    help: str | None = None
    required: bool = False
    options: list[str] | None = None
    points: float | None = None
    config: dict[str, Any] | None = None


class Form(Doc):
    job_id: str
    kind: FormKind
    version: int
    status: str
    blocks: list[Block]
    published: dict[str, list[Block]]
    rev: int


class FormPut(Strict):
    blocks: list[Block]


class PublishedForm(Model):
    form_id: str
    version: int
    blocks: list[PublicBlock]
