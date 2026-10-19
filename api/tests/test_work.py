"""Claim, lease expiry, reject exclusion, rework, and form-version pinning."""

import asyncio
from datetime import timedelta

import pytest

from app.db import collections as c
from app.db.client import Db
from app.domain.common import utcnow
from app.domain.forms import Block
from app.domain.reviews import ReviewIn
from app.errors import Forbidden
from app.services import forms, qc, work
from tests.conftest import contributor, work_job

ANSWER = {"label": "Street"}


async def test_claim_race_has_exactly_one_winner(db: Db) -> None:
    job, _ = await work_job(db, n_items=1)
    a = await contributor(db, "Asha", job=job)
    b = await contributor(db, "Bilal", job=job)
    results = await asyncio.gather(work.claim(db, a, job), work.claim(db, b, job))
    winners = [r for r in results if r is not None]
    assert len(winners) == 1
    item = await db[c.WORK_ITEMS].find_one({"job_id": job["_id"]})
    assert item is not None and item["state"] == "in_progress"
    assert item["holder_id"] in (a["_id"], b["_id"])


async def test_many_claims_never_share_an_item(db: Db) -> None:
    job, _ = await work_job(db, n_items=5)
    people = [await contributor(db, f"P{i}", job=job) for i in range(20)]
    results = await asyncio.gather(*(work.claim(db, p, job) for p in people))
    taken = [r["_id"] for r in results if r is not None]
    assert len(taken) == 5 and len(set(taken)) == 5


async def test_lazy_lease_expiry_lets_someone_else_claim(db: Db) -> None:
    job, _ = await work_job(db, n_items=1)
    a = await contributor(db, "Asha", job=job)
    b = await contributor(db, "Bilal", job=job)
    item = await work.claim(db, a, job)
    assert item is not None
    assert await work.claim(db, b, job) is None  # lease still valid

    await db[c.WORK_ITEMS].update_one({"_id": item["_id"]}, {"$set": {"lease_until": utcnow() - timedelta(seconds=1)}})
    taken = await work.claim(db, b, job)
    assert taken is not None and taken["_id"] == item["_id"] and taken["holder_id"] == b["_id"]
    with pytest.raises(Forbidden):
        await work.submit(db, a, item["_id"], ANSWER)


async def test_exclusive_reject_excludes_the_contributor(db: Db) -> None:
    job, admin = await work_job(db, n_items=1)
    a = await contributor(db, "Asha", job=job)
    b = await contributor(db, "Bilal", job=job)
    item = await work.claim(db, a, job)
    assert item is not None
    attempt, _ = await work.submit(db, a, item["_id"], ANSWER)
    await qc.decide(db, admin, attempt["_id"], ReviewIn(decision="reject", comment="Wrong label"))

    item = await db[c.WORK_ITEMS].find_one({"_id": item["_id"]})
    assert item is not None
    assert item["state"] == "ready" and item["holder_id"] is None and a["_id"] in item["excluded_user_ids"]
    assert await work.claim(db, a, job) is None
    again = await work.claim(db, b, job)
    assert again is not None and again["_id"] == item["_id"]


async def test_rework_returns_to_the_same_holder(db: Db) -> None:
    job, admin = await work_job(db, n_items=2)
    a = await contributor(db, "Asha", job=job)
    item = await work.claim(db, a, job)
    assert item is not None
    first, _ = await work.submit(db, a, item["_id"], ANSWER)
    await qc.decide(db, admin, first["_id"], ReviewIn(decision="rework", comment="Look again"))

    held = await db[c.WORK_ITEMS].find_one({"_id": item["_id"]})
    assert held is not None and held["state"] == "rework" and held["holder_id"] == a["_id"]
    again = await work.claim(db, a, job)
    assert again is not None and again["_id"] == item["_id"]  # not the second, untouched item
    view = await work.item_view(db, a, item["_id"])
    assert view["last_feedback"]["decision"] == "rework"

    second, _ = await work.submit(db, a, item["_id"], {"label": "Indoor"})
    old = await db[c.ATTEMPTS].find_one({"_id": first["_id"]})
    assert old is not None and old["state"] == "superseded"
    assert second["state"] == "submitted" and second["stage"] == "qc"


async def test_attempt_keeps_its_pinned_form_version(db: Db) -> None:
    job, admin = await work_job(db, n_items=1)
    a = await contributor(db, "Asha", job=job)
    item = await work.claim(db, a, job)
    assert item is not None
    draft = await work.save_draft(db, a, item["_id"], {"label": "Street", "params": {"emotion": "angry"}})
    assert draft["form_version"] == 1
    assert "params" not in draft["answers"]  # unknown keys are ignored, payload.params is untouchable

    new_blocks = [Block(id="label", type="image_classify", label="Changed in v2", options=["Street", "Indoor"])]
    await forms.save_draft(db, admin, job, "task", new_blocks)
    await forms.publish(db, admin, job, "task")

    view = await work.item_view(db, a, item["_id"])
    assert view["form_version"] == 1 and view["blocks"][0]["label"] != "Changed in v2"
    attempt, _ = await work.submit(db, a, item["_id"], ANSWER)
    assert attempt["form_version"] == 1
    detail = await qc.attempt_view(db, admin, attempt)
    assert detail["blocks"][0]["label"] != "Changed in v2"


async def test_daily_cap_is_enforced(db: Db) -> None:
    from app.domain.jobs import JobPatch, Lifecycle
    from app.errors import LimitReached
    from app.services import jobs

    job, admin = await work_job(db, n_items=3, layers=[])
    lifecycle = Lifecycle.model_validate(job["lifecycle"])
    lifecycle.tasks.daily_cap = 1
    job = await jobs.patch_job(db, admin, job, JobPatch(rev=job["rev"], lifecycle=lifecycle))
    a = await contributor(db, "Asha", job=job)
    item = await work.claim(db, a, job)
    assert item is not None
    await work.submit(db, a, item["_id"], ANSWER)  # no QC layers: accepted and paid at once
    with pytest.raises(LimitReached):
        await work.claim(db, a, job)
