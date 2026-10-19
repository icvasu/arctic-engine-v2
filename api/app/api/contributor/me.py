from fastapi import APIRouter

from app.api.common import Cursor, DbDep, Limit
from app.api.contributor.explore import cards
from app.auth import ContributorUser
from app.db import collections as c
from app.db.pages import page
from app.domain.common import Page
from app.domain.ledger import LedgerEntry, LedgerPage
from app.domain.reviews import LastReview, MyAttempt
from app.domain.users import ProfilePatch, User
from app.domain.work import Attempt, ExploreCard
from app.services import ledger, users
from app.services.work import expected_review_minutes

router = APIRouter(prefix="/me", tags=["me"])


@router.patch("")
async def update_profile(body: ProfilePatch, db: DbDep, user: ContributorUser) -> User:
    return User.from_doc(await users.update_profile(db, user, body))


@router.get("/jobs")
async def my_jobs(db: DbDep, user: ContributorUser) -> list[ExploreCard]:
    """Jobs I applied to, most recently active first (home page)."""
    enrollments = await db[c.ENROLLMENTS].find({"user_id": user["_id"]}).sort("updated_at", -1).limit(200).to_list()
    by_id = {j["_id"]: j async for j in db[c.JOBS].find({"_id": {"$in": [e["job_id"] for e in enrollments]}})}
    return await cards(db, user, [by_id[e["job_id"]] for e in enrollments if e["job_id"] in by_id])


@router.get("/attempts")
async def my_attempts(db: DbDep, user: ContributorUser, cursor: Cursor = None, limit: Limit = 20) -> Page[MyAttempt]:
    docs, next_cursor = await page(
        db[c.ATTEMPTS], {"user_id": user["_id"], "state": {"$ne": "draft"}}, cursor=cursor, limit=limit
    )
    titles = await users.job_titles(db, {a["job_id"] for a in docs})
    waits = {j: await expected_review_minutes(db, j) for j in {a["job_id"] for a in docs if a["state"] == "submitted"}}
    items = []
    for a in docs:
        review = await db[c.REVIEWS].find_one({"attempt_id": a["_id"]}, sort=[("created_at", -1)])
        items.append(
            MyAttempt(
                attempt=Attempt.from_doc(a),
                job_title=titles.get(a["job_id"], ""),
                expected_review_minutes=waits.get(a["job_id"]) if a["state"] == "submitted" else None,
                last_review=LastReview.model_validate(review) if review else None,
            )
        )
    return Page(items=items, next_cursor=next_cursor)


@router.get("/earnings")
async def my_earnings(db: DbDep, user: ContributorUser, cursor: Cursor = None, limit: Limit = 50) -> LedgerPage:
    """My ledger rows and totals. Totals are always aggregated from the ledger, never stored."""
    query = {"user_id": user["_id"]}
    docs, next_cursor = await page(db[c.LEDGER], query, cursor=cursor, limit=limit)
    titles = await users.job_titles(db, {d["job_id"] for d in docs})
    return LedgerPage(
        items=[LedgerEntry.from_doc({**d, "job_title": titles.get(d["job_id"])}) for d in docs],
        next_cursor=next_cursor,
        totals=await ledger.totals(db, query),
    )
