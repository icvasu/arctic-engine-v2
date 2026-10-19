"""Console rules: go-live gate, block validation, role guards, surfaces, errors."""

import httpx

from app.db.client import Db
from tests.conftest import CONSOLE, CONTRIBUTOR, HINDI, job_titled, login


async def new_job(api: httpx.AsyncClient, headers: dict[str, str], project_id: str) -> dict[str, object]:
    templates = (await api.get(f"{CONSOLE}/templates", headers=headers)).json()
    stt = next(t["id"] for t in templates if t["key"] == "stt_transcription")
    response = await api.post(
        f"{CONSOLE}/projects/{project_id}/jobs",
        json={
            "title": "Bhojpuri STT",
            "language": "bho",
            "template_ids": [stt],
            "payment": {"rate_inr": 20, "unit": "audio_minute"},
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    job: dict[str, object] = response.json()
    return job


async def test_go_live_is_gated_server_side(seeded: Db, api: httpx.AsyncClient) -> None:
    rohan = await login(api, "rohan@arctic.ai", CONSOLE)
    project_id = (await job_titled(seeded, HINDI))["project_id"]
    job = await new_job(api, rohan, project_id)
    assert job["lifecycle"]["payment"]["rate_inr"] == 20  # type: ignore[index]

    response = await api.patch(f"{CONSOLE}/jobs/{job['id']}", json={"rev": job["rev"], "status": "live"}, headers=rohan)
    assert response.status_code == 422
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert body["code"] == "go_live_checks_failed"
    checklist = (await api.get(f"{CONSOLE}/jobs/{job['id']}/checklist", headers=rohan)).json()["checks"]
    assert body["unmet"] == [c["label"] for c in checklist if not c["ok"]]
    assert {c["key"] for c in checklist if not c["ok"]} == {"overview", "task_form", "assessment_form", "items"}

    stale = await api.patch(f"{CONSOLE}/jobs/{job['id']}", json={"rev": 99, "title": "x"}, headers=rohan)
    assert stale.status_code == 409


async def test_form_rejects_blocks_the_templates_do_not_power(seeded: Db, api: httpx.AsyncClient) -> None:
    rohan = await login(api, "rohan@arctic.ai", CONSOLE)
    job = await job_titled(seeded, HINDI)
    blocks = [
        {"id": "b1", "type": "image_prompt", "label": "Look"},  # a basic: always allowed
        {"id": "b2", "type": "transcribe", "label": "Type it"},  # powered by the STT template
        {"id": "b3", "type": "bbox", "label": "Draw boxes"},  # vision only
    ]
    response = await api.put(f"{CONSOLE}/jobs/{job['_id']}/forms/task", json={"blocks": blocks}, headers=rohan)
    assert response.status_code == 422
    assert response.json()["invalid_types"] == ["bbox"]
    ok = await api.put(f"{CONSOLE}/jobs/{job['_id']}/forms/task", json={"blocks": blocks[:2]}, headers=rohan)
    assert ok.status_code == 200 and ok.json()["version"] == 1  # draft saved, published v1 untouched


async def test_role_guards_and_project_scope(seeded: Db, api: httpx.AsyncClient) -> None:
    meera = await login(api, "meera@vendor.qc", CONSOLE)
    rohan = await login(api, "rohan@arctic.ai", CONSOLE)
    ego = await job_titled(seeded, "Kitchen action segmentation")  # Atlas: Meera is not a member
    assert (await api.get(f"{CONSOLE}/jobs/{ego['_id']}", headers=meera)).status_code == 403
    assert (await api.get(f"{CONSOLE}/users", headers=meera)).status_code == 403
    assert (await api.post(f"{CONSOLE}/ledger/pay", json={"ids": ["led_x"]}, headers=rohan)).status_code == 403
    jobs = (await api.get(f"{CONSOLE}/jobs", headers=meera)).json()["items"]
    assert ego["_id"] not in {j["id"] for j in jobs}


async def test_tokens_do_not_cross_surfaces(seeded: Db, api: httpx.AsyncClient) -> None:
    sana = await login(api, "sana@gmail.com", CONTRIBUTOR)
    aditi = await login(api, "aditi@arctic.ai", CONSOLE)
    assert (await api.get(f"{CONTRIBUTOR}/me", headers=sana)).status_code == 200
    assert (await api.get(f"{CONSOLE}/me", headers=sana)).status_code == 401
    assert (await api.get(f"{CONSOLE}/users", headers=sana)).status_code == 401
    assert (await api.get(f"{CONTRIBUTOR}/me", headers=aditi)).status_code == 401
    # Staff cannot even obtain a contributor token, and vice versa.
    assert (await api.post(f"{CONTRIBUTOR}/auth/dev-login", json={"email": "aditi@arctic.ai"})).status_code == 403
    assert (await api.post(f"{CONSOLE}/auth/dev-login", json={"email": "sana@gmail.com"})).status_code == 403


async def test_console_password_login(seeded: Db, api: httpx.AsyncClient) -> None:
    bad = await api.post(f"{CONSOLE}/auth/login", json={"email": "kabir@arctic.ai", "password": "nope-nope"})
    assert bad.status_code == 401
    good = await api.post(f"{CONSOLE}/auth/login", json={"email": "kabir@arctic.ai", "password": "arctic-demo-2026"})
    assert good.status_code == 200 and good.json()["user"]["role"] == "reviewer"


async def test_errors_carry_cors_and_request_id(seeded: Db, api: httpx.AsyncClient) -> None:
    response = await api.get(
        f"{CONSOLE}/users", headers={"Origin": "http://localhost:5184", "X-Request-Id": "req_test123"}
    )
    assert response.status_code == 401
    assert response.headers["access-control-allow-origin"] == "http://localhost:5184"
    assert response.headers["x-request-id"] == "req_test123"
    assert response.json()["request_id"] == "req_test123"


async def test_overview_and_ledger_show_names(seeded: Db, api: httpx.AsyncClient) -> None:
    aditi = await login(api, "aditi@arctic.ai", CONSOLE)
    overview = (await api.get(f"{CONSOLE}/overview", headers=aditi)).json()
    assert overview["live_jobs"] == 6 and overview["qc_pending"] == 1  # 5 explorable + 1 in a test project
    assert overview["approved_paise"] == 7200 and overview["paid_paise"] == 5400
    ledger = (await api.get(f"{CONSOLE}/ledger", headers=aditi)).json()
    assert {row["user_name"] for row in ledger["items"]} == {"Arjun Nair"}
    assert ledger["totals"]["total"] == 12600


async def test_no_trailing_slash_redirects(seeded: Db, api: httpx.AsyncClient) -> None:
    """A 307 to an absolute URL breaks behind the web proxy (the browser drops auth), so 404, never redirect."""
    aditi = await login(api, "aditi@arctic.ai", CONSOLE)
    response = await api.get(f"{CONSOLE}/jobs/", headers=aditi)
    assert response.status_code == 404


async def test_attempt_view_carries_qc_journey_for_external_qc(seeded: Db, api: httpx.AsyncClient) -> None:
    meera = await login(api, "meera@vendor.qc", CONSOLE)
    leased = await api.post(f"{CONSOLE}/qc/next", json={"layer": "qc"}, headers=meera)
    assert leased.status_code == 200, leased.text
    view = (await api.get(f"{CONSOLE}/attempts/{leased.json()['attempt']['id']}", headers=meera)).json()
    assert "accept" in view["qc_journey"]["decisions"]
