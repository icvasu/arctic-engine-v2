"""Routes both surfaces expose (each with its own token audience) and shared router helpers."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.auth import Audience, console_user, contributor_user, issue_token
from app.config import Settings
from app.db import collections as c
from app.db.client import Db, Doc, get_db
from app.domain.languages import LANGUAGES
from app.domain.users import DevLogin, Token, User
from app.errors import NotFound
from app.services.events import emit

DbDep = Annotated[Db, Depends(get_db)]
Cursor = Annotated[str | None, Query(description="`next_cursor` from the previous page")]
Limit = Annotated[int, Query(ge=1, le=200)]


def token_for(settings: Settings, user: Doc, audience: Audience) -> Token:
    return Token(access_token=issue_token(settings, user, audience), user=User.from_doc(user))


def shared_router(settings: Settings, audience: Audience) -> APIRouter:
    router = APIRouter(tags=["shared"])
    current = contributor_user if audience == "contributor" else console_user

    @router.get("/meta/languages")
    async def languages() -> dict[str, str]:
        return LANGUAGES

    @router.get("/me")
    async def me(user: Annotated[Doc, Depends(current)]) -> User:
        return User.from_doc(user)

    if settings.dev_login_enabled:

        @router.post("/auth/dev-login")
        async def dev_login(body: DevLogin, db: DbDep) -> Token:
            """Local only: sign in as any seeded user without a password or OTP."""
            user = await db[c.USERS].find_one({"email": body.email.lower()})
            if user is None:
                raise NotFound(f"No user {body.email}")
            token = token_for(settings, user, audience)
            await emit(
                db,
                "auth.dev_login",
                actor_id=user["_id"],
                ref=(c.USERS, user["_id"]),
                data={"surface": audience},
            )
            return token

    return router
