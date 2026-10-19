"""Review: the QC queue, reviewer leases, decisions across layers, and the attempt detail view."""

from datetime import timedelta
from typing import Any

from pymongo import ReturnDocument

from app.auth import ensure_job_access, job_ids_for
from app.db import collections as c
from app.db.client import Db, Doc
from app.db.tx import Session, in_transaction
from app.domain.common import utcnow
from app.domain.reviews import NextIn, ReviewIn
from app.domain.users import Role
from app.errors import AppError, Conflict, Forbidden, InvalidTransition, NotFound, ValidationFailed
from app.ids import new_id
from app.services import forms, funnel, ledger, users
from app.services.events import emit
from app.services.work import LAYER_ITEM_STATE, exclusive, transition_attempt, transition_item

REVIEW_LEASE = timedelta(minutes=10)

# Which layers each role may look at, and which it may decide on.
VIEW_LAYERS: dict[str, list[str]] = {
    Role.qc: ["qc"],
    Role.reviewer: ["qc", "reviewer"],
    Role.manager: ["qc", "reviewer"],
    Role.admin: ["qc", "reviewer"],
}
DECIDE_LAYERS: dict[str, list[str]] = {
    Role.qc: ["qc"],
    Role.reviewer: ["qc", "reviewer"],
    Role.admin: ["qc", "reviewer"],
}


# ── Queue ──────────────────────────────────────────────────────────────────


async def queue_match(db: Db, user: Doc, f: NextIn) -> Doc:
    layers = VIEW_LAYERS[user["role"]]
    if f.layer and f.layer not in layers:
        raise Forbidden(f"A {user['role']} cannot see the {f.layer} layer")
    match: Doc = {"stage": f.layer} if f.layer else {"stage": {"$in": layers}}
    scope = await job_ids_for(db, user)
    if f.job_id:
        if scope is not None and f.job_id not in scope:
            raise Forbidden("You are not a member of this job's project")
        match["job_id"] = f.job_id
    elif scope is not None:
        match["job_id"] = {"$in": scope}
    if f.kind:
        match["kind"] = f.kind
    score = {k: v for k, v in (("$gte", f.score_min), ("$lte", f.score_max)) if v is not None}
    if score:
        match["auto_score"] = score
    return match


def _stats_stage(now: Any) -> list[Doc]:
    return [
        {
            "$group": {
                "_id": None,
                "pending": {"$sum": 1},
                "oldest": {"$min": "$submitted_at"},
                "p50": {
                    "$percentile": {
                        "input": {"$subtract": [now, "$submitted_at"]},
                        "p": [0.5],
                        "method": "approximate",
                    }
                },
            }
        }
    ]


def _stats(rows: list[Doc], now: Any) -> dict[str, Any]:
    if not rows:
        return {"pending": 0, "oldest_age_s": None, "p50_wait_s": None}
    row = rows[0]
    return {
        "pending": row["pending"],
        "oldest_age_s": (now - row["oldest"]).total_seconds(),
        "p50_wait_s": row["p50"][0] / 1000,
    }


async def queue(db: Db, user: Doc, f: NextIn, *, cursor: str | None, limit: int) -> dict[str, Any]:
    """Oldest first. Rows and stats come from one aggregation over the same match."""
    match = await queue_match(db, user, f)
    limit = max(1, min(limit, 200))
    page_match: Doc = {}
    if cursor and (after := await db[c.ATTEMPTS].find_one({"_id": cursor}, {"submitted_at": 1})):
        sa = after["submitted_at"]
        page_match = {"$or": [{"submitted_at": {"$gt": sa}}, {"submitted_at": sa, "_id": {"$gt": cursor}}]}
    now = utcnow()
    result = await (
        await db[c.ATTEMPTS].aggregate(
            [
                {"$match": match},
                {
                    "$facet": {
                        "rows": [
                            {"$match": page_match},
                            {"$sort": {"submitted_at": 1, "_id": 1}},
                            {"$limit": limit + 1},
                        ],
                        "stats": _stats_stage(now),
                    }
                },
            ]
        )
    ).to_list()
    rows, stats = result[0]["rows"], result[0]["stats"]
    more = len(rows) > limit
    rows = rows[:limit]
    titles = await users.job_titles(db, {a["job_id"] for a in rows})
    jobs = {j["_id"]: j async for j in db[c.JOBS].find({"_id": {"$in": list(titles)}}, {"qc_journey.blind": 1})}
    names = await users.names(db, {a["user_id"] for a in rows})
    items = [
        {
            "attempt": present_attempt(a, jobs[a["job_id"]], user, names),
            "job_title": titles.get(a["job_id"], ""),
            "waited_s": (now - a["submitted_at"]).total_seconds(),
        }
        for a in rows
    ]
    return {
        "items": items,
        "next_cursor": rows[-1]["_id"] if more else None,
        "stats": _stats(stats, now),
        "applied_filter": {k: v for k, v in f.model_dump().items() if v is not None},
    }


