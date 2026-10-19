from fastapi import APIRouter

from app.api.common import Cursor, DbDep, Limit
from app.api.console.deps import Manager, Staff
from app.auth import ensure_job_access, ensure_project_access, project_ids_for
from app.db import collections as c
from app.db.client import Doc
from app.db.pages import page, search
from app.domain.common import Page
from app.domain.forms import Form, FormKind, FormPut
from app.domain.jobs import Checklist, Job, JobCreate, JobPatch, JobStatus, Template
from app.domain.work import EnrollmentRow, ImportIn, ImportResult, ItemState, Stage, WorkItem
from app.services import forms, items, jobs, users

router = APIRouter(tags=["jobs"])


@router.get("/templates")
async def list_templates(db: DbDep, _: Staff, category: str | None = None) -> list[Template]:
    query: Doc = {"active": True, **({"category": category} if category else {})}
    docs = await db[c.TEMPLATES].find(query).sort([("category", 1), ("name", 1)]).to_list()
    return [Template.from_doc(d) for d in docs]


@router.post("/projects/{project_id}/jobs", status_code=201)
async def create_job(project_id: str, body: JobCreate, db: DbDep, user: Manager) -> Job:
    await ensure_project_access(db, user, project_id)
    doc = await jobs.create_job(db, user, project_id, body)
    return Job.from_doc((await jobs.with_stats(db, [doc]))[0])


@router.get("/jobs")
async def list_jobs(
    db: DbDep,
    user: Staff,
    project_id: str | None = None,
    status: JobStatus | None = None,
    q: str | None = None,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> Page[Job]:
    query: Doc = search(q, "title")
    if project_id:
        await ensure_project_access(db, user, project_id)
        query["project_id"] = project_id
    elif (ids := await project_ids_for(db, user)) is not None:
        query["project_id"] = {"$in": ids}
    if status:
        query["status"] = status
    docs, next_cursor = await page(db[c.JOBS], query, cursor=cursor, limit=limit)
    return Page(items=[Job.from_doc(d) for d in await jobs.with_stats(db, docs)], next_cursor=next_cursor)


@router.get("/jobs/{job_id}")
async def get_job(job_id: str, db: DbDep, user: Staff) -> Job:
    job = await ensure_job_access(db, user, job_id)
    return Job.from_doc((await jobs.with_stats(db, [job]))[0])


@router.patch(
    "/jobs/{job_id}",
    responses={
        409: {"description": "Stale rev"},
        422: {"description": "go_live_checks_failed, with `unmet`"},
    },
)
async def patch_job(job_id: str, body: JobPatch, db: DbDep, user: Manager) -> Job:
    job = await ensure_job_access(db, user, job_id)
    doc = await jobs.patch_job(db, user, job, body)
    return Job.from_doc((await jobs.with_stats(db, [doc]))[0])


@router.get("/jobs/{job_id}/checklist")
async def checklist(job_id: str, db: DbDep, user: Staff) -> Checklist:
    """The go-live gate, item by item."""
    job = await ensure_job_access(db, user, job_id)
    return Checklist(checks=await jobs.go_live_checks(db, job))


@router.get("/jobs/{job_id}/forms/{kind}")
async def get_form(job_id: str, kind: FormKind, db: DbDep, user: Staff) -> Form:
    await ensure_job_access(db, user, job_id)
    return Form.from_doc(await forms.get_form(db, job_id, kind))


@router.put("/jobs/{job_id}/forms/{kind}")
async def save_form(job_id: str, kind: FormKind, body: FormPut, db: DbDep, user: Manager) -> Form:
    job = await ensure_job_access(db, user, job_id)
    return Form.from_doc(await forms.save_draft(db, user, job, kind, body.blocks))


@router.post("/jobs/{job_id}/forms/{kind}/publish")
async def publish_form(job_id: str, kind: FormKind, db: DbDep, user: Manager) -> Form:
    job = await ensure_job_access(db, user, job_id)
    return Form.from_doc(await forms.publish(db, user, job, kind))


@router.post("/jobs/{job_id}/items")
async def import_items(job_id: str, body: ImportIn, db: DbDep, user: Manager) -> ImportResult:
    job = await ensure_job_access(db, user, job_id)
    return ImportResult.model_validate(await items.import_items(db, user, job, body.items, body.manifest_url))


@router.get("/jobs/{job_id}/items")
async def list_items(
    job_id: str,
    db: DbDep,
    user: Staff,
    state: ItemState | None = None,
    cursor: Cursor = None,
    limit: Limit = 100,
) -> Page[WorkItem]:
    await ensure_job_access(db, user, job_id)
    query: Doc = {"job_id": job_id, **({"state": state} if state else {})}
    docs, next_cursor = await page(db[c.WORK_ITEMS], query, cursor=cursor, limit=limit, newest_first=False)
    return Page(items=[WorkItem.from_doc(d) for d in docs], next_cursor=next_cursor)


@router.get("/jobs/{job_id}/enrollments")
async def list_enrollments(
    job_id: str,
    db: DbDep,
    user: Manager,
    stage: Stage | None = None,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> Page[EnrollmentRow]:
    await ensure_job_access(db, user, job_id)
    query: Doc = {"job_id": job_id, **({"stage": stage} if stage else {})}
    docs, next_cursor = await page(db[c.ENROLLMENTS], query, cursor=cursor, limit=limit)
    names = await users.names(db, {d["user_id"] for d in docs})
    rows = [EnrollmentRow.from_doc({**d, "user_name": names.get(d["user_id"])}) for d in docs]
    return Page(items=rows, next_cursor=next_cursor)
