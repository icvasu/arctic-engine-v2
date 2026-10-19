from fastapi import APIRouter, Response

from app.api.common import DbDep
from app.auth import ContributorUser
from app.db.client import Doc
from app.domain.work import Attempt, ClaimResult, ContributorItem, DraftIn, ItemView, SubmitResult
from app.services import jobs, work

router = APIRouter(tags=["work"])


def contributor_item(item: Doc) -> ContributorItem:
    """Holder's view of an item: gold flags and other workers stay hidden."""
    return ContributorItem.model_validate({**item, "id": item["_id"]})


@router.post(
    "/jobs/{job_id}/claim", response_model=ClaimResult, responses={204: {"description": "Nothing left to claim"}}
)
async def claim(job_id: str, db: DbDep, user: ContributorUser) -> ClaimResult | Response:
    job = await jobs.explorable(db, job_id)
    item = await work.claim(db, user, job)
    if item is None:
        return Response(status_code=204)
    return ClaimResult(item=contributor_item(item))


@router.get("/items/{item_id}")
async def get_item(item_id: str, db: DbDep, user: ContributorUser) -> ItemView:
    view = await work.item_view(db, user, item_id)
    return ItemView.model_validate({**view, "item": contributor_item(view["item"])})


@router.put("/items/{item_id}/draft")
async def save_draft(item_id: str, body: DraftIn, db: DbDep, user: ContributorUser) -> Attempt:
    """Answers only. Item payload (including `payload.params`) can never be changed from here."""
    return Attempt.from_doc(await work.save_draft(db, user, item_id, body.answers))


@router.post("/items/{item_id}/submit")
async def submit(item_id: str, body: DraftIn, db: DbDep, user: ContributorUser) -> SubmitResult:
    attempt, expected = await work.submit(db, user, item_id, body.answers)
    return SubmitResult(attempt=Attempt.from_doc(attempt), expected_review_minutes=expected)
