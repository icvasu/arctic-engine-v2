"""Assessment and task forms: draft blocks validated against the job's templates, immutable published versions."""

import copy
from typing import Any

from pymongo import ReturnDocument

from app.db import collections as c
from app.db.client import Db, Doc
from app.domain.common import utcnow
from app.domain.forms import Block
from app.errors import Conflict, NotFound, ValidationFailed
from app.ids import new_id
from app.services.events import emit
from app.templates.registry import BASIC_BLOCKS, BLOCK_DEFAULTS, DISPLAY_BLOCKS


def make_block(block_type: str, **overrides: Any) -> Doc:
    return {"id": new_id("blk"), "type": block_type, **copy.deepcopy(BLOCK_DEFAULTS[block_type]), **overrides}


def starter_blocks(kind: str, templates: list[Doc]) -> list[Doc]:
    """An instructions block plus the first template's main block (store.ts starterBlocks)."""
    assessment = kind == "assessment"
    blocks = [
        make_block(
            "instructions",
            label="About this test" if assessment else "Guidelines",
            help="Answer every question. You need the pass score to unlock paid tasks."
            if assessment
            else "Follow the project guideline document.",
        )
    ]
    power = [b for b in (templates[0]["blocks"] if templates else []) if b != "audio_prompt"]
    if power:
        blocks.append(make_block(power[0]))
    return blocks


def new_form(job_id: str, kind: str, templates: list[Doc]) -> Doc:
    now = utcnow()
    return {
        "_id": new_id("frm"),
        "job_id": job_id,
        "kind": kind,
        "version": 0,
        "status": "draft",
        "blocks": starter_blocks(kind, templates),
        "published": {},
        "created_at": now,
        "updated_at": now,
        "rev": 0,
    }


def allowed_block_types(templates: list[Doc]) -> set[str]:
    """Basics + the union of the job's templates' blocks: "the template gives the job its powers"."""
    allowed = set(BASIC_BLOCKS)
    for template in templates:
        allowed.update(template["blocks"])
    return allowed


async def job_templates(db: Db, job: Doc) -> list[Doc]:
    return await db[c.TEMPLATES].find({"_id": {"$in": job["template_ids"]}}).to_list()


def validate_blocks(blocks: list[Block], allowed: set[str]) -> None:
    if bad := sorted({b.type for b in blocks if b.type not in allowed}):
        raise ValidationFailed(
            f"Block types not available for this job's templates: {', '.join(bad)}",
            invalid_types=bad,
            allowed_types=sorted(allowed),
        )
    ids = [b.id for b in blocks]
    if dupes := sorted({i for i in ids if ids.count(i) > 1}):
        raise ValidationFailed(f"Duplicate block ids: {', '.join(dupes)}", duplicate_ids=dupes)


async def get_form(db: Db, job_id: str, kind: str) -> Doc:
    form = await db[c.FORMS].find_one({"job_id": job_id, "kind": kind})
    if form is None:
        raise NotFound(f"No {kind} form for job {job_id}")
    return form


async def save_draft(db: Db, actor: Doc, job: Doc, kind: str, blocks: list[Block]) -> Doc:
    validate_blocks(blocks, allowed_block_types(await job_templates(db, job)))
    form = await db[c.FORMS].find_one_and_update(
        {"job_id": job["_id"], "kind": kind},
        {
            "$set": {
                "blocks": [b.model_dump(exclude_none=True) for b in blocks],
                "status": "draft",
                "updated_at": utcnow(),
            },
            "$inc": {"rev": 1},
        },
        return_document=ReturnDocument.AFTER,
    )
    if form is None:
        raise NotFound(f"No {kind} form for job {job['_id']}")
    await emit(
        db,
        "form.saved",
        actor_id=actor["_id"],
        ref=(c.FORMS, form["_id"]),
        job_id=job["_id"],
        data={"blocks": len(blocks)},
    )
    return form


async def publish(db: Db, actor: Doc, job: Doc, kind: str) -> Doc:
    """Freeze the draft as version N+1. Earlier versions are never touched, so attempts keep theirs."""
    form = await get_form(db, job["_id"], kind)
    blocks = [Block.model_validate(b) for b in form["blocks"]]
    if not blocks:
        raise ValidationFailed("Cannot publish an empty form")
    validate_blocks(blocks, allowed_block_types(await job_templates(db, job)))
    version = form["version"] + 1
    published = await db[c.FORMS].find_one_and_update(
        {"_id": form["_id"], "version": form["version"]},
        {
            "$set": {
                f"published.{version}": form["blocks"],
                "version": version,
                "status": "published",
                "updated_at": utcnow(),
            },
            "$inc": {"rev": 1},
        },
        return_document=ReturnDocument.AFTER,
    )
    if published is None:
        raise Conflict("Form was published concurrently; reload and try again")
    await emit(
        db,
        "form.published",
        actor_id=actor["_id"],
        ref=(c.FORMS, form["_id"]),
        job_id=job["_id"],
        data={"version": version},
    )
    return published


def version_blocks(form: Doc, version: int) -> list[Doc]:
    blocks: list[Doc] | None = form["published"].get(str(version))
    if blocks is None:
        raise NotFound(f"Form {form['_id']} has no published version {version}")
    return blocks


def latest_published(form: Doc) -> tuple[int, list[Doc]]:
    if form["version"] < 1:
        raise Conflict("This form has not been published yet")
    return form["version"], version_blocks(form, form["version"])


def public_blocks(blocks: list[Doc]) -> list[Doc]:
    """Strip answer keys before anything reaches a contributor."""
    return [{k: v for k, v in b.items() if k != "correct"} for b in blocks]


def answer_blocks(blocks: list[Doc]) -> list[Doc]:
    return [b for b in blocks if b["type"] not in DISPLAY_BLOCKS]


def clean_answers(blocks: list[Doc], answers: dict[str, Any]) -> dict[str, Any]:
    """Keep only answers to this form's blocks. Anything else (e.g. `params`) is ignored."""
    ids = {b["id"] for b in answer_blocks(blocks)}
    return {k: v for k, v in answers.items() if k in ids}


def missing_required(blocks: list[Doc], answers: dict[str, Any]) -> list[str]:
    return [b["id"] for b in answer_blocks(blocks) if b.get("required") and answers.get(b["id"]) in (None, "", [], {})]
