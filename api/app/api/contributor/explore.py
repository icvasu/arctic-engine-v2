from fastapi import APIRouter

from app.api.common import Cursor, DbDep, Limit
from app.auth import OptionalContributor
from app.db import collections as c
from app.db.client import Db, Doc
from app.db.pages import page
from app.domain.common import Page
from app.domain.forms import PublishedForm
from app.domain.work import Enrollment, ExploreCard, ExploreDetail
from app.services import forms, funnel, jobs, projects

router = APIRouter(prefix="/explore", tags=["explore"])


async def enrollments_by_job(db: Db, user: Doc | None, job_ids: list[str]) -> dict[str, Doc]:
    if user is None:
        return {}
    rows = db[c.ENROLLMENTS].find({"user_id": user["_id"], "job_id": {"$in": job_ids}})
    return {e["job_id"]: e async for e in rows}


async def cards(db: Db, user: Doc | None, job_docs: list[Doc]) -> list[ExploreCard]:
    await jobs.with_stats(db, job_docs)
    mine = await enrollments_by_job(db, user, [j["_id"] for j in job_docs])
    return [
        ExploreCard(
            job=jobs.card(j),
            enrollment=Enrollment.from_doc(mine[j["_id"]]) if j["_id"] in mine else None,
        )
        for j in job_docs
    ]


@router.get("")
async def explore(
    db: DbDep,
    user: OptionalContributor,
    language: str | None = None,
    category: str | None = None,
    cursor: Cursor = None,
    limit: Limit = 20,
) -> Page[ExploreCard]:
    """Live jobs, newest first. Jobs in test projects never appear."""
    query: Doc = {"status": "live", "project_id": {"$nin": await projects.test_project_ids(db)}}
    if language:
        query["language"] = language
    if category:
        query["category"] = category
    docs, next_cursor = await page(db[c.JOBS], query, cursor=cursor, limit=limit)
    return Page(items=await cards(db, user, docs), next_cursor=next_cursor)


@router.get("/{job_id}")
async def explore_job(job_id: str, db: DbDep, user: OptionalContributor) -> ExploreDetail:
    """The assessment (without answer keys) is included only while the caller is at that stage."""
    job = await jobs.explorable(db, job_id)
    [card] = await cards(db, user, [job])
    assessment = None
    if card.enrollment and card.enrollment.stage == "assessment":
        form = await forms.get_form(db, job_id, "assessment")
        version, blocks = forms.latest_published(form)
        assessment = PublishedForm.model_validate(
            {"form_id": form["_id"], "version": version, "blocks": forms.public_blocks(blocks)}
        )
    return ExploreDetail(
        job=card.job,
        enrollment=card.enrollment,
        assessment=assessment,
        prefill=funnel.prefill(user) if user else {},
    )
