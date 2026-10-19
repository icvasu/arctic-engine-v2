from pymongo import ReturnDocument

from app.db import collections as c
from app.db.client import Db, Doc
from app.domain.common import utcnow
from app.domain.projects import ProjectCreate, ProjectPatch
from app.domain.users import STAFF_ROLES, Role
from app.errors import Conflict, NotFound, ValidationFailed
from app.ids import new_id
from app.services.events import emit


async def create_project(db: Db, actor: Doc, body: ProjectCreate) -> Doc:
    now = utcnow()
    doc: Doc = {
        "_id": new_id("prj"),
        **body.model_dump(),
        "status": "active",
        "created_at": now,
        "updated_at": now,
        "rev": 0,
    }
    await db[c.PROJECTS].insert_one(doc)
    if actor["role"] != Role.admin:  # a manager must be able to see what they just created
        await _add_member(db, actor["_id"], doc["_id"])
    await emit(db, "project.created", actor_id=actor["_id"], ref=(c.PROJECTS, doc["_id"]), data={"name": body.name})
    return doc


async def _add_member(db: Db, user_id: str, project_id: str) -> None:
    await db[c.MEMBERSHIPS].update_one(
        {"user_id": user_id, "project_id": project_id},
        {"$setOnInsert": {"_id": new_id("mem"), "created_at": utcnow()}},
        upsert=True,
    )


async def members(db: Db, project_id: str) -> list[Doc]:
    ids = [m["user_id"] async for m in db[c.MEMBERSHIPS].find({"project_id": project_id})]
    return await db[c.USERS].find({"_id": {"$in": ids}}).sort("name", 1).to_list()


async def set_members(db: Db, actor: Doc, project_id: str, user_ids: list[str]) -> list[Doc]:
    if not await db[c.PROJECTS].find_one({"_id": project_id}):
        raise NotFound(f"Project {project_id} not found")
    wanted = set(user_ids)
    staff = {
        u["_id"] async for u in db[c.USERS].find({"_id": {"$in": list(wanted)}, "role": {"$in": list(STAFF_ROLES)}})
    }
    if missing := wanted - staff:
        raise ValidationFailed(f"Not staff users: {', '.join(sorted(missing))}", user_ids=sorted(missing))
    await db[c.MEMBERSHIPS].delete_many({"project_id": project_id, "user_id": {"$nin": list(wanted)}})
    for user_id in sorted(wanted):
        await _add_member(db, user_id, project_id)
    await emit(
        db,
        "project.members_set",
        actor_id=actor["_id"],
        ref=(c.PROJECTS, project_id),
        data={"user_ids": sorted(wanted)},
    )
    return await members(db, project_id)


async def test_project_ids(db: Db) -> list[str]:
    return [p["_id"] async for p in db[c.PROJECTS].find({"is_test": True}, {"_id": 1})]


async def patch_project(db: Db, actor: Doc, project_id: str, body: ProjectPatch) -> Doc:
    changes = body.model_dump(exclude_none=True, exclude={"rev"})
    if not changes:
        raise ValidationFailed("Nothing to change")
    doc = await db[c.PROJECTS].find_one_and_update(
        {"_id": project_id, "rev": body.rev},
        {"$set": {**changes, "updated_at": utcnow()}, "$inc": {"rev": 1}},
        return_document=ReturnDocument.AFTER,
    )
    if doc is None:
        current = await db[c.PROJECTS].find_one({"_id": project_id}, {"rev": 1})
        if current is None:
            raise NotFound(f"Project {project_id} not found")
        raise Conflict(f"Stale rev {body.rev}; current rev is {current['rev']}", current_rev=current["rev"])
    await emit(
        db,
        "project.updated",
        actor_id=actor["_id"],
        ref=(c.PROJECTS, project_id),
        data={"fields": sorted(changes)},
    )
    return doc
