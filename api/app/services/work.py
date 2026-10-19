"""Work items and task attempts: claim, draft, submit (CONTRACT §5 Work item / Attempt, §6 Claim)."""

import math
import random
from datetime import timedelta
from typing import Any

from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.db import collections as c
from app.db.client import Db, Doc
from app.db.tx import Session, in_transaction
from app.domain.common import utcnow
from app.domain.queue import Kind
from app.errors import Conflict, Forbidden, LimitReached, NotFound, ValidationFailed
from app.ids import new_id
from app.services import forms, funnel, ledger
from app.services.events import emit
from app.services.queue import enqueue
from app.services.transitions import frozen, move, try_move

ITEM_TRANSITIONS = frozen(
    {
        "ready": {"in_progress"},
        # in_progress → in_progress: someone else claims it after the lease lapsed (lazy expiry)
        "in_progress": {"in_progress", "in_qc", "in_review", "accepted"},
        "in_qc": {"in_review", "accepted", "rework", "ready"},
        "in_review": {"accepted", "rework", "ready"},
        "rework": {"in_qc", "in_review", "accepted"},
        "accepted": set(),
    }
)

ATTEMPT_TRANSITIONS = frozen(
    {
        "draft": {"submitted", "superseded"},
        # submitted → submitted: accepted at one QC layer, now waiting on the next
        "submitted": {"submitted", "accepted", "rejected", "rework"},
        "rework": {"superseded"},
        "accepted": set(),
        "rejected": set(),
        "superseded": set(),
    }
)

LAYER_ITEM_STATE = {"qc": "in_qc", "reviewer": "in_review"}


async def transition_item(
    db: Db,
    query: Doc,
    to: str,
    *,
    from_: set[str] | None = None,
    set_: Doc | None = None,
    update: Doc | None = None,
    sort: list[tuple[str, int]] | None = None,
    session: Session | None = None,
) -> Doc | None:
    """The work-item state machine. With an `_id` in `query` a miss raises; otherwise (claim) it returns None."""
    coll = db[c.WORK_ITEMS]
    if "_id" in query:
        return await move(coll, ITEM_TRANSITIONS, query, to, from_=from_, set_=set_, update=update, session=session)
    return await try_move(
        coll, ITEM_TRANSITIONS, query, to, from_=from_, set_=set_, update=update, sort=sort, session=session
    )


async def transition_attempt(
    db: Db,
    query: Doc,
    to: str,
    *,
    from_: set[str] | None = None,
    set_: Doc | None = None,
    session: Session | None = None,
) -> Doc:
    """The attempt state machine. Callers emit the business event (task.submitted, review.*)."""
    return await move(db[c.ATTEMPTS], ATTEMPT_TRANSITIONS, query, to, from_=from_, set_=set_, session=session)


def exclusive(job: Doc) -> bool:
    return bool(job["lifecycle"]["tasks"]["distribution"] == "exclusive")


# ── Claim ──────────────────────────────────────────────────────────────────


async def claim(db: Db, user: Doc, job: Doc) -> Doc | None:
    """Return the caller's in-flight item, or atomically take the next one. None when nothing is left."""
    if job["status"] != "live":
        raise Conflict("This job is not taking work right now")
    enrollment = await funnel.get_enrollment(db, job["_id"], user["_id"])
    if enrollment["stage"] != "active":
        raise Forbidden("Finish qualifying for this job first")
    if current := await in_flight(db, user, job):
        return current
    await _reserve_daily_slot(db, enrollment, job["lifecycle"]["tasks"]["daily_cap"])
    item = await (_claim_exclusive(db, user, job) if exclusive(job) else _claim_shared(db, user, job))
    if item is None:
        await _release_daily_slot(db, enrollment)
        return None
    await emit(
        db,
        "item.claimed",
        actor_id=user["_id"],
        ref=(c.WORK_ITEMS, item["_id"]),
        job_id=job["_id"],
        data={"seq": item["seq"]},
    )
    return item


