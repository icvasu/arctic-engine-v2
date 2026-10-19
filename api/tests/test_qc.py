"""Layered QC, the ledger, reviewer leases, bulk decisions and blind review."""

from typing import Any

import httpx
import pytest

from app.db import collections as c
from app.db.client import Db
from app.domain.reviews import ReviewIn
from app.errors import Conflict, InvalidTransition
from app.services import ledger, qc, work
from tests.conftest import CONSOLE, HINDI, contributor, job_titled, login, user_by_email, work_job

ANSWER = {"label": "Street"}


async def test_two_layer_qc_then_ledger_exactly_once(db: Db) -> None:
    job, admin = await work_job(db, n_items=1, layers=["qc", "reviewer"])
    reviewer = await contributor(db, "Rev")
    await db[c.USERS].update_one({"_id": reviewer["_id"]}, {"$set": {"role": "reviewer"}})
    reviewer["role"] = "reviewer"
    await db[c.MEMBERSHIPS].insert_one({"_id": "mem_x", "user_id": reviewer["_id"], "project_id": job["project_id"]})
    a = await contributor(db, "Asha", job=job)
    item = await work.claim(db, a, job)
    assert item is not None
    attempt, _ = await work.submit(db, a, item["_id"], ANSWER)

    await qc.decide(db, admin, attempt["_id"], ReviewIn(decision="accept"))
    after_qc = await db[c.ATTEMPTS].find_one({"_id": attempt["_id"]})
    assert after_qc is not None and after_qc["state"] == "submitted" and after_qc["stage"] == "reviewer"
    assert (await db[c.WORK_ITEMS].find_one({"_id": item["_id"]}) or {})["state"] == "in_review"
    assert await db[c.LEDGER].count_documents({"attempt_id": attempt["_id"]}) == 0

    with pytest.raises(Conflict):  # the same person cannot sign off both layers
        await qc.decide(db, admin, attempt["_id"], ReviewIn(decision="accept"))
    await qc.decide(db, reviewer, attempt["_id"], ReviewIn(decision="accept"))
    done = await db[c.ATTEMPTS].find_one({"_id": attempt["_id"]})
    assert done is not None and done["state"] == "accepted" and done["stage"] is None
    assert (await db[c.WORK_ITEMS].find_one({"_id": item["_id"]}) or {})["state"] == "accepted"

    row = await db[c.LEDGER].find_one({"attempt_id": attempt["_id"]})
    assert row is not None and row["amount_paise"] == 1000 and row["status"] == "approved"
    # Retrying the side effect, or the decision, never makes a second row.
    again = await ledger.create_for_attempt(db, done, job, item, actor_id=None)
    assert again is not None and again["_id"] == row["_id"]
    with pytest.raises(InvalidTransition):
        await qc.decide(db, admin, attempt["_id"], ReviewIn(decision="accept"))
    assert await db[c.LEDGER].count_documents({"attempt_id": attempt["_id"]}) == 1
    assert await db[c.EVENTS].count_documents({"type": "ledger.created", "ref.id": row["_id"]}) == 1


async def test_decide_rolls_back_when_the_ledger_write_fails(db: Db, monkeypatch: pytest.MonkeyPatch) -> None:
    """A crash after the attempt is accepted but before the ledger row exists must not strand the task unpaid."""
    job, admin = await work_job(db, n_items=1)
    a = await contributor(db, "Asha", job=job)
    item = await work.claim(db, a, job)
    assert item is not None
    attempt, _ = await work.submit(db, a, item["_id"], ANSWER)

    real_create = ledger.create_for_attempt

    async def crash(*args: Any, **kwargs: Any) -> None:
        raise RuntimeError("process died before the ledger insert")

    monkeypatch.setattr(ledger, "create_for_attempt", crash)
    with pytest.raises(RuntimeError):
        await qc.decide(db, admin, attempt["_id"], ReviewIn(decision="accept"))

    # Everything rolled back: still waiting at its layer, item still in QC, no review, no event, no money.
    rolled_back = await db[c.ATTEMPTS].find_one({"_id": attempt["_id"]})
    assert rolled_back is not None and rolled_back["state"] == "submitted" and rolled_back["stage"] == "qc"
    assert (await db[c.WORK_ITEMS].find_one({"_id": item["_id"]}) or {})["state"] == "in_qc"
    assert await db[c.REVIEWS].count_documents({"attempt_id": attempt["_id"]}) == 0
    assert await db[c.EVENTS].count_documents({"type": "review.accept", "ref.id": attempt["_id"]}) == 0
    assert await db[c.LEDGER].count_documents({"attempt_id": attempt["_id"]}) == 0

    monkeypatch.setattr(ledger, "create_for_attempt", real_create)
    await qc.decide(db, admin, attempt["_id"], ReviewIn(decision="accept"))
    done = await db[c.ATTEMPTS].find_one({"_id": attempt["_id"]})
    assert done is not None and done["state"] == "accepted"
    assert await db[c.LEDGER].count_documents({"attempt_id": attempt["_id"]}) == 1
    assert await db[c.REVIEWS].count_documents({"attempt_id": attempt["_id"]}) == 1


