from enum import StrEnum

from pydantic import EmailStr, Field

from app.domain.common import Doc, Model, Strict


class Role(StrEnum):
    admin = "admin"
    manager = "manager"
    qc = "qc"
    reviewer = "reviewer"
    contributor = "contributor"


STAFF_ROLES = (Role.admin, Role.manager, Role.qc, Role.reviewer)

UPI_PATTERN = r"^[A-Za-z0-9._-]{2,256}@[A-Za-z]{2,64}$"


class UserStatus(StrEnum):
    pending = "pending"  # OTP requested, never verified
    active = "active"
    blocked = "blocked"


class User(Doc):
    """Public shape of a user. Secrets (password_hash, otp) never leave the server."""

    email: str | None = None
    phone: str | None = None
    name: str
    role: Role
    languages: list[str] = []
    dialects: list[str] = []
    upi_id: str | None = None
    source: dict[str, str] = {}
    trust: int = Field(ge=0, le=100)
    status: UserStatus
    rev: int = 0


class UserCreate(Strict):
    email: EmailStr
    name: str = Field(min_length=1)
    role: Role
    password: str | None = Field(default=None, min_length=8)
    languages: list[str] = []
    trust: int = Field(default=0, ge=0, le=100)


class UserPatch(Strict):
    name: str | None = Field(default=None, min_length=1)
    role: Role | None = None
    languages: list[str] | None = None
    trust: int | None = Field(default=None, ge=0, le=100)
    status: UserStatus | None = None
    password: str | None = Field(default=None, min_length=8)


class ProfilePatch(Strict):
    """What a contributor may change about themselves."""

    name: str | None = Field(default=None, min_length=1)
    email: EmailStr | None = None
    languages: list[str] | None = None
    dialects: list[str] | None = None
    upi_id: str | None = Field(default=None, pattern=UPI_PATTERN)


class DevLogin(Strict):
    email: str


class ConsoleLogin(Strict):
    email: EmailStr
    password: str


class OtpRequest(Strict):
    phone: str | None = Field(default=None, pattern=r"^\+?[0-9]{10,15}$")
    email: EmailStr | None = None


class OtpVerify(OtpRequest):
    code: str = Field(pattern=r"^[0-9]{6}$")
    source: dict[str, str] = {}  # utm_* params, apna job id …; recorded on first login only


class Token(Model):
    access_token: str
    token_type: str = "bearer"
    user: User
