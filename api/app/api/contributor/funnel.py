from fastapi import APIRouter

from app.api.common import DbDep
from app.auth import ContributorUser
from app.domain.work import ApplyIn, AssessmentIn, AssessmentResult, Enrollment, OfferAcceptIn
from app.services import funnel, jobs

router = APIRouter(prefix="/jobs/{job_id}", tags=["funnel"])


@router.post("/apply", status_code=201)
async def apply(job_id: str, body: ApplyIn, db: DbDep, user: ContributorUser) -> Enrollment:
    job = await jobs.explorable(db, job_id)
    return Enrollment.from_doc(await funnel.apply(db, user, job, body))


@router.post("/assessment")
async def submit_assessment(job_id: str, body: AssessmentIn, db: DbDep, user: ContributorUser) -> AssessmentResult:
    job = await jobs.explorable(db, job_id)
    enrollment, score, passed = await funnel.submit_assessment(db, user, job, body.answers)
    return AssessmentResult(enrollment=Enrollment.from_doc(enrollment), score=score, passed=passed)


@router.post("/offer/accept")
async def accept_offer(job_id: str, body: OfferAcceptIn, db: DbDep, user: ContributorUser) -> Enrollment:
    job = await jobs.explorable(db, job_id)
    return Enrollment.from_doc(await funnel.accept_offer(db, user, job, body.upi_id))
