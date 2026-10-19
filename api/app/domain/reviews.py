from typing import Any, Literal

from pydantic import Field

from app.domain.common import Doc, Model, Strict
from app.domain.forms import Block
from app.domain.jobs import Decision, Layer, QcJourney
from app.domain.work import Attempt, WorkItem


class Review(Doc):
    attempt_id: str
    job_id: str
    layer: Layer
    reviewer_id: str | None  # None when shown to the contributor
    reviewer_name: str | None = None
    decision: Decision
    reasons: list[str]
    rubric: dict[str, float]
    comment: str
    wait_s: float


class ReviewIn(Strict):
    decision: Decision
    reasons: list[str] = []
    rubric: dict[str, float] = {}
    comment: str = ""


class BulkReviewIn(ReviewIn):
    attempt_ids: list[str] = Field(min_length=1, max_length=200)


class BulkResult(Model):
    done: list[str]
    failed: dict[str, str]


class NextIn(Strict):
    """Queue filter, shared by GET /qc/queue (query string) and POST /qc/next (body)."""

    layer: Layer | None = None
    job_id: str | None = None
    kind: Literal["assessment", "task"] | None = None
    score_min: int | None = Field(default=None, ge=0, le=100)
    score_max: int | None = Field(default=None, ge=0, le=100)


class AttemptView(Model):
    attempt: Attempt
    job_title: str
    qc_journey: QcJourney  # what the reviewer may decide and see; reviewers don't need the full job config
    blocks: list[Block]
    item: WorkItem | None
    reviews: list[Review]


class QueueRow(Model):
    attempt: Attempt
    job_title: str
    waited_s: float


class QueueStats(Model):
    pending: int
    oldest_age_s: float | None
    p50_wait_s: float | None


class QcQueue(Model):
    items: list[QueueRow]
    next_cursor: str | None
    stats: QueueStats
    applied_filter: dict[str, Any]


class LastReview(Model):
    decision: Decision
    reasons: list[str]
    comment: str


class MyAttempt(Model):
    attempt: Attempt
    job_title: str
    expected_review_minutes: int | None
    last_review: LastReview | None
