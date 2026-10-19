"""The contributor funnel: apply → assessment → offer → active (CONTRACT §5, Enrollment)."""

from typing import Any

from pymongo.errors import DuplicateKeyError

from app.db import collections as c
from app.db.client import Db, Doc
from app.db.tx import Session, in_transaction
from app.domain.common import utcnow
from app.domain.work import ApplyIn
from app.errors import Conflict, NotFound, ValidationFailed
from app.ids import new_id
from app.services import forms, users
from app.services.events import emit
from app.services.grading import grade_blocks
from app.services.transitions import frozen, move

ENROLLMENT_TRANSITIONS = frozen(
    {
        # assessment → assessment: failed, but attempts remain
        "assessment": {"assessment", "assessment_review", "offered", "active", "rejected", "removed"},
        "assessment_review": {"offered", "active", "rejected", "removed"},
        "offered": {"active", "removed"},
        "active": {"removed"},
        "rejected": {"removed"},
        "removed": set(),
    }
)


async def transition_enrollment(
    db: Db,
    enrollment: Doc,
    to: str,
    *,
    actor_id: str,
    set_: Doc | None = None,
    query: Doc | None = None,
    session: Session | None = None,
) -> Doc:
    doc = await move(
        db[c.ENROLLMENTS],
        ENROLLMENT_TRANSITIONS,
        {"_id": enrollment["_id"], **(query or {})},
        to,
        field="stage",
        from_={enrollment["stage"]},
        set_=set_,
        session=session,
    )
    await emit(
        db,
        f"enrollment.{to}",
        actor_id=actor_id,
        ref=(c.ENROLLMENTS, enrollment["_id"]),
        job_id=enrollment["job_id"],
        data={"from": enrollment["stage"], "user_id": enrollment["user_id"]},
        session=session,
    )
    return doc


def after_pass(job: Doc) -> str:
    return "offered" if job["lifecycle"]["offer"]["enabled"] else "active"


async def get_enrollment(db: Db, job_id: str, user_id: str, *, session: Session | None = None) -> Doc:
    enrollment = await db[c.ENROLLMENTS].find_one({"job_id": job_id, "user_id": user_id}, session=session)
    if enrollment is None:
        raise NotFound("You have not applied to this job")
    return enrollment


async def apply(db: Db, user: Doc, job: Doc, body: ApplyIn) -> Doc:
    await users.add_languages(db, user["_id"], body.languages, body.dialects)
    stage = "assessment" if job["lifecycle"]["assessment"]["enabled"] else after_pass(job)
    now = utcnow()
    doc: Doc = {
        "_id": new_id("enr"),
        "job_id": job["_id"],
        "user_id": user["_id"],
        "stage": stage,
        "application": body.application,
        "assessment_score": None,
        "assessment_attempts": 0,
        "created_at": now,
        "updated_at": now,
        "rev": 0,
    }
    try:
        await db[c.ENROLLMENTS].insert_one(doc)
    except DuplicateKeyError as exc:
        raise Conflict("You have already applied to this job") from exc
    await emit(
        db,
        "enrollment.applied",
        actor_id=user["_id"],
        ref=(c.ENROLLMENTS, doc["_id"]),
        job_id=job["_id"],
        data={"stage": stage},
    )
    return doc


def prefill(user: Doc) -> dict[str, Any]:
    """What the application form starts with: the one stored profile."""
    return {k: user.get(k) for k in ("name", "phone", "email", "languages", "dialects", "upi_id")}


async def submit_assessment(
    db: Db, user: Doc, job: Doc, answers: dict[str, Any]
) -> tuple[Doc, int | None, bool | None]:
    """Grade against the latest published version and move the enrollment. Returns (enrollment, score, passed).

    Enrollment move, attempt and event are written in one transaction.
    """
    form = await forms.get_form(db, job["_id"], "assessment")
    version, blocks = forms.latest_published(form)
    answers = forms.clean_answers(blocks, answers)
    if missing := forms.missing_required(blocks, answers):
        raise ValidationFailed("Answer every required question", missing_block_ids=missing)
    cfg = job["lifecycle"]["assessment"]
    score = grade_blocks(blocks, answers)
    needs_human = cfg["manual_review"] or score is None
    passed = None if needs_human else score is not None and score >= cfg["pass_score"]

    async def write(session: Session) -> Doc:
        enrollment = await get_enrollment(db, job["_id"], user["_id"], session=session)
        if enrollment["stage"] != "assessment":
            raise Conflict(f"Assessment is not open (stage is {enrollment['stage']})")
        attempts_used = enrollment["assessment_attempts"] + 1
        if needs_human:
            stage = "assessment_review"
        elif passed:
            stage = after_pass(job)
        else:
            stage = "rejected" if attempts_used >= cfg["max_attempts"] else "assessment"
        # The attempts counter in the filter makes a double submit lose the race instead of grading twice.
        moved = await transition_enrollment(
            db,
            enrollment,
            stage,
            actor_id=user["_id"],
            query={"assessment_attempts": enrollment["assessment_attempts"]},
            set_={"assessment_score": score, "assessment_attempts": attempts_used},
            session=session,
        )
        now = utcnow()
        attempt: Doc = {
            "_id": new_id("att"),
            "kind": "assessment",
            "job_id": job["_id"],
            "user_id": user["_id"],
            "work_item_id": None,
            "form_id": form["_id"],
            "form_version": version,
            "answers": answers,
            "auto_score": score,
            "state": "submitted" if needs_human else ("accepted" if passed else "rejected"),
            "stage": "qc" if needs_human else None,
            "submitted_at": now,
            "review_lease": None,
            "created_at": now,
            "updated_at": now,
            "rev": 0,
        }
        await db[c.ATTEMPTS].insert_one(attempt, session=session)
        await emit(
            db,
            "assessment.submitted",
            actor_id=user["_id"],
            ref=(c.ATTEMPTS, attempt["_id"]),
            job_id=job["_id"],
            data={"score": score, "passed": passed, "stage": stage},
            session=session,
        )
        return moved

    return await in_transaction(db, write), score, passed


async def decide_assessment(
    db: Db, actor: Doc, attempt: Doc, job: Doc, accepted: bool, *, session: Session | None = None
) -> None:
    """A human verdict on an assessment that needed review."""
    enrollment = await get_enrollment(db, job["_id"], attempt["user_id"], session=session)
    to = after_pass(job) if accepted else "rejected"
    await transition_enrollment(db, enrollment, to, actor_id=actor["_id"], session=session)


async def accept_offer(db: Db, user: Doc, job: Doc, upi_id: str | None) -> Doc:
    """Payment details are a precondition of becoming active, so we can always pay what we owe."""
    upi = upi_id or user.get("upi_id")
    if not upi:
        raise ValidationFailed("Add a UPI id to accept this offer", field="upi_id")

    async def write(session: Session) -> Doc:
        enrollment = await get_enrollment(db, job["_id"], user["_id"], session=session)
        if upi_id and upi_id != user.get("upi_id"):
            await db[c.USERS].update_one(
                {"_id": user["_id"]},
                {"$set": {"upi_id": upi_id, "updated_at": utcnow()}, "$inc": {"rev": 1}},
                session=session,
            )
        return await transition_enrollment(db, enrollment, "active", actor_id=user["_id"], session=session)

    return await in_transaction(db, write)
