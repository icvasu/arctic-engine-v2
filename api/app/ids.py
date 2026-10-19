from ulid import ULID


def new_id(prefix: str) -> str:
    """`new_id("job")` -> "job_01J…". ULIDs sort by creation time, so ids double as cursors."""
    return f"{prefix}_{ULID()}"
