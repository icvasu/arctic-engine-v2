"""Score a task attempt on a gold item and fold the score into the contributor's trust (EWMA)."""

from typing import Any

from app.db import collections as c
from app.db.client import Db
from app.services.events import emit
from app.services.forms import version_blocks
from app.services.grading import grade_blocks, with_gold

TRUST_WEIGHT = 0.2  # weight of the newest gold score


async def handle(db: Db, payload: dict[str, Any]) -> None:
    attempt = await db[c.ATTEMPTS].find_one({"_id": payload["attempt_id"]})
    if attempt is None:
        return
    item = await db[c.WORK_ITEMS].find_one({"_id": attempt["work_item_id"]})
    form = await db[c.FORMS].find_one({"_id": attempt["form_id"]})
    if item is None or form is None or not item["is_gold"]:
        return
    score = grade_blocks(
        with_gold(version_blocks(form, attempt["form_version"]), item["gold_answers"]), attempt["answers"]
    )
    if score is None:
        return
    # Only the first run moves trust: a retried job finds auto_score already set.
    result = await db[c.ATTEMPTS].update_one(
        {"_id": attempt["_id"], "auto_score": None}, {"$set": {"auto_score": score}}
    )
    if result.modified_count == 0:
        return
    await db[c.USERS].update_one(
        {"_id": attempt["user_id"]},
        [
            {
                "$set": {
                    "trust": {
                        "$round": [
                            {"$add": [{"$multiply": ["$trust", 1 - TRUST_WEIGHT]}, score * TRUST_WEIGHT]},
                            0,
                        ]
                    }
                }
            }
        ],
    )
    await emit(
        db,
        "attempt.auto_scored",
        actor_id=None,
        ref=(c.ATTEMPTS, attempt["_id"]),
        job_id=attempt["job_id"],
        data={"score": score},
    )