async def queue_stats(db: Db, user: Doc) -> dict[str, Any]:
    match = await queue_match(db, user, NextIn())
    now = utcnow()
    rows = await (await db[c.ATTEMPTS].aggregate([{"$match": match}, *_stats_stage(now)])).to_list()
    return _stats(rows, now)


def blind_for(user: Doc, job: Doc) -> bool:
    return bool(job["qc_journey"]["blind"]) and user["role"] in (Role.qc, Role.reviewer)


def present_attempt(attempt: Doc, job: Doc, viewer: Doc, names: dict[str, str]) -> Doc:
    """Staff view of an attempt: the contributor's name, or no identity at all under blind QC."""
    if blind_for(viewer, job):
        return {**attempt, "user_id": None, "user_name": None}
    return {**attempt, "user_name": names.get(attempt["user_id"])}


async def lease_next(db: Db, user: Doc, f: NextIn) -> Doc | None:
    """Give the caller the oldest unleased attempt for REVIEW_LEASE, so two reviewers never collide."""
    if user["role"] not in DECIDE_LAYERS:
        raise Forbidden("Only qc, reviewer and admin can review")
    match = await queue_match(db, user, f)
    match["stage"] = {"$in": [s for s in DECIDE_LAYERS[user["role"]] if not f.layer or s == f.layer]}
    now = utcnow()
    match["$or"] = [
        {"review_lease": None},
        {"review_lease.until": {"$lt": now}},
        {"review_lease.by": user["_id"]},
    ]
    attempt = await db[c.ATTEMPTS].find_one_and_update(
        match,
        {"$set": {"review_lease": {"by": user["_id"], "until": now + REVIEW_LEASE}}},
        sort=[("submitted_at", 1), ("_id", 1)],
        return_document=ReturnDocument.AFTER,
    )
    if attempt is not None:
        await emit(
            db,
            "review.leased",
            actor_id=user["_id"],
            ref=(c.ATTEMPTS, attempt["_id"]),
            job_id=attempt["job_id"],
        )
    return attempt


# ── Decide ─────────────────────────────────────────────────────────────────


def plan(attempt: Doc, job: Doc, layer: str, decision: str) -> tuple[str, str | None, str]:
    """(attempt state, next layer or None, item state) for a decision at `layer`."""
    if decision == "escalate":
        if layer == "reviewer":
            raise InvalidTransition("Nothing above the reviewer layer to escalate to")
        return "submitted", "reviewer", "in_review"
    if decision == "accept":
        layers = job["lifecycle"]["qc"]["layers"]
        later = layers[layers.index(layer) + 1 :] if layer in layers else []
        return ("submitted", later[0], LAYER_ITEM_STATE[later[0]]) if later else ("accepted", None, "accepted")
    if decision == "rework":
        if attempt["kind"] == "assessment":
            raise ValidationFailed("Assessments cannot be sent back for rework")
        return "rework", None, "rework"
    return "rejected", None, "ready"


def _check_input(job: Doc, body: ReviewIn) -> None:
    journey = job["qc_journey"]
    if body.decision not in journey["decisions"]:
        raise ValidationFailed(f"Decision {body.decision!r} is not enabled for this job")
    if body.decision == "reject" and journey["comment_on_reject"] and not body.comment.strip():
        raise ValidationFailed("A comment is required when rejecting")
    if unknown := set(body.rubric) - {r["id"] for r in journey["rubric"]}:
        raise ValidationFailed(f"Unknown rubric ids: {', '.join(sorted(unknown))}")
    if unknown := set(body.reasons) - set(journey["reasons"]):
        raise ValidationFailed(f"Unknown reasons: {', '.join(sorted(unknown))}")


async def decide(db: Db, user: Doc, attempt_id: str, body: ReviewIn) -> Doc:
    """One decision at the attempt's current layer.

    Attempt, item, review, enrollment or ledger row, and event are written in one transaction, so a
    crash part-way leaves the attempt waiting at its layer and a retry decides it cleanly.
    """
    found = await db[c.ATTEMPTS].find_one({"_id": attempt_id}, {"job_id": 1})
    if found is None:
        raise NotFound(f"Attempt {attempt_id} not found")
    job = await ensure_job_access(db, user, found["job_id"])
    _check_input(job, body)

    async def write(session: Session) -> Doc:
        return await _write_decision(db, session, user, job, attempt_id, body)

    return await in_transaction(db, write)


