"""Jobs: create (with its two forms), config updates under `rev`, go-live checks, stats and cards."""

from collections import defaultdict
from typing import Any

from pymongo import ReturnDocument

from app.db import collections as c
from app.db.client import Db, Doc
from app.domain.common import utcnow
from app.domain.jobs import (
    ApplicationStep,
    Check,
    JobCard,
    JobCreate,
    JobPatch,
    JobStats,
    Lifecycle,
    Pay,
    QcJourney,
    TaskFlow,
    TaskStep,
)
from app.domain.languages import LANGUAGES, check_languages
from app.errors import Conflict, NotFound, ValidationFailed
from app.ids import new_id
from app.services import forms
from app.services.events import emit
from app.services.transitions import frozen, move
from app.templates.registry import CATEGORIES

JOB_TRANSITIONS = frozen(
    {
        "draft": {"live", "closed"},
        "live": {"paused", "closed"},
        "paused": {"live", "closed"},
        "closed": set(),
    }
)

APPLICATION_STEP_LABEL = {
    "profile": "Basic profile",
    "languages": "Languages & dialects",
    "device_check": "Device & mic check",
    "screening": "Screening questions",
    "documents": "ID & bank details",
    "consent": "Consent & NDA",
}

UNIT_LABEL = {"task": "task", "audio_minute": "audio minute", "hour": "hour"}


def default_qc_journey(templates: list[Doc]) -> QcJourney:
    views = ["answers"]
    for template in templates:
        views += [v for v in template["qc_views"] if v not in views]
    return QcJourney(views=views)


def default_application_flow() -> list[ApplicationStep]:
    return [
        ApplicationStep(id=f"as_{kind}", type=kind, label=label, enabled=kind not in ("documents", "screening"))
        for kind, label in APPLICATION_STEP_LABEL.items()
    ]


def default_task_flow() -> TaskFlow:
    steps = [
        ("guidelines", "Read guidelines", True),
        ("warmup", "Warm-up gold item", False),
        ("work", "Do the task", True),
        ("self_check", "Self-check before submit", True),
        ("feedback", "See QC feedback", True),
    ]
    return TaskFlow(steps=[TaskStep(id=f"ts_{t}", type=t, label=label, enabled=on) for t, label, on in steps])


async def load_templates(db: Db, template_ids: list[str]) -> list[Doc]:
    found = {t["_id"]: t async for t in db[c.TEMPLATES].find({"_id": {"$in": template_ids}, "active": True})}
    if missing := [t for t in template_ids if t not in found]:
        raise ValidationFailed(f"Unknown or inactive templates: {', '.join(missing)}", template_ids=missing)
    return [found[t] for t in template_ids]


def _check_category(category: str) -> str:
    if category not in CATEGORIES:
        raise ValidationFailed(f"Unknown category {category!r}; expected one of {', '.join(CATEGORIES)}")
    return category


async def create_job(db: Db, actor: Doc, project_id: str, body: JobCreate) -> Doc:
    templates = await load_templates(db, body.template_ids)
    check_languages([body.language])
    lifecycle = Lifecycle()
    if body.payment:
        lifecycle.payment = lifecycle.payment.model_copy(update=body.payment.model_dump())
    now = utcnow()
    job_id = new_id("job")
    assessment = forms.new_form(job_id, "assessment", templates)
    task = forms.new_form(job_id, "task", templates)
    doc: Doc = {
        "_id": job_id,
        "project_id": project_id,
        **body.model_dump(mode="json", exclude={"category", "payment"}),
        "category": _check_category(body.category or templates[0]["category"]),
        "status": "draft",
        "assessment_form_id": assessment["_id"],
        "task_form_id": task["_id"],
        "lifecycle": lifecycle.model_dump(),
        "qc_journey": default_qc_journey(templates).model_dump(),
        "application_flow": [s.model_dump() for s in default_application_flow()],
        "task_flow": default_task_flow().model_dump(),
        "stats": {"items": 0},
        "created_at": now,
        "updated_at": now,
        "rev": 0,
    }
    await db[c.FORMS].insert_many([assessment, task])
    await db[c.JOBS].insert_one(doc)
    await emit(
        db,
        "job.created",
        actor_id=actor["_id"],
        ref=(c.JOBS, job_id),
        job_id=job_id,
        data={"title": body.title},
    )
    return doc


async def go_live_checks(db: Db, job: Doc) -> list[Check]:
    """The go-live gate. The console checklist shows exactly this list, so UI and server agree."""
    payment = job["lifecycle"]["payment"]
    form_versions = {
        f["kind"]: f["version"] async for f in db[c.FORMS].find({"job_id": job["_id"]}, {"kind": 1, "version": 1})
    }
    project = await db[c.PROJECTS].find_one({"_id": job["project_id"]}, {"is_test": 1}) or {}
    has_items = await db[c.WORK_ITEMS].find_one({"job_id": job["_id"]}, {"_id": 1}) is not None
    assessment_on = job["lifecycle"]["assessment"]["enabled"]
    return [
        Check(key="pay", label="Pay rate set above ₹0", ok=not payment["enabled"] or payment["rate_inr"] > 0),
        Check(key="overview", label="Overview has at least one section", ok=bool(job.get("overview"))),
        Check(key="task_form", label="Task form published", ok=bool(form_versions.get("task"))),
        Check(
            key="assessment_form",
            label="Assessment form published (or assessment disabled)",
            ok=not assessment_on or bool(form_versions.get("assessment")),
        ),
        Check(key="items", label="At least one work item imported", ok=has_items),
        Check(key="not_test", label="Project is not a test project", ok=not project.get("is_test")),
    ]


