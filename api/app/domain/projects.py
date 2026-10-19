from enum import StrEnum

from pydantic import Field

from app.domain.common import Doc, Strict


class ProjectStatus(StrEnum):
    active = "active"
    archived = "archived"


class Project(Doc):
    name: str
    client: str
    description: str
    status: ProjectStatus
    is_test: bool = False
    rev: int = 0


class Member(Doc):
    name: str
    email: str | None
    role: str


class ProjectDetail(Project):
    members: list[Member]


class ProjectCreate(Strict):
    name: str = Field(min_length=1)
    client: str = ""
    description: str = ""
    is_test: bool = False


class MembersPut(Strict):
    user_ids: list[str]


class ProjectPatch(Strict):
    rev: int
    name: str | None = Field(default=None, min_length=1)
    client: str | None = None
    description: str | None = None
    is_test: bool | None = None
    status: ProjectStatus | None = None
