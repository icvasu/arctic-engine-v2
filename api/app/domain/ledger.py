from enum import StrEnum

from pydantic import Field

from app.domain.common import Doc, Model, Strict


class LedgerStatus(StrEnum):
    pending = "pending"
    approved = "approved"
    paid = "paid"
    failed = "failed"


class LedgerEntry(Doc):
    user_id: str
    user_name: str | None = None
    job_id: str
    job_title: str | None = None
    attempt_id: str
    units: float
    rate_inr: float
    amount_paise: int
    status: LedgerStatus
    payout_ref: str | None = None


class Totals(Model):
    """Sums by status, in paise. Always computed from the ledger, never stored."""

    pending: int = 0
    approved: int = 0
    paid: int = 0
    failed: int = 0
    total: int = 0


class LedgerPage(Model):
    items: list[LedgerEntry]
    next_cursor: str | None
    totals: Totals


class IdsIn(Strict):
    ids: list[str] = Field(min_length=1, max_length=500)


class MoveResult(Model):
    moved: list[str]
    skipped: dict[str, str]