async def in_flight(db: Db, user: Doc, job: Doc) -> Doc | None:
    if exclusive(job):
        return await db[c.WORK_ITEMS].find_one(
            {"job_id": job["_id"], "holder_id": user["_id"], "state": {"$in": ["in_progress", "rework"]}}
        )
    open_attempt = await db[c.ATTEMPTS].find_one(
        {"user_id": user["_id"], "job_id": job["_id"], "kind": "task", "state": {"$in": ["draft", "rework"]}},
        sort=[("_id", -1)],
    )
    return await db[c.WORK_ITEMS].find_one({"_id": open_attempt["work_item_id"]}) if open_attempt else None


def _today() -> str:
    return utcnow().date().isoformat()


async def _reserve_daily_slot(db: Db, enrollment: Doc, cap: int) -> None:
    """Atomically count one claim against today's cap (counter resets when the day changes)."""
    today = _today()
    result = await db[c.ENROLLMENTS].update_one(
        {"_id": enrollment["_id"], "$or": [{"today": {"$ne": today}}, {"today_count": {"$lt": cap}}]},
        [
            {
                "$set": {
                    "today_count": {"$cond": [{"$eq": ["$today", today]}, {"$add": ["$today_count", 1]}, 1]},
                    "today": today,
                }
            }
        ],
    )
    if result.matched_count == 0:
        raise LimitReached(f"Daily limit of {cap} tasks reached; come back tomorrow")


async def _release_daily_slot(db: Db, enrollment: Doc) -> None:
    await db[c.ENROLLMENTS].update_one({"_id": enrollment["_id"], "today": _today()}, {"$inc": {"today_count": -1}})


async def _claim_exclusive(db: Db, user: Doc, job: Doc) -> Doc | None:
    me, now = user["_id"], utcnow()
    ttl = timedelta(hours=job["lifecycle"]["tasks"]["claim_ttl_hours"])
    item = await transition_item(
        db,
        {
            "job_id": job["_id"],
            "excluded_user_ids": {"$ne": me},
            "$or": [{"state": "ready"}, {"state": "in_progress", "lease_until": {"$lt": now}}],
        },
        "in_progress",
        from_={"ready", "in_progress"},
        set_={"holder_id": me, "lease_until": now + ttl},
        update={"$addToSet": {"worked_by": me}},
        sort=[("seq", 1)],
    )
    if item is not None:
        await _supersede_stale_drafts(db, user, job, keep_item_id=item["_id"])
    return item


async def _claim_shared(db: Db, user: Doc, job: Doc) -> Doc | None:
    """open: anyone may work any item once. consensus: at most k contributors per item."""
    me, tasks = user["_id"], job["lifecycle"]["tasks"]
    query: Doc = {
        "job_id": job["_id"],
        "state": "ready",
        "excluded_user_ids": {"$ne": me},
        "worked_by": {"$ne": me},
    }
    if tasks["distribution"] == "consensus":
        query[f"worked_by.{tasks['consensus_k'] - 1}"] = {"$exists": False}  # fewer than k so far
    item = await db[c.WORK_ITEMS].find_one_and_update(
        query,
        {"$push": {"worked_by": me}, "$set": {"updated_at": utcnow()}, "$inc": {"rev": 1}},
        sort=[("seq", 1)],
        return_document=ReturnDocument.AFTER,
    )
    if item is not None:
        await _open_draft(db, user, job, item, {})  # the draft is how we remember a shared claim
    return item


async def _supersede_stale_drafts(db: Db, user: Doc, job: Doc, *, keep_item_id: str) -> None:
    """A lapsed claim's draft must not block the one-draft-per-job rule."""
    stale = db[c.ATTEMPTS].find(
        {
            "user_id": user["_id"],
            "job_id": job["_id"],
            "kind": "task",
            "state": "draft",
            "work_item_id": {"$ne": keep_item_id},
        }
    )
    async for draft in stale:
        await transition_attempt(db, {"_id": draft["_id"]}, "superseded", from_={"draft"})


# ── Holding, drafts and submit ─────────────────────────────────────────────


