from typing import Annotated

from fastapi import APIRouter, Depends, Response

from app.api.common import Cursor, DbDep, Limit
from app.api.console.deps import Reviewer, Staff
from app.domain.reviews import AttemptView, BulkResult, BulkReviewIn, NextIn, QcQueue, Review, ReviewIn
from app.services import qc, users

router = APIRouter(tags=["qc"])


@router.get("/qc/queue")
async def queue(
    db: DbDep, user: Staff, f: Annotated[NextIn, Depends()], cursor: Cursor = None, limit: Limit = 50
) -> QcQueue:
    """Oldest first, with pending count / oldest age / p50 wait computed over the same filter."""
    return QcQueue.model_validate(await qc.queue(db, user, f, cursor=cursor, limit=limit))


@router.post("/qc/next", response_model=AttemptView, responses={204: {"description": "Queue is empty"}})
async def next_attempt(body: NextIn, db: DbDep, user: Reviewer) -> AttemptView | Response:
    """Lease the oldest unclaimed attempt to the caller for 10 minutes."""
    attempt = await qc.lease_next(db, user, body)
    if attempt is None:
        return Response(status_code=204)
    return AttemptView.model_validate(await qc.attempt_view(db, user, attempt))


@router.get("/attempts/{attempt_id}")
async def get_attempt(attempt_id: str, db: DbDep, user: Staff) -> AttemptView:
    return AttemptView.model_validate(await qc.attempt_view(db, user, await qc.get_attempt(db, attempt_id)))


@router.post("/attempts/{attempt_id}/reviews", status_code=201)
async def decide(attempt_id: str, body: ReviewIn, db: DbDep, user: Reviewer) -> Review:
    review = await qc.decide(db, user, attempt_id, body)
    return Review.from_doc({**review, "reviewer_name": (await users.names(db, {user["_id"]})).get(user["_id"])})


@router.post("/qc/bulk")
async def bulk(body: BulkReviewIn, db: DbDep, user: Reviewer) -> BulkResult:
    """One decision for up to 200 attempts; each succeeds or fails on its own."""
    decision = ReviewIn.model_validate(body.model_dump(exclude={"attempt_ids"}))
    done, failed = await qc.bulk_decide(db, user, body.attempt_ids, decision)
    return BulkResult(done=done, failed=failed)
