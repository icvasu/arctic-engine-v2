"""Tests run against a real, throwaway mongod: started once per session, one fresh database per test."""

import shutil
import socket
import subprocess
import tempfile
import time
from collections.abc import AsyncIterator, Iterator
from typing import Any
from uuid import uuid4

import httpx
import pytest
from pymongo import MongoClient

from app.config import Settings
from app.db import collections as c
from app.db.client import Db, Doc, connect
from app.db.migrate import migrate
from app.domain.common import utcnow
from app.domain.jobs import JobPatch, Lifecycle, PaymentIn
from app.domain.projects import ProjectCreate
from app.ids import new_id
from app.main import create_app
from app.seed import configure, new_job, rows, seed, set_form
from app.services import forms, items, jobs, projects
from app.services.users import new_user_doc

CONTRIBUTOR = "/v1"
CONSOLE = "/console/v1"


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _wait(check: Any, attempts: int = 120) -> None:
    """Poll `check` until it returns something truthy without raising."""
    for _ in range(attempts):
        try:
            if check():
                return
        except Exception:
            pass
        time.sleep(0.25)
    raise RuntimeError("mongod did not become ready")


@pytest.fixture(scope="session")
def mongo_uri() -> Iterator[str]:
    """A single-node replica set: submit and QC decide run in multi-document transactions."""
    dbpath = tempfile.mkdtemp(prefix="arctic-test-mongo-")
    port = _free_port()
    proc = subprocess.Popen(
        ["mongod", "--replSet", "rs0", "--dbpath", dbpath, "--port", str(port), "--bind_ip", "127.0.0.1", "--quiet"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    uri = f"mongodb://127.0.0.1:{port}/?directConnection=true"
    probe: MongoClient[Doc] = MongoClient(uri, serverSelectionTimeoutMS=500)
    try:
        _wait(lambda: probe.admin.command("ping"))
        probe.admin.command("replSetInitiate", {"_id": "rs0", "members": [{"_id": 0, "host": f"127.0.0.1:{port}"}]})
        _wait(lambda: probe.admin.command("hello")["isWritablePrimary"] or None)
    except Exception:
        proc.kill()
        raise
    finally:
        probe.close()
    yield uri
    proc.terminate()
    proc.wait(timeout=20)
    shutil.rmtree(dbpath, ignore_errors=True)


@pytest.fixture
def settings(mongo_uri: str) -> Settings:
    return Settings(app_env="local", api_surface="all", mongodb_uri=mongo_uri, mongodb_db=f"t_{uuid4().hex[:12]}")


@pytest.fixture
async def db(settings: Settings) -> AsyncIterator[Db]:
    client = connect(settings.mongodb_uri)
    database = client[settings.mongodb_db]
    await migrate(database)
    yield database
    await client.drop_database(settings.mongodb_db)
    await client.close()


@pytest.fixture
async def seeded(db: Db) -> Db:
    await seed(db)
    return db


@pytest.fixture
async def api(settings: Settings, db: Db) -> AsyncIterator[httpx.AsyncClient]:
    app = create_app("all", settings)
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            yield client


async def login(api: httpx.AsyncClient, email: str, surface: str) -> dict[str, str]:
    response = await api.post(f"{surface}/auth/dev-login", json={"email": email})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


async def user_by_email(db: Db, email: str) -> Doc:
    user = await db[c.USERS].find_one({"email": email})
    assert user is not None
    return user


async def job_titled(db: Db, title: str) -> Doc:
    job = await db[c.JOBS].find_one({"title": title})
    assert job is not None
    return job


HINDI = "Hindi call-centre transcription"


async def contributor(db: Db, name: str, *, job: Doc | None = None, upi: str | None = None) -> Doc:
    """A new contributor, enrolled as `active` in `job` when given."""
    doc = new_user_doc(role="contributor", name=name, email=f"{name.lower()}-{uuid4().hex[:6]}@example.com")
    doc["upi_id"] = upi
    await db[c.USERS].insert_one(doc)
    if job:
        now = utcnow()
        await db[c.ENROLLMENTS].insert_one(
            {
                "_id": new_id("enr"),
                "job_id": job["_id"],
                "user_id": doc["_id"],
                "stage": "active",
                "application": {},
                "assessment_score": None,
                "assessment_attempts": 0,
                "created_at": now,
                "updated_at": now,
                "rev": 0,
            }
        )
    return doc


async def work_job(
    db: Db,
    *,
    n_items: int = 1,
    layers: list[str] | None = None,
    distribution: str = "exclusive",
    **assessment: Any,
) -> tuple[Doc, Doc]:
    """A live image-classification job with `n_items` items. Returns (job, admin)."""
    admin = await db[c.USERS].find_one({"role": "admin"})
    if admin is None:
        admin = new_user_doc(role="admin", name="Admin", email=f"admin-{uuid4().hex[:6]}@arctic.ai")
        await db[c.USERS].insert_one(admin)
    project = await projects.create_project(db, admin, ProjectCreate(name=f"P {uuid4().hex[:4]}"))
    job = await new_job(
        db,
        admin,
        project,
        ("image_classification",),
        title=f"Labels {uuid4().hex[:4]}",
        language="en",
        overview=[{"title": "What", "body": "Label images."}],
        payment=PaymentIn(rate_inr=10, unit="task"),
    )
    await set_form(
        db, admin, job, "task", [forms.make_block("image_classify", id="label", options=["Street", "Indoor"])], True
    )
    lifecycle = Lifecycle.model_validate(job["lifecycle"])
    lifecycle.qc.layers = layers if layers is not None else ["qc"]  # type: ignore[assignment]
    lifecycle.tasks.distribution = distribution  # type: ignore[assignment]
    lifecycle.assessment.enabled = bool(assessment)
    for key, value in assessment.items():
        setattr(lifecycle.assessment, key, value)
    job = await configure(db, admin, job, lifecycle=lifecycle)
    if assessment:
        await set_form(
            db,
            admin,
            job,
            "assessment",
            [forms.make_block("single_choice", id="q1", options=["A", "B"], correct="A")],
            True,
        )
    await items.insert_rows(db, admin["_id"], job, rows(n_items, lambda seq: {"image_url": f"/img/{seq}.jpg"}))
    job = await jobs.get_job(db, job["_id"])
    job = await jobs.patch_job(db, admin, job, JobPatch(rev=job["rev"], status="live"))  # type: ignore[arg-type]
    return job, admin