async def _write_decision(db: Db, session: Session, user: Doc, job: Doc, attempt_id: str, body: ReviewIn) -> Doc:
    attempt = await db[c.ATTEMPTS].find_one({"_id": attempt_id}, session=session)
    assert attempt is not None
    layer = attempt["stage"]
    if attempt["state"] != "submitted" or layer is None:
        raise InvalidTransition(f"Attempt is {attempt['state']} and not waiting for review")
    if layer not in DECIDE_LAYERS.get(user["role"], []):
        raise Forbidden(f"A {user['role']} cannot decide at the {layer} layer")
    now = utcnow()
    lease = attempt.get("review_lease")
    if lease and lease["by"] != user["_id"] and lease["until"] > now:
        raise Conflict("Another reviewer is working on this attempt", leased_until=lease["until"].isoformat())
    if await db[c.REVIEWS].find_one({"attempt_id": attempt_id, "reviewer_id": user["_id"]}, session=session):
        raise Conflict("You already reviewed this attempt at an earlier layer")
    attempt_to, next_layer, item_to = plan(attempt, job, layer, body.decision)

    # The stage in the filter makes this the single winner for this layer's decision.
    attempt = await transition_attempt(
        db,
        {"_id": attempt_id, "stage": layer},
        attempt_to,
        from_={"submitted"},
        set_={"stage": next_layer, "review_lease": None},
        session=session,
    )
    review: Doc = {
        "_id": new_id("rev"),
        "attempt_id": attempt_id,
        "job_id": job["_id"],
        "layer": layer,
        "reviewer_id": user["_id"],
        **body.model_dump(),
        "wait_s": (now - attempt["submitted_at"]).total_seconds(),
        "created_at": now,
    }
    await db[c.REVIEWS].insert_one(review, session=session)
    if attempt["kind"] == "assessment":
        if attempt_to in ("accepted", "rejected"):
            accepted = attempt_to == "accepted"
            await funnel.decide_assessment(db, user, attempt, job, accepted, session=session)
    else:
        await _move_item(db, session, attempt, job, item_to)
        if attempt_to == "accepted":
            item = await db[c.WORK_ITEMS].find_one({"_id": attempt["work_item_id"]}, session=session)
            await ledger.create_for_attempt(db, attempt, job, item, actor_id=user["_id"], session=session)
    await emit(
        db,
        f"review.{body.decision}",
        actor_id=user["_id"],
        ref=(c.ATTEMPTS, attempt_id),
        job_id=job["_id"],
        data={"layer": layer, "review_id": review["_id"], "next_layer": next_layer},
        session=session,
    )
    return review


async def _move_item(db: Db, session: Session, attempt: Doc, job: Doc, to: str) -> None:
    item_id, author = attempt["work_item_id"], attempt["user_id"]
    if not exclusive(job):  # shared items are not owned by one attempt; only remember a rejected author
        if to == "ready":
            await db[c.WORK_ITEMS].update_one(
                {"_id": item_id}, {"$addToSet": {"excluded_user_ids": author}}, session=session
            )
        return
    if to == "ready":  # rejected: back to the pool, never to the same contributor
        await transition_item(
            db,
            {"_id": item_id},
            "ready",
            set_={"holder_id": None, "lease_until": None},
            update={"$addToSet": {"excluded_user_ids": author}},
            session=session,
        )
    else:  # rework keeps the same holder
        await transition_item(db, {"_id": item_id}, to, session=session)


async def bulk_decide(db: Db, user: Doc, attempt_ids: list[str], body: ReviewIn) -> tuple[list[str], dict[str, str]]:
    """Each attempt is its own `decide` (its own transaction), never one giant transaction."""
    done, failed = [], {}
    for attempt_id in dict.fromkeys(attempt_ids):
        try:
            await decide(db, user, attempt_id, body)
            done.append(attempt_id)
        except AppError as exc:
            failed[attempt_id] = exc.detail
    return done, failed


# ── Detail views ───────────────────────────────────────────────────────────


async def attempt_view(db: Db, user: Doc, attempt: Doc) -> dict[str, Any]:
    """Staff view: attempt, the exact form version it was made against, item and review trail."""
    job = await ensure_job_access(db, user, attempt["job_id"])
    form = await db[c.FORMS].find_one({"_id": attempt["form_id"]})
    assert form is not None
    reviews = await db[c.REVIEWS].find({"attempt_id": attempt["_id"]}).sort("created_at", 1).to_list()
    names = await users.names(db, {attempt["user_id"], *(r["reviewer_id"] for r in reviews)})
    item = await db[c.WORK_ITEMS].find_one({"_id": attempt["work_item_id"]}) if attempt["work_item_id"] else None
    return {
        "attempt": present_attempt(attempt, job, user, names),
        "job_title": job["title"],
        "qc_journey": job["qc_journey"],
        "blocks": forms.version_blocks(form, attempt["form_version"]),
        "item": item,
        "reviews": [{**r, "reviewer_name": names.get(r["reviewer_id"])} for r in reviews],
    }


async def get_attempt(db: Db, attempt_id: str) -> Doc:
    attempt = await db[c.ATTEMPTS].find_one({"_id": attempt_id})
    if attempt is None:
        raise NotFound(f"Attempt {attempt_id} not found")
    return attempt
