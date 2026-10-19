"""Compare-and-set state transitions, shared by every state machine.

Each machine (jobs, enrollments, work items, attempts, ledger) owns an explicit table
`{from_state: {allowed to_states}}` and one `transition_*` function that calls `move` here.
The table becomes part of the Mongo filter, so an illegal move can never be written, and when
nothing matches we work out why and raise a clear error.
"""

from collections.abc import Mapping

from pymongo import ReturnDocument
from pymongo.asynchronous.collection import AsyncCollection

from app.db.client import Doc
from app.db.tx import Session
from app.domain.common import utcnow
from app.errors import Conflict, InvalidTransition, NotFound

Table = Mapping[str, frozenset[str]]


def sources(table: Table, to: str) -> set[str]:
    return {s for s, targets in table.items() if to in targets}


async def try_move(
    coll: AsyncCollection[Doc],
    table: Table,
    query: Doc,
    to: str,
    *,
    field: str = "state",
    from_: set[str] | None = None,
    set_: Doc | None = None,
    update: Doc | None = None,
    sort: list[tuple[str, int]] | None = None,
    session: Session | None = None,
) -> Doc | None:
    """Move the first doc matching `query` to `to`. Returns the updated doc, or None if none matched."""
    allowed = sources(table, to) & (from_ if from_ is not None else set(table))
    if not allowed:
        raise InvalidTransition(f"{coll.name}: no legal move from {sorted(from_ or [])} to {to}")
    ops: Doc = dict(update or {})
    ops["$set"] = {field: to, "updated_at": utcnow(), **ops.get("$set", {}), **(set_ or {})}
    ops["$inc"] = {"rev": 1, **ops.get("$inc", {})}
    return await coll.find_one_and_update(
        {**query, field: {"$in": sorted(allowed)}},
        ops,
        sort=sort,
        return_document=ReturnDocument.AFTER,
        session=session,
    )


async def move(
    coll: AsyncCollection[Doc],
    table: Table,
    query: Doc,
    to: str,
    *,
    field: str = "state",
    from_: set[str] | None = None,
    set_: Doc | None = None,
    update: Doc | None = None,
    session: Session | None = None,
) -> Doc:
    """Like `try_move` for one doc addressed by `_id`, but raises a precise error on no match."""
    doc = await try_move(coll, table, query, to, field=field, from_=from_, set_=set_, update=update, session=session)
    if doc is not None:
        return doc
    current = await coll.find_one({"_id": query["_id"]}, session=session)
    if current is None:
        raise NotFound(f"{coll.name} {query['_id']} not found")
    allowed = sources(table, to) & (from_ if from_ is not None else set(table))
    if current.get(field) not in allowed:
        raise InvalidTransition(
            f"{coll.name} {query['_id']} is '{current.get(field)}'; cannot move to '{to}'",
            current=current.get(field),
            to=to,
        )
    if "rev" in query and current.get("rev") != query["rev"]:
        raise Conflict(f"Stale rev {query['rev']}; current rev is {current.get('rev')}", current_rev=current.get("rev"))
    raise Conflict(f"{coll.name} {query['_id']} changed concurrently or a precondition failed")


def frozen(table: Mapping[str, set[str]]) -> Table:
    return {k: frozenset(v) for k, v in table.items()}
