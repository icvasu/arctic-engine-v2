"""App factory. One codebase, two surfaces:

- contributor: public internet (explore, OTP sign-in, funnel, work, earnings)
- console:     internal staff (projects, jobs, builders, data, QC, payouts, people, audit)

`API_SURFACE=contributor|console` serves one surface at /v1. `all` (local dev only) serves the
contributor surface at /v1 and the console at /console/v1, because both surfaces own /v1/me etc.
"""

import logging
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api import console, contributor
from app.config import Settings, Surface, get_settings
from app.db.client import connect
from app.errors import AppError
from app.ids import new_id
from app.logging import configure_logging, request_id_var

log = logging.getLogger("app.http")


def problem(status: int, title: str, detail: str, type_: str = "about:blank", **extra: Any) -> JSONResponse:
    body = {
        "type": type_,
        "title": title,
        "status": status,
        "detail": detail,
        "request_id": request_id_var.get(),
        **extra,
    }
    return JSONResponse(body, status_code=status, media_type="application/problem+json")


def add_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def app_error(_: Request, exc: AppError) -> Response:
        return problem(exc.status, exc.title, exc.detail, exc.type, **exc.extra)

    @app.exception_handler(RequestValidationError)
    async def invalid(_: Request, exc: RequestValidationError) -> Response:
        errors = [{"loc": list(e["loc"]), "msg": e["msg"], "type": e["type"]} for e in exc.errors()]
        return problem(422, "Validation failed", "Request did not match the schema", errors=errors)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException) -> Response:
        return problem(exc.status_code, str(exc.detail), str(exc.detail))


def add_request_context(app: FastAPI) -> None:
    """Request id + one JSON access-log line per request. Also turns crashes into a 500 problem
    *inside* the CORS middleware, so even crash responses carry CORS headers."""

    @app.middleware("http")
    async def request_context(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
        request_id = request.headers.get("x-request-id") or new_id("req")
        token = request_id_var.set(request_id)
        started = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            log.exception("unhandled error")
            response = problem(500, "Internal error", "Something went wrong; quote the request id when reporting it")
        response.headers["X-Request-Id"] = request_id
        log.info(
            "request",
            extra={
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "duration_ms": round((time.perf_counter() - started) * 1000, 1),
            },
        )
        request_id_var.reset(token)
        return response


def create_app(surface: Surface | None = None, settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    surface = surface or settings.api_surface
    configure_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        client = connect(settings.mongodb_uri)
        app.state.db = client[settings.mongodb_db]
        try:
            yield
        finally:
            await client.close()

    # No trailing-slash redirects: behind a proxy they point at the wrong origin and the browser drops auth headers.
    app = FastAPI(title=f"Arctic v2 API ({surface})", version="2.0.0", lifespan=lifespan, redirect_slashes=False)
    app.state.surface = surface

    @app.get("/healthz", include_in_schema=False)
    async def healthz() -> dict[str, str]:
        return {"status": "ok", "surface": surface}

    @app.get("/readyz", include_in_schema=False)
    async def readyz(request: Request) -> dict[str, str]:
        await request.app.state.db.command("ping")
        return {"status": "ready"}

    if surface in ("contributor", "all"):
        app.include_router(contributor.router(settings), prefix="/v1")
    if surface in ("console", "all"):
        app.include_router(console.router(settings), prefix="/console/v1" if surface == "all" else "/v1")

    add_error_handlers(app)
    add_request_context(app)
    # Added last = outermost, so every response (errors included) gets CORS headers.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Request-Id"],
    )
    return app


# `uvicorn app.main:app` serves the surface named by API_SURFACE.
app = create_app()