async def test_submit_rolls_back_as_a_whole(db: Db, monkeypatch: pytest.MonkeyPatch) -> None:
    job, _ = await work_job(db, n_items=1)
    a = await contributor(db, "Asha", job=job)
    item = await work.claim(db, a, job)
    assert item is not None

    async def crash(*args: Any, **kwargs: Any) -> None:
        raise RuntimeError("process died before the event write")

    monkeypatch.setattr(work, "emit", crash)
    with pytest.raises(RuntimeError):
        await work.submit(db, a, item["_id"], ANSWER)
    held = await db[c.WORK_ITEMS].find_one({"_id": item["_id"]})
    assert held is not None and held["state"] == "in_progress" and held["attempt_count"] == 0
    assert await db[c.ATTEMPTS].count_documents({"work_item_id": item["_id"], "state": {"$ne": "draft"}}) == 0

    monkeypatch.undo()
    attempt, _ = await work.submit(db, a, item["_id"], ANSWER)
    assert attempt["state"] == "submitted"


async def test_qc_next_leases_to_one_reviewer(seeded: Db, api: httpx.AsyncClient) -> None:
    meera = await login(api, "meera@vendor.qc", CONSOLE)
    kabir = await login(api, "kabir@arctic.ai", CONSOLE)
    first = await api.post(f"{CONSOLE}/qc/next", json={"layer": "qc"}, headers=meera)
    assert first.status_code == 200, first.text
    attempt_id = first.json()["attempt"]["id"]
    assert first.json()["attempt"]["review_lease"]["by"] == (await user_by_email(seeded, "meera@vendor.qc"))["_id"]

    second = await api.post(f"{CONSOLE}/qc/next", json={"layer": "qc"}, headers=kabir)
    assert second.status_code == 204  # the only qc attempt is leased to Meera
    blocked = await api.post(f"{CONSOLE}/attempts/{attempt_id}/reviews", json={"decision": "accept"}, headers=kabir)
    assert blocked.status_code == 409
    ok = await api.post(f"{CONSOLE}/attempts/{attempt_id}/reviews", json={"decision": "accept"}, headers=meera)
    assert ok.status_code == 201, ok.text


async def test_bulk_decide(seeded: Db, api: httpx.AsyncClient) -> None:
    job = await job_titled(seeded, HINDI)
    attempt_ids = []
    for name in ("Asha", "Bilal", "Chitra"):
        person = await contributor(seeded, name, job=job)
        item = await work.claim(seeded, person, job)
        assert item is not None
        blocks = (await seeded[c.FORMS].find_one({"job_id": job["_id"], "kind": "task"}) or {})["published"]["1"]
        attempt, _ = await work.submit(
            seeded,
            person,
            item["_id"],
            {blocks[1]["id"]: [{"start": 0, "end": 1, "text": "x"}], blocks[2]["id"]: "Clean"},
        )
        attempt_ids.append(attempt["_id"])
    meera = await login(api, "meera@vendor.qc", CONSOLE)
    response = await api.post(
        f"{CONSOLE}/qc/bulk", json={"attempt_ids": [*attempt_ids, "att_missing"], "decision": "accept"}, headers=meera
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert sorted(body["done"]) == sorted(attempt_ids)
    assert list(body["failed"]) == ["att_missing"]
    staged = await seeded[c.ATTEMPTS].count_documents({"_id": {"$in": attempt_ids}, "stage": "reviewer"})
    assert staged == 3
    too_many = await api.post(
        f"{CONSOLE}/qc/bulk", json={"attempt_ids": ["x"] * 201, "decision": "accept"}, headers=meera
    )
    assert too_many.status_code == 422


async def test_queue_is_blind_for_qc_and_has_stats(seeded: Db, api: httpx.AsyncClient) -> None:
    meera = await login(api, "meera@vendor.qc", CONSOLE)
    queue = (await api.get(f"{CONSOLE}/qc/queue", headers=meera)).json()
    assert queue["stats"]["pending"] == 1 and queue["stats"]["p50_wait_s"] is not None
    row = queue["items"][0]
    assert row["attempt"]["user_id"] is None and row["attempt"]["user_name"] is None
    detail = (await api.get(f"{CONSOLE}/attempts/{row['attempt']['id']}", headers=meera)).json()
    assert detail["attempt"]["user_id"] is None
    aditi = await login(api, "aditi@arctic.ai", CONSOLE)
    admin_view = (await api.get(f"{CONSOLE}/attempts/{row['attempt']['id']}", headers=aditi)).json()
    assert admin_view["attempt"]["user_name"] == "Arjun Nair"
    banded = (await api.get(f"{CONSOLE}/qc/queue?score_min=50", headers=meera)).json()
    assert banded["stats"]["pending"] == 0  # the seeded attempt has no auto score
