"""People: staff accounts, contributor OTP sign-in, profiles, and name lookups for staff views."""

import hashlib
import hmac
import secrets
from datetime import timedelta
from typing import Any

from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.auth import hash_password, verify_password
from app.config import Settings
from app.db import collections as c
from app.db.client import Db, Doc
from app.domain.common import utcnow
from app.domain.languages import check_languages
from app.domain.users import OtpRequest, OtpVerify, ProfilePatch, Role, UserCreate, UserPatch
from app.errors import Conflict, Forbidden, NotFound, Unauthorized, ValidationFailed
from app.ids import new_id
from app.services.events import emit

OTP_TTL = timedelta(minutes=10)
OTP_MAX_TRIES = 5
DEV_OTP = "000000"


def new_user_doc(*, role: str, name: str = "", email: str | None = None, phone: str | None = None) -> Doc:
    now = utcnow()
    return {
        "_id": new_id("usr"),
        "email": email,
        "phone": phone,
        "name": name,
        "role": role,
        "languages": [],
        "dialects": [],
        "upi_id": None,
        "source": {},
        "trust": 0,
        "status": "active",
        "password_hash": None,
        "created_at": now,
        "updated_at": now,
        "rev": 0,
    }


async def create_user(db: Db, actor: Doc, body: UserCreate) -> Doc:
    if body.role != Role.contributor and not body.password:
        raise ValidationFailed("Staff accounts need a password")
    doc = new_user_doc(role=body.role, name=body.name, email=str(body.email).lower())
    doc.update(languages=check_languages(body.languages), trust=body.trust)
    if body.password:
        doc["password_hash"] = hash_password(body.password)
    try:
        await db[c.USERS].insert_one(doc)
    except DuplicateKeyError as exc:
        raise Conflict(f"A user with email {body.email} already exists") from exc
    await emit(db, "user.created", actor_id=actor["_id"], ref=(c.USERS, doc["_id"]), data={"role": body.role})
    return doc


async def patch_user(db: Db, actor: Doc, user_id: str, body: UserPatch) -> Doc:
    changes: Doc = body.model_dump(exclude_none=True, exclude={"password"})
    if body.languages is not None:
        check_languages(body.languages)
    if body.password:
        changes["password_hash"] = hash_password(body.password)
    if not changes:
        raise ValidationFailed("Nothing to change")
    doc = await db[c.USERS].find_one_and_update(
        {"_id": user_id},
        {"$set": {**changes, "updated_at": utcnow()}, "$inc": {"rev": 1}},
        return_document=ReturnDocument.AFTER,
    )
    if doc is None:
        raise NotFound(f"User {user_id} not found")
    fields = sorted(k for k in changes if k != "password_hash") + (["password"] if body.password else [])
    await emit(db, "user.updated", actor_id=actor["_id"], ref=(c.USERS, user_id), data={"fields": fields})
    return doc


async def console_login(db: Db, email: str, password: str) -> Doc:
    user = await db[c.USERS].find_one({"email": email.lower()})
    if user is None or not verify_password(user.get("password_hash"), password):
        raise Unauthorized("Wrong email or password")
    if user["status"] != "active":
        raise Forbidden("Account is blocked")
    await emit(db, "auth.console_login", actor_id=user["_id"], ref=(c.USERS, user["_id"]))
    return user


def _identity(body: OtpRequest) -> tuple[str, str]:
    if bool(body.phone) == bool(body.email):
        raise ValidationFailed("Send exactly one of phone or email")
    return ("phone", body.phone) if body.phone else ("email", str(body.email).lower())


def _otp_hash(settings: Settings, identity: str, code: str) -> str:
    return hmac.new(settings.jwt_secret.encode(), f"{identity}:{code}".encode(), hashlib.sha256).hexdigest()


