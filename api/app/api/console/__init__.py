from fastapi import APIRouter

from app.api.common import shared_router
from app.api.console import auth, events, jobs, ledger, overview, projects, qc, users
from app.config import Settings


def router(settings: Settings) -> APIRouter:
    root = APIRouter()
    root.include_router(shared_router(settings, "console"))
    root.include_router(auth.router(settings))
    for module in (overview, users, projects, jobs, qc, ledger, events):
        root.include_router(module.router)
    return root
