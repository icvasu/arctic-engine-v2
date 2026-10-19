"""Multi-document transactions.

Submit, QC decide, assessment submit, offer accept and ledger moves each touch several
documents (attempt, item, review, ledger, events). They run inside `in_transaction` so a crash
half-way rolls everything back and a retry starts clean. Needs a replica set (a single node is fine).
"""

from collections.abc import Awaitable, Callable

from pymongo import ReadPreference
from pymongo.asynchronous.client_session import AsyncClientSession
from pymongo.read_concern import ReadConcern
from pymongo.write_concern import WriteConcern

from app.db.client import Db

Session = AsyncClientSession


async def in_transaction[T](db: Db, fn: Callable[[Session], Awaitable[T]]) -> T:
    """Run `fn(session)` in one transaction. Every read and write inside must pass `session=`.

    `with_transaction` retries the whole callback on TransientTransactionError and the commit on
    UnknownTransactionCommitResult. Any other exception aborts the transaction and is re-raised.
    """

    async def callback(session: Session) -> T:
        return await fn(session)

    async with db.client.start_session() as session:
        return await session.with_transaction(
            callback,
            read_concern=ReadConcern("snapshot"),
            write_concern=WriteConcern("majority"),
            read_preference=ReadPreference.PRIMARY,
        )
