from fastapi import APIRouter

from app.api.common import shared_router
from app.api.contributor import auth, explore, funnel, me, work
from app.config import Settings


def router(settings: Settings) -> APIRouter:
    root = APIRouter()
    root.include_router(shared_router(settings, "contributor"))
    root.include_router(auth.router(settings))
    for module in (explore, me, funnel, work):
        root.include_router(module.router)
    return root
