"""Send one approved ledger row to the payout provider. The provider is a stub: it always succeeds."""

from typing import Any

from app.db import collections as c
from app.db.client import Db
from app.db.tx import Session, in_transaction
from app.services.ledger import transition_ledger


async def send_payout(row: dict[str, Any], upi_id: str | None) -> str:
    """Stub for the real provider call. Returns the provider's reference."""
    if not upi_id:
        raise ValueError("contributor has no UPI id")
    return f"stub_{row['_id']}"


async def handle(db: Db, payload: dict[str, Any]) -> None:
    row = await db[c.LEDGER].find_one({"_id": payload["ledger_id"]})
    if row is None or row["status"] != "approved":
        return  # already paid/failed, or moved by someone else: nothing to do
    user = await db[c.USERS].find_one({"_id": row["user_id"]}, {"upi_id": 1})
    fields: dict[str, str | None]
    try:
        to, fields = "paid", {"payout_ref": await send_payout(row, (user or {}).get("upi_id"))}
    except ValueError as exc:
        to, fields = "failed", {"payout_ref": None, "fail_reason": str(exc)}

    async def record(session: Session) -> None:
        await transition_ledger(db, row["_id"], to, actor_id=None, set_=fields, session=session)

    await in_transaction(db, record)
