"""Enrollments (the contributor funnel), work items and attempts."""

from datetime import datetime
from enum import StrEnum
from typing import Any, Literal

from pydantic import Field

from app.domain.common import Doc, Model, Strict
from app.domain.forms import PublicBlock, PublishedForm
from app.domain.jobs import JobCard, TaskFlow
from app.domain.users import UPI_PATTERN


class Stage(StrEnum):
    assessment = "assessment"
    assessment_review = "assessment_review"
    offered = "offered"
    active = "active"
    rejected = "rejected"
    removed = "removed"


class Enrollment(Doc):
    job_id: str
    user_id: str
    stage: Stage
    application: dict[str, Any]
    assessment_score: int | None = None
    assessment_attempts: int = 0
    updated_at: datetime


class EnrollmentRow(Enrollment):
    user_name: str | None = None


class ApplyIn(Strict):
    application: dict[str, Any] = {}
    languages: list[str] = []  # new languages are written back to the profile
    dialects: list[str] = []


class AssessmentIn(Strict):
    answers: dict[str, Any]


class OfferAcceptIn(Strict):
    upi_id: str | None = Field(default=None, pattern=UPI_PATTERN)


class AssessmentResult(Model):
    enrollment: Enrollment
    score: int | None
    passed: bool | None


class ExploreDetail(Model):
    job: JobCard
    enrollment: Enrollment | None
    assessment: PublishedForm | None
    prefill: dict[str, Any]


class ExploreCard(Model):
    job: JobCard
    enrollment: Enrollment | None


class ItemState(StrEnum):
    ready = "ready"
    in_progress = "in_progress"
    in_qc = "in_qc"
    in_review = "in_review"
    rework = "rework"
    accepted = "accepted"


class WorkItem(Doc):
    job_id: str
    seq: int
    payload: dict[str, Any]
    is_gold: bool
    gold_answers: dict[str, Any]
    state: ItemState
    holder_id: str | None
    lease_until: datetime | None
    excluded_user_ids: list[str]
    worked_by: list[str]
    attempt_count: int


class ContributorItem(Model):
    """A work item as its holder sees it: no gold flags, `payload.params` shown read-only."""

    id: str
    job_id: str
    seq: int
    payload: dict[str, Any]
    state: ItemState
    lease_until: datetime | None


class ImportRow(Strict):
    payload: dict[str, Any]
    is_gold: bool = False
    gold_answers: dict[str, Any] = {}


class ImportIn(Strict):
    items: list[ImportRow] | None = Field(default=None, max_length=1000)
    manifest_url: str | None = None


class ImportResult(Model):
    inserted: int = 0
    queued_job_id: str | None = None


class AttemptState(StrEnum):
    draft = "draft"
    submitted = "submitted"
    accepted = "accepted"
    rejected = "rejected"
    rework = "rework"
    superseded = "superseded"


class ReviewLease(Model):
    by: str
    until: datetime


class Attempt(Doc):
    kind: Literal["assessment", "task"]
    job_id: str
    user_id: str | None  # None when hidden by blind QC
    user_name: str | None = None
    work_item_id: str | None
    form_id: str
    form_version: int
    answers: dict[str, Any]
    auto_score: int | None
    state: AttemptState
    stage: Literal["qc", "reviewer"] | None
    submitted_at: datetime | None
    updated_at: datetime
    review_lease: ReviewLease | None = None


class DraftIn(Strict):
    answers: dict[str, Any]


class SubmitResult(Model):
    attempt: Attempt
    expected_review_minutes: int | None


class ClaimResult(Model):
    item: ContributorItem


class ItemView(Model):
    item: ContributorItem
    form_version: int
    blocks: list[PublicBlock]
    draft: Attempt | None
    last_feedback: dict[str, Any] | None
    task_flow: TaskFlow
