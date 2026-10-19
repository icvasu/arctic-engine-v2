from typing import Any

from fastapi import APIRouter

from app.api.common import DbDep, token_for
from app.config import Settings
from app.domain.users import OtpRequest, OtpVerify, Token
from app.services import users


def router(settings: Settings) -> APIRouter:
    r = APIRouter(prefix="/auth/otp", tags=["auth"])

    @r.post("/request")
    async def request_otp(body: OtpRequest, db: DbDep) -> dict[str, Any]:
        return await users.request_otp(db, settings, body)

    @r.post("/verify")
    async def verify_otp(body: OtpVerify, db: DbDep) -> Token:
        """Signs the contributor in, creating the account on first login."""
        return token_for(settings, await users.verify_otp(db, settings, body), "contributor")

    return r
