from typing import Any

from fastapi import Request
from pymongo import AsyncMongoClient
from pymongo.asynchronous.database import AsyncDatabase

Doc = dict[str, Any]
Db = AsyncDatabase[Doc]


def connect(uri: str) -> AsyncMongoClient[Doc]:
    # tz_aware so every datetime we read back is UTC-aware, like the ones we write.
    return AsyncMongoClient(uri, tz_aware=True, uuidRepresentation="standard")


def get_db(request: Request) -> Db:
    """FastAPI dependency: the database opened in the app lifespan."""
    db: Db = request.app.state.db
    return db
