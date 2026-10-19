from fastapi import APIRouter

from app.api.common import DbDep, token_for
from app.config import Settings
from app.domain.users import ConsoleLogin, Token
from app.services import users


def router(settings: Settings) -> APIRouter:
    r = APIRouter(prefix="/auth", tags=["auth"])

    @r.post("/login")
    async def login(body: ConsoleLogin, db: DbDep) -> Token:
        return token_for(settings, await users.console_login(db, str(body.email), body.password), "console")

    return r