async def patch_job(db: Db, actor: Doc, job: Doc, body: JobPatch) -> Doc:
    changes: Doc = body.model_dump(mode="json", exclude_none=True, exclude={"rev", "status"})
    if body.language:
        check_languages([body.language])
    if body.category:
        _check_category(body.category)
    if body.template_ids:
        await load_templates(db, body.template_ids)
    if body.status is None:
        if not changes:
            raise ValidationFailed("Nothing to change")
        doc = await db[c.JOBS].find_one_and_update(
            {"_id": job["_id"], "rev": body.rev},
            {"$set": {**changes, "updated_at": utcnow()}, "$inc": {"rev": 1}},
            return_document=ReturnDocument.AFTER,
        )
        if doc is None:
            raise Conflict(f"Stale rev {body.rev}; current rev is {job['rev']}", current_rev=job["rev"])
        await emit(
            db,
            "job.updated",
            actor_id=actor["_id"],
            ref=(c.JOBS, job["_id"]),
            job_id=job["_id"],
            data={"fields": sorted(changes)},
        )
        return doc
    return await transition_job(db, actor, {**job, **changes}, body.status, rev=body.rev, changes=changes)


async def transition_job(db: Db, actor: Doc, job: Doc, to: str, *, rev: int, changes: Doc) -> Doc:
    """The job state machine. `job` is the job as it would look after `changes`."""
    if to == "live" and (unmet := [ch.label for ch in await go_live_checks(db, job) if not ch.ok]):
        raise ValidationFailed("Job cannot go live yet", code="go_live_checks_failed", unmet=unmet)
    doc = await move(db[c.JOBS], JOB_TRANSITIONS, {"_id": job["_id"], "rev": rev}, to, field="status", set_=changes)
    await emit(
        db,
        f"job.{to}",
        actor_id=actor["_id"],
        ref=(c.JOBS, job["_id"]),
        job_id=job["_id"],
        data={"fields": sorted(changes)},
    )
    return doc


async def get_job(db: Db, job_id: str) -> Doc:
    job = await db[c.JOBS].find_one({"_id": job_id})
    if job is None:
        raise NotFound(f"Job {job_id} not found")
    return job


async def _counts(db: Db, collection: str, job_ids: list[str], field: str) -> dict[str, dict[str, int]]:
    out: dict[str, dict[str, int]] = defaultdict(dict)
    pipeline: list[Doc] = [
        {"$match": {"job_id": {"$in": job_ids}}},
        {"$group": {"_id": {"job": "$job_id", "value": f"${field}"}, "n": {"$sum": 1}}},
    ]
    async for row in await db[collection].aggregate(pipeline):
        out[row["_id"]["job"]][row["_id"]["value"]] = row["n"]
    return out


async def with_stats(db: Db, jobs: list[Doc]) -> list[Doc]:
    """Overlay live counts, computed from work_items and enrollments, on `stats`."""
    ids = [j["_id"] for j in jobs]
    items = await _counts(db, c.WORK_ITEMS, ids, "state")
    stages = await _counts(db, c.ENROLLMENTS, ids, "stage")
    for job in jobs:
        by_state, by_stage = items[job["_id"]], stages[job["_id"]]
        job["stats"] = JobStats(
            items=job.get("stats", {}).get("items", 0),
            ready=by_state.get("ready", 0),
            in_qc=by_state.get("in_qc", 0),
            accepted=by_state.get("accepted", 0),
            applicants=sum(by_stage.values()),
            active=by_stage.get("active", 0),
        ).model_dump()
    return jobs


def pay_of(job: Doc) -> Pay:
    p = job["lifecycle"]["payment"]
    unit = UNIT_LABEL[p["unit"]]
    if not p["enabled"]:
        return Pay(paid=False, rate_inr=0, unit=unit, label="Unpaid")
    rate = f"{p['rate_inr']:g}"
    return Pay(paid=True, rate_inr=p["rate_inr"], unit=unit, label=f"₹{rate} per {unit}")


def steps_to_qualify(job: Doc) -> list[str]:
    steps = [s["label"] for s in job["application_flow"] if s["enabled"]]
    life = job["lifecycle"]
    if life["assessment"]["enabled"]:
        steps.append(f"Assessment (pass {life['assessment']['pass_score']}%)")
    if life["offer"]["enabled"]:
        steps.append("Accept offer")
    return steps


def card(job: Doc) -> JobCard:
    """A job as contributors see it. Expects `with_stats` to have run."""
    data: dict[str, Any] = {
        k: job[k]
        for k in (
            "title",
            "summary",
            "language",
            "category",
            "overview",
            "requirements",
            "est_minutes",
            "location",
        )
    }
    return JobCard(
        id=job["_id"],
        **data,
        language_name=LANGUAGES.get(job["language"], job["language"]),
        pay=pay_of(job),
        steps_to_qualify=steps_to_qualify(job),
        has_assessment=job["lifecycle"]["assessment"]["enabled"],
        has_offer=job["lifecycle"]["offer"]["enabled"],
        active_contributors=job["stats"]["active"],
        application_flow=job["application_flow"],
        task_flow=job["task_flow"],
    )


async def explorable(db: Db, job_id: str) -> Doc:
    """A job a contributor may see: live and not in a test project. Anything else is a 404."""
    job = await db[c.JOBS].find_one({"_id": job_id, "status": "live"})
    if job is None:
        raise NotFound(f"Job {job_id} not found")
    project = await db[c.PROJECTS].find_one({"_id": job["project_id"]}, {"is_test": 1})
    if project is None or project.get("is_test"):
        raise NotFound(f"Job {job_id} not found")
    return job
