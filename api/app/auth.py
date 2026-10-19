"""Tokens, passwords, the current-user dependencies and project access checks.

There are two audiences. A contributor token (`aud=contributor`) only opens the contributor
surface; a console token (`aud=console`) only opens the console. The audience is checked on
decode, and the user's role must also belong to that surface.
"""

from collections.abc import Awaitable, Callable
from datetime import timedelta
from typing import Annotated, Any, Literal

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import Depends, Request

from app.config import Settings, get_settings
from app.db import collections as c
from app.db.client import Db, Doc, get_db
from app.domain.common import utcnow
from app.domain.users import STAFF_ROLES, Role
from app.errors import Forbidden, NotFound, Unauthorized

Audience = Literal["contributor", "console"]
SURFACE_ROLES: dict[Audience, tuple[Role, ...]] = {
    "contributor": (Role.contributor,),
    "console": STAFF_ROLES,
}

_hasher = PasswordHasher()


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str | None, password: str) -> bool:
    if not password_hash:
        return False
    try:
        return _hasher.verify(password_hash, password)
    except VerificationError:
        return False


def issue_token(settings: Settings, user: Doc, audience: Audience) -> str:
    if user["role"] not in SURFACE_ROLES[audience]:
        raise Forbidden(f"A {user['role']} cannot sign in to the {audience} surface")
    now = utcnow()
    claims = {
        "sub": user["_id"],
        "role": user["role"],
        "aud": audience,
        "iat": now,
        "exp": now + timedelta(minutes=settings.jwt_ttl_minutes),
    }
    return jwt.encode(claims, settings.jwt_secret, algorithm="HS256")


def decode_token(settings: Settings, token: str, audience: Audience) -> dict[str, Any]:
    try:
        claims: dict[str, Any] = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"], audience=audience)
    except jwt.InvalidAudienceError as exc:
        raise Unauthorized(f"Token is not valid for the {audience} surface") from exc
    except jwt.PyJWTError as exc:
        raise Unauthorized("Invalid or expired token") from exc
    return claims


def _bearer(request: Request) -> str:
    header = request.headers.get("authorization", "")
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise Unauthorized("Missing bearer token")
    return token


def _user_dependency(audience: Audience) -> Callable[..., Awaitable[Doc]]:
    async def current_user(
        request: Request,
        db: Annotated[Db, Depends(get_db)],
        settings: Annotated[Settings, Depends(get_settings)],
    ) -> Doc:
        claims = decode_token(settings, _bearer(request), audience)
        user = await db[c.USERS].find_one({"_id": claims["sub"]})
        if user is None or user["status"] != "active":
            raise Unauthorized("User is missing or not active")
        if user["role"] not in SURFACE_ROLES[audience]:
            raise Forbidden("Role not allowed on this surface")
        return user

    return current_user


contributor_user = _user_dependency("contributor")
console_user = _user_dependency("console")

ContributorUser = Annotated[Doc, Depends(contributor_user)]
ConsoleUser = Annotated[Doc, Depends(console_user)]


def require(*roles: Role) -> Callable[..., Awaitable[Doc]]:
    """Console dependency: the user must hold one of `roles`."""

    async def check(user: ConsoleUser) -> Doc:
        if user["role"] not in roles:
            raise Forbidden(f"Requires role: {', '.join(r.value for r in roles)}")
        return user

    return check


async def project_ids_for(db: Db, user: Doc) -> list[str] | None:
    """Projects a staff user may see; None means all (admin)."""
    if user["role"] == Role.admin:
        return None
    rows = db[c.MEMBERSHIPS].find({"user_id": user["_id"]}, {"project_id": 1})
    return [m["project_id"] async for m in rows]


async def ensure_project_access(db: Db, user: Doc, project_id: str) -> Doc:
    project = await db[c.PROJECTS].find_one({"_id": project_id})
    if project is None:
        raise NotFound(f"Project {project_id} not found")
    if user["role"] != Role.admin and not await db[c.MEMBERSHIPS].find_one(
        {"user_id": user["_id"], "project_id": project_id}
    ):
        raise Forbidden("You are not a member of this project")
    return project


async def ensure_job_access(db: Db, user: Doc, job_id: str) -> Doc:
    job = await db[c.JOBS].find_one({"_id": job_id})
    if job is None:
        raise NotFound(f"Job {job_id} not found")
    await ensure_project_access(db, user, job["project_id"])
    return job


async def job_ids_for(db: Db, user: Doc) -> list[str] | None:
    """Jobs a staff user may see; None means all (admin)."""
    project_ids = await project_ids_for(db, user)
    if project_ids is None:
        return None
    return [j["_id"] async for j in db[c.JOBS].find({"project_id": {"$in": project_ids}}, {"_id": 1})]


async def optional_contributor_user(
    request: Request,
    db: Annotated[Db, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> Doc | None:
    """Public routes that personalise when a contributor token is present."""
    if not request.headers.get("authorization"):
        return None
    return await contributor_user(request, db, settings)


OptionalContributor = Annotated[Doc | None, Depends(optional_contributor_user)]