async def held_item(db: Db, user: Doc, item_id: str) -> tuple[Doc, Doc]:
    """The item and its job, if the caller currently holds it."""
    item = await db[c.WORK_ITEMS].find_one({"_id": item_id})
    if item is None:
        raise NotFound(f"Item {item_id} not found")
    job = await db[c.JOBS].find_one({"_id": item["job_id"]})
    assert job is not None
    if exclusive(job):
        holds = item["holder_id"] == user["_id"] and item["state"] in ("in_progress", "rework")
    else:
        latest = await db[c.ATTEMPTS].find_one({"work_item_id": item_id, "user_id": user["_id"]}, sort=[("_id", -1)])
        holds = user["_id"] in item["worked_by"] and (latest is None or latest["state"] in ("draft", "rework"))
    if not holds:
        raise Forbidden("You do not hold this item")
    return item, job


async def my_draft(db: Db, user: Doc, job_id: str, item_id: str, *, session: Session | None = None) -> Doc | None:
    return await db[c.ATTEMPTS].find_one(
        {"user_id": user["_id"], "job_id": job_id, "kind": "task", "state": "draft", "work_item_id": item_id},
        session=session,
    )


async def _open_draft(db: Db, user: Doc, job: Doc, item: Doc, answers: dict[str, Any]) -> Doc:
    """Upsert the caller's draft for this item; a new draft pins the latest published task form."""
    form = await forms.get_form(db, job["_id"], "task")
    version, blocks = forms.latest_published(form)
    existing = await my_draft(db, user, job["_id"], item["_id"])
    if existing:
        blocks = forms.version_blocks(form, existing["form_version"])
    now = utcnow()
    try:
        draft = await db[c.ATTEMPTS].find_one_and_update(
            {
                "user_id": user["_id"],
                "job_id": job["_id"],
                "kind": "task",
                "state": "draft",
                "work_item_id": item["_id"],
            },
            {
                "$set": {"answers": forms.clean_answers(blocks, answers), "updated_at": now},
                "$inc": {"rev": 1},
                "$setOnInsert": {
                    "_id": new_id("att"),
                    "form_id": form["_id"],
                    "form_version": version,
                    "auto_score": None,
                    "stage": None,
                    "submitted_at": None,
                    "review_lease": None,
                    "created_at": now,
                },
            },
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
    except DuplicateKeyError as exc:
        raise Conflict("You already have an open draft on another item of this job") from exc
    assert draft is not None
    return draft


async def save_draft(db: Db, user: Doc, item_id: str, answers: dict[str, Any]) -> Doc:
    item, job = await held_item(db, user, item_id)
    draft = await _open_draft(db, user, job, item, answers)
    await emit(db, "attempt.draft_saved", actor_id=user["_id"], ref=(c.ATTEMPTS, draft["_id"]), job_id=job["_id"])
    return draft


async def expected_review_minutes(db: Db, job_id: str) -> int | None:
    """p50 of how long the job's last 200 reviews waited after submit."""
    rows = await (
        await db[c.REVIEWS].aggregate(
            [
                {"$match": {"job_id": job_id}},
                {"$sort": {"created_at": -1}},
                {"$limit": 200},
                {
                    "$group": {
                        "_id": None,
                        "p50": {"$percentile": {"input": "$wait_s", "p": [0.5], "method": "approximate"}},
                    }
                },
            ]
        )
    ).to_list()
    return math.ceil(rows[0]["p50"][0] / 60) if rows else None


async def submit(db: Db, user: Doc, item_id: str, answers: dict[str, Any]) -> tuple[Doc, int | None]:
    """Hand in the task. Returns (attempt, expected review minutes or None).

    Item, attempt(s), ledger row, queue job and event are written in one transaction.
    """
    item, job = await held_item(db, user, item_id)
    form = await forms.get_form(db, job["_id"], "task")
    qc = job["lifecycle"]["qc"]
    sampled = bool(qc["layers"]) and random.random() * 100 < qc["sample_rate"]
    stage = qc["layers"][0] if sampled else None

    async def write(session: Session) -> Doc:
        return await _write_submission(db, session, user, item, job, form, answers, stage)

    attempt = await in_transaction(db, write)
    return attempt, (await expected_review_minutes(db, job["_id"]) if sampled else None)


async def _write_submission(
    db: Db, session: Session, user: Doc, item: Doc, job: Doc, form: Doc, answers: dict[str, Any], stage: str | None
) -> Doc:
    me, item_id = user["_id"], item["_id"]
    draft = await my_draft(db, user, job["_id"], item_id, session=session)
    version = draft["form_version"] if draft else forms.latest_published(form)[0]
    blocks = forms.version_blocks(form, version)
    answers = forms.clean_answers(blocks, answers)
    if missing := forms.missing_required(blocks, answers):
        raise ValidationFailed("Answer every required question", missing_block_ids=missing)

    if exclusive(job):
        await transition_item(
            db,
            {"_id": item_id, "holder_id": me},
            LAYER_ITEM_STATE[stage] if stage else "accepted",
            from_={"in_progress", "rework"},
            set_={"lease_until": None},
            update={"$inc": {"attempt_count": 1}},
            session=session,
        )
    else:
        await db[c.WORK_ITEMS].update_one({"_id": item_id}, {"$inc": {"attempt_count": 1, "rev": 1}}, session=session)

    priors = db[c.ATTEMPTS].find({"work_item_id": item_id, "user_id": me, "state": "rework"}, session=session)
    async for prior in priors:
        await transition_attempt(db, {"_id": prior["_id"]}, "superseded", from_={"rework"}, session=session)

    now = utcnow()
    fields = {"answers": answers, "stage": stage, "submitted_at": now}
    if draft:
        attempt = await transition_attempt(
            db, {"_id": draft["_id"]}, "submitted", from_={"draft"}, set_=fields, session=session
        )
    else:
        attempt = {
            "_id": new_id("att"),
            "kind": "task",
            "job_id": job["_id"],
            "user_id": me,
            "work_item_id": item_id,
            "form_id": form["_id"],
            "form_version": version,
            "auto_score": None,
            "state": "submitted",
            "review_lease": None,
            "created_at": now,
            "updated_at": now,
            "rev": 0,
            **fields,
        }
        await db[c.ATTEMPTS].insert_one(attempt, session=session)
    if stage is None:  # not sampled: accepted and paid right away
        attempt = await transition_attempt(
            db, {"_id": attempt["_id"]}, "accepted", from_={"submitted"}, session=session
        )
        await ledger.create_for_attempt(db, attempt, job, item, actor_id=me, session=session)
    if item["is_gold"] and job["lifecycle"]["qc"]["auto_checks"]:
        await enqueue(
            db,
            Kind.auto_check,
            {"attempt_id": attempt["_id"]},
            idempotency_key=f"auto_check:{attempt['_id']}",
            session=session,
        )
    await emit(
        db,
        "task.submitted",
        actor_id=me,
        ref=(c.ATTEMPTS, attempt["_id"]),
        job_id=job["_id"],
        data={"item_id": item_id, "seq": item["seq"], "stage": stage},
        session=session,
    )
    return attempt


async def item_view(db: Db, user: Doc, item_id: str) -> dict[str, Any]:
    """Everything the holder needs to work: item, pinned form version (no answer keys), draft, last feedback."""
    item, job = await held_item(db, user, item_id)
    form = await forms.get_form(db, job["_id"], "task")
    draft = await my_draft(db, user, job["_id"], item_id)
    version = draft["form_version"] if draft else forms.latest_published(form)[0]
    last = await db[c.ATTEMPTS].find_one(
        {"work_item_id": item_id, "user_id": user["_id"], "state": {"$nin": ["draft", "superseded"]}},
        sort=[("_id", -1)],
    )
    review = await db[c.REVIEWS].find_one({"attempt_id": last["_id"]}, sort=[("created_at", -1)]) if last else None
    feedback = (
        {k: review[k] for k in ("decision", "reasons", "rubric", "comment", "layer", "created_at")} if review else None
    )
    return {
        "item": item,
        "form_version": version,
        "blocks": forms.public_blocks(forms.version_blocks(form, version)),
        "draft": draft,
        "last_feedback": feedback,
        "task_flow": job["task_flow"],
    }