async def request_otp(db: Db, settings: Settings, body: OtpRequest) -> dict[str, Any]:
    """Store a hashed one-time code on the (possibly new, `pending`) user row.

    Locally the code is always 000000. Delivery (SMS/email) belongs to `event_dispatch`.
    """
    field, value = _identity(body)
    existing = await db[c.USERS].find_one({field: value})
    if existing and existing["role"] != Role.contributor:
        raise Forbidden("Staff sign in on the console")
    code = DEV_OTP if settings.dev_login_enabled else f"{secrets.randbelow(10**6):06d}"
    fresh = new_user_doc(role=Role.contributor, **{field: value})
    fresh["status"] = "pending"
    for key in (field, "updated_at", "rev"):
        fresh.pop(key)
    otp = {"hash": _otp_hash(settings, value, code), "expires_at": utcnow() + OTP_TTL, "tries": 0}
    user = await db[c.USERS].find_one_and_update(
        {field: value},
        {"$setOnInsert": fresh, "$set": {"otp": otp, "updated_at": utcnow()}, "$inc": {"rev": 1}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    assert user is not None  # upsert always returns a document
    await emit(db, "auth.otp_requested", actor_id=user["_id"], ref=(c.USERS, user["_id"]), data={"channel": field})
    return {"sent": True, "channel": field, **({"dev_code": DEV_OTP} if settings.dev_login_enabled else {})}


async def verify_otp(db: Db, settings: Settings, body: OtpVerify) -> Doc:
    field, value = _identity(body)
    user = await db[c.USERS].find_one({field: value})
    otp = (user or {}).get("otp")
    if user is None or otp is None or otp["expires_at"] < utcnow() or otp["tries"] >= OTP_MAX_TRIES:
        raise Unauthorized("Code expired; request a new one")
    if not hmac.compare_digest(otp["hash"], _otp_hash(settings, value, body.code)):
        await db[c.USERS].update_one({"_id": user["_id"]}, {"$inc": {"otp.tries": 1}})
        raise Unauthorized("Wrong code")
    if user["status"] == "blocked":
        raise Forbidden("Account is blocked")
    first_login = user["status"] == "pending"
    sets: Doc = {"status": "active", "updated_at": utcnow()}
    if first_login:
        sets["source"] = body.source
    user = await db[c.USERS].find_one_and_update(
        {"_id": user["_id"]},
        {"$set": sets, "$unset": {"otp": ""}, "$inc": {"rev": 1}},
        return_document=ReturnDocument.AFTER,
    )
    assert user is not None
    event = "user.signed_up" if first_login else "auth.otp_login"
    await emit(db, event, actor_id=user["_id"], ref=(c.USERS, user["_id"]), data={"source": body.source})
    return user


async def update_profile(db: Db, user: Doc, body: ProfilePatch) -> Doc:
    changes = body.model_dump(exclude_none=True)
    if body.email:
        changes["email"] = str(body.email).lower()
    if body.languages is not None:
        check_languages(body.languages)
    if not changes:
        raise ValidationFailed("Nothing to change")
    try:
        doc = await db[c.USERS].find_one_and_update(
            {"_id": user["_id"]},
            {"$set": {**changes, "updated_at": utcnow()}, "$inc": {"rev": 1}},
            return_document=ReturnDocument.AFTER,
        )
    except DuplicateKeyError as exc:
        raise Conflict("That email is already used by another account") from exc
    assert doc is not None
    await emit(
        db,
        "user.profile_updated",
        actor_id=user["_id"],
        ref=(c.USERS, user["_id"]),
        data={"fields": sorted(changes)},
    )
    return doc


async def add_languages(db: Db, user_id: str, languages: list[str], dialects: list[str]) -> None:
    """Write languages picked during an application back to the one profile."""
    check_languages(languages)
    if languages or dialects:
        await db[c.USERS].update_one(
            {"_id": user_id},
            {"$addToSet": {"languages": {"$each": languages}, "dialects": {"$each": dialects}}},
        )


async def names(db: Db, user_ids: set[str | None]) -> dict[str, str]:
    ids = [i for i in user_ids if i]
    return {u["_id"]: u["name"] async for u in db[c.USERS].find({"_id": {"$in": ids}}, {"name": 1})}


async def job_titles(db: Db, job_ids: set[str | None]) -> dict[str, str]:
    ids = [i for i in job_ids if i]
    return {j["_id"]: j["title"] async for j in db[c.JOBS].find({"_id": {"$in": ids}}, {"title": 1})}
