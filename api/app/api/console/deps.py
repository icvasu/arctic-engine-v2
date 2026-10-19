"""Role guards for console routes."""

from typing import Annotated

from fastapi import Depends

from app.auth import require
from app.db.client import Doc
from app.domain.users import Role

Admin = Annotated[Doc, Depends(require(Role.admin))]
Manager = Annotated[Doc, Depends(require(Role.admin, Role.manager))]
Reviewer = Annotated[Doc, Depends(require(Role.admin, Role.qc, Role.reviewer))]
Staff = Annotated[Doc, Depends(require(Role.admin, Role.manager, Role.qc, Role.reviewer))]
