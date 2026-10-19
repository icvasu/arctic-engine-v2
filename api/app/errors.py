"""Application errors. Each maps to one RFC 7807 problem response (see main.py)."""

from typing import Any


class AppError(Exception):
    status = 500
    title = "Internal error"

    def __init__(self, detail: str = "", **extra: Any) -> None:
        super().__init__(detail or self.title)
        self.detail = detail or self.title
        self.extra = extra

    @property
    def type(self) -> str:
        return f"https://arctic.dev/problems/{self.__class__.__name__}"


class Unauthorized(AppError):
    status = 401
    title = "Not authenticated"


class Forbidden(AppError):
    status = 403
    title = "Forbidden"


class NotFound(AppError):
    status = 404
    title = "Not found"


class Conflict(AppError):
    status = 409
    title = "Conflict"


class InvalidTransition(Conflict):
    title = "Invalid state transition"


class ValidationFailed(AppError):
    status = 422
    title = "Validation failed"


class LimitReached(AppError):
    status = 429
    title = "Limit reached"
