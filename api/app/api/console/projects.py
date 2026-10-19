from fastapi import APIRouter

from app.api.common import Cursor, DbDep, Limit
from app.api.console.deps import Admin, Manager
from app.auth import ensure_project_access, project_ids_for
from app.db import collections as c
from app.db.client import Db, Doc
from app.db.pages import page, search
from app.domain.common import Page
from app.domain.projects import Member, MembersPut, Project, ProjectCreate, ProjectDetail, ProjectPatch
from app.services import projects

router = APIRouter(prefix="/projects", tags=["projects"])


async def detail(db: Db, project: Doc) -> ProjectDetail:
    members = await projects.members(db, project["_id"])
    return ProjectDetail.model_validate({**project, "members": [Member.from_doc(m) for m in members]})


@router.get("")
async def list_projects(
    db: DbDep,
    user: Manager,
    q: str | None = None,
    include_test: bool = False,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> Page[Project]:
    query: Doc = search(q, "name", "client")
    if not include_test:
        query["is_test"] = {"$ne": True}
    if (ids := await project_ids_for(db, user)) is not None:
        query["_id"] = {"$in": ids}
    docs, next_cursor = await page(db[c.PROJECTS], query, cursor=cursor, limit=limit)
    return Page(items=[Project.from_doc(d) for d in docs], next_cursor=next_cursor)


@router.post("", status_code=201)
async def create_project(body: ProjectCreate, db: DbDep, user: Manager) -> Project:
    return Project.from_doc(await projects.create_project(db, user, body))


@router.get("/{project_id}")
async def get_project(project_id: str, db: DbDep, user: Manager) -> ProjectDetail:
    return await detail(db, await ensure_project_access(db, user, project_id))


@router.patch("/{project_id}")
async def patch_project(project_id: str, body: ProjectPatch, db: DbDep, user: Manager) -> Project:
    await ensure_project_access(db, user, project_id)
    return Project.from_doc(await projects.patch_project(db, user, project_id, body))


@router.put("/{project_id}/members")
async def set_members(project_id: str, body: MembersPut, db: DbDep, user: Admin) -> ProjectDetail:
    await projects.set_members(db, user, project_id, body.user_ids)
    return await detail(db, await ensure_project_access(db, user, project_id))
