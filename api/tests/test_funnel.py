"""Explore, apply, assessment grading, offers."""

import httpx

from app.db import collections as c
from app.db.client import Db
from tests.conftest import CONSOLE, CONTRIBUTOR, HINDI, job_titled, login, user_by_email, work_job


async def assessment_answers(db: Db, job_id: str, *, correct: bool) -> dict[str, object]:
    form = await db[c.FORMS].find_one({"job_id": job_id, "kind": "assessment"})
    assert form is not None
    blocks = form["published"][str(form["version"])]
    answers: dict[str, object] = {}
    for b in blocks:
        if b["type"] == "single_choice":
            answers[b["id"]] = b["correct"] if correct else b["options"][0]
        elif b["type"] == "transcribe":
            answers[b["id"]] = b["correct"] if correct else "nothing like it"
        elif b["type"] == "mos_rating":
            answers[b["id"]] = {"Naturalness": 4}
    return answers


async def test_explore_hides_test_projects_and_answer_keys(seeded: Db, api: httpx.AsyncClient) -> None:
    listing = (await api.get(f"{CONTRIBUTOR}/explore")).json()  # public: no token needed
    titles = [card["job"]["title"] for card in listing["items"]]
    assert HINDI in titles and len(titles) == 5
    assert not any("[TEST]" in t for t in titles)
    hindi = next(card["job"] for card in listing["items"] if card["job"]["title"] == HINDI)
    assert hindi["pay"]["label"] == "₹18 per audio minute" and hindi["active_contributors"] == 1
    assert hindi["has_assessment"] and hindi["has_offer"] and hindi["language_name"] == "Hindi"

    test_job = await job_titled(seeded, "[TEST] Do not show on explore")
    assert test_job["status"] == "live"
    sana = await login(api, "sana@gmail.com", CONTRIBUTOR)
    assert (await api.get(f"{CONTRIBUTOR}/explore/{test_job['_id']}", headers=sana)).status_code == 404
    assert (await api.post(f"{CONTRIBUTOR}/jobs/{test_job['_id']}/apply", json={}, headers=sana)).status_code == 404

    job = await job_titled(seeded, HINDI)
    await api.post(f"{CONTRIBUTOR}/jobs/{job['_id']}/apply", json={"languages": ["hi", "pa"]}, headers=sana)
    detail = (await api.get(f"{CONTRIBUTOR}/explore/{job['_id']}", headers=sana)).json()
    assert detail["assessment"]["blocks"] and all("correct" not in b for b in detail["assessment"]["blocks"])
    assert "pa" in detail["prefill"]["languages"]  # new languages are written back to the profile
    filtered = (await api.get(f"{CONTRIBUTOR}/explore?category=vision")).json()
    assert [card["job"]["category"] for card in filtered["items"]] == ["vision"]


async def test_assessment_pass_then_offer_needs_upi(seeded: Db, api: httpx.AsyncClient) -> None:
    job = await job_titled(seeded, HINDI)
    sana = await login(api, "sana@gmail.com", CONTRIBUTOR)
    assert (await api.post(f"{CONTRIBUTOR}/jobs/{job['_id']}/apply", json={}, headers=sana)).status_code == 201
    answers = await assessment_answers(seeded, job["_id"], correct=True)
    result = (
        await api.post(f"{CONTRIBUTOR}/jobs/{job['_id']}/assessment", json={"answers": answers}, headers=sana)
    ).json()
    assert result["passed"] is True and result["score"] == 100 and result["enrollment"]["stage"] == "offered"

    no_upi = await api.post(f"{CONTRIBUTOR}/jobs/{job['_id']}/offer/accept", json={}, headers=sana)
    assert no_upi.status_code == 422 and no_upi.json()["field"] == "upi_id"
    ok = await api.post(f"{CONTRIBUTOR}/jobs/{job['_id']}/offer/accept", json={"upi_id": "sana@okhdfc"}, headers=sana)
    assert ok.status_code == 200 and ok.json()["stage"] == "active"
    assert (await user_by_email(seeded, "sana@gmail.com"))["upi_id"] == "sana@okhdfc"


async def test_assessment_fail_uses_up_attempts(seeded: Db, api: httpx.AsyncClient) -> None:
    job = await job_titled(seeded, HINDI)
    sana = await login(api, "sana@gmail.com", CONTRIBUTOR)
    await api.post(f"{CONTRIBUTOR}/jobs/{job['_id']}/apply", json={}, headers=sana)
    wrong = {"answers": await assessment_answers(seeded, job["_id"], correct=False)}
    first = (await api.post(f"{CONTRIBUTOR}/jobs/{job['_id']}/assessment", json=wrong, headers=sana)).json()
    assert first["passed"] is False and first["enrollment"]["stage"] == "assessment"  # one attempt left
    second = (await api.post(f"{CONTRIBUTOR}/jobs/{job['_id']}/assessment", json=wrong, headers=sana)).json()
    assert second["enrollment"]["stage"] == "rejected"
    third = await api.post(f"{CONTRIBUTOR}/jobs/{job['_id']}/assessment", json=wrong, headers=sana)
    assert third.status_code == 409


async def test_manual_assessment_goes_to_qc(db: Db, api: httpx.AsyncClient) -> None:
    job, admin = await work_job(db, n_items=1, manual_review=True)
    person_resp = await api.post(f"{CONTRIBUTOR}/auth/otp/request", json={"phone": "+919811111111"})
    assert person_resp.json()["dev_code"] == "000000"
    token = (
        await api.post(
            f"{CONTRIBUTOR}/auth/otp/verify",
            json={"phone": "+919811111111", "code": "000000", "source": {"utm_source": "apna"}},
        )
    ).json()
    headers = {"Authorization": f"Bearer {token['access_token']}"}
    assert token["user"]["source"] == {"utm_source": "apna"}
    await api.post(f"{CONTRIBUTOR}/jobs/{job['_id']}/apply", json={}, headers=headers)
    result = (
        await api.post(f"{CONTRIBUTOR}/jobs/{job['_id']}/assessment", json={"answers": {"q1": "A"}}, headers=headers)
    ).json()
    assert result["passed"] is None and result["enrollment"]["stage"] == "assessment_review"

    aditi = await login(api, admin["email"], CONSOLE)
    queue = (await api.get(f"{CONSOLE}/qc/queue?kind=assessment", headers=aditi)).json()
    [row] = queue["items"]
    decided = await api.post(
        f"{CONSOLE}/attempts/{row['attempt']['id']}/reviews", json={"decision": "accept"}, headers=aditi
    )
    assert decided.status_code == 201, decided.text
    enrollment = await db[c.ENROLLMENTS].find_one({"job_id": job["_id"], "user_id": token["user"]["id"]})
    assert enrollment is not None and enrollment["stage"] == "offered"
