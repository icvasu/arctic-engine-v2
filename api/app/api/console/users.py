from fastapi import APIRouter

from app.api.common import Cursor, DbDep, Limit
from app.api.console.deps import Admin
from app.db import collections as c
from app.db.client import Doc
from app.db.pages import page, search
from app.domain.common import Page
from app.domain.users import Role, User, UserCreate, UserPatch
from app.services import users

router = APIRouter(prefix="/users", tags=["people"])


@router.get("")
async def list_users(
    db: DbDep,
    _: Admin,
    role: Role | None = None,
    q: str | None = None,
    cursor: Cursor = None,
    limit: Limit = 50,
) -> Page[User]:
    query: Doc = search(q, "name", "email", "phone")
    if role:
        query["role"] = role
    docs, next_cursor = await page(db[c.USERS], query, cursor=cursor, limit=limit)
    return Page(items=[User.from_doc(d) for d in docs], next_cursor=next_cursor)


@router.post("", status_code=201)
async def create_user(body: UserCreate, db: DbDep, actor: Admin) -> User:
    return User.from_doc(await users.create_user(db, actor, body))


@router.patch("/{user_id}")
async def patch_user(user_id: str, body: UserPatch, db: DbDep, actor: Admin) -> User:
    return User.from_doc(await users.patch_user(db, actor, user_id, body))
