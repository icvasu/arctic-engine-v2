"""Jobs, their embedded config, and the template catalog that powers them."""

from enum import StrEnum
from typing import Literal

from pydantic import Field, field_validator

from app.domain.common import Doc, Model, Strict


class Template(Doc):
    key: str
    version: int
    name: str
    category: str
    description: str
    blocks: list[str]
    qc_views: list[str]
    metric: str
    exports: list[str]
    item_fields: list[str]
    active: bool


class JobStatus(StrEnum):
    draft = "draft"
    live = "live"
    paused = "paused"
    closed = "closed"


Layer = Literal["qc", "reviewer"]
Decision = Literal["accept", "reject", "rework", "escalate"]
Distribution = Literal["exclusive", "open", "consensus"]

# ── Embedded config (defaults = catalog.ts defaultLifecycle & friends) ─────


class AssessmentCfg(Model):
    enabled: bool = True
    pass_score: int = Field(default=70, ge=0, le=100)
    max_attempts: int = Field(default=2, ge=1)
    manual_review: bool = False


class OfferCfg(Model):
    enabled: bool = True
    auto_send: bool = True
    terms: str = "Per-task pay, paid weekly after QC acceptance."


class TasksCfg(Model):
    distribution: Distribution = "exclusive"
    consensus_k: int = Field(default=3, ge=1)
    claim_ttl_hours: float = Field(default=4, gt=0)
    daily_cap: int = Field(default=200, ge=1)
    gold_rate: int = Field(default=5, ge=0, le=100)


class QcCfg(Model):
    layers: list[Layer] = ["qc"]
    sample_rate: int = Field(default=100, ge=0, le=100)
    auto_checks: bool = True

    @field_validator("layers")
    @classmethod
    def ordered_unique(cls, v: list[Layer]) -> list[Layer]:
        if v not in ([], ["qc"], ["reviewer"], ["qc", "reviewer"]):
            raise ValueError("layers must be a sub-sequence of ['qc', 'reviewer']")
        return v


class PaymentCfg(Model):
    enabled: bool = True
    unit: Literal["task", "audio_minute", "hour"] = "task"
    rate_inr: float = Field(default=25, ge=0)
    release: Literal["on_accept", "weekly"] = "on_accept"


class Lifecycle(Model):
    assessment: AssessmentCfg = AssessmentCfg()
    offer: OfferCfg = OfferCfg()
    tasks: TasksCfg = TasksCfg()
    qc: QcCfg = QcCfg()
    payment: PaymentCfg = PaymentCfg()


class RubricItem(Model):
    id: str
    label: str


class QcJourney(Model):
    decisions: list[Decision] = ["accept", "rework", "reject"]
    reasons: list[str] = ["Wrong label", "Missed content", "Poor audio", "Guideline not followed"]
    rubric: list[RubricItem] = [
        RubricItem(id="accuracy", label="Accuracy"),
        RubricItem(id="completeness", label="Completeness"),
    ]
    views: list[str] = ["answers"]
    allow_fix: bool = False
    comment_on_reject: bool = True
    blind: bool = True


ApplicationStepType = Literal["profile", "languages", "device_check", "screening", "documents", "consent"]
TaskStepType = Literal["guidelines", "warmup", "work", "self_check", "feedback"]


class ApplicationStep(Model):
    id: str
    type: ApplicationStepType
    label: str
    enabled: bool


class TaskStep(Model):
    id: str
    type: TaskStepType
    label: str
    enabled: bool


class TaskFlow(Model):
    steps: list[TaskStep]
    autosave: bool = True
    shortcuts: bool = True
    time_limit_min: int = Field(default=0, ge=0)


class Section(Model):
    title: str = Field(min_length=1)
    body: str = Field(min_length=1)


class JobStats(Model):
    """`items` is the stored seq counter; everything else is computed on read."""

    items: int = 0
    ready: int = 0
    in_qc: int = 0
    accepted: int = 0
    applicants: int = 0
    active: int = 0


class Job(Doc):
    project_id: str
    title: str
    summary: str
    language: str
    category: str
    overview: list[Section]
    requirements: list[str]
    est_minutes: int
    location: str
    template_ids: list[str]
    status: JobStatus
    assessment_form_id: str
    task_form_id: str
    lifecycle: Lifecycle
    qc_journey: QcJourney
    application_flow: list[ApplicationStep]
    task_flow: TaskFlow
    stats: JobStats
    rev: int


class PaymentIn(Strict):
    rate_inr: float = Field(gt=0)
    unit: Literal["task", "audio_minute", "hour"] = "task"


class JobCreate(Strict):
    title: str = Field(min_length=1)
    summary: str = ""
    language: str
    template_ids: list[str] = Field(min_length=1)
    category: str | None = None  # defaults to the first template's category
    overview: list[Section] = []
    requirements: list[str] = []
    est_minutes: int = Field(default=10, ge=1)
    location: str = "Remote"
    payment: PaymentIn | None = None  # merged into lifecycle.payment, so pay is set in the same call


class JobPatch(Strict):
    rev: int
    title: str | None = Field(default=None, min_length=1)
    summary: str | None = None
    language: str | None = None
    category: str | None = None
    overview: list[Section] | None = None
    requirements: list[str] | None = None
    est_minutes: int | None = Field(default=None, ge=1)
    location: str | None = None
    template_ids: list[str] | None = Field(default=None, min_length=1)
    status: JobStatus | None = None
    lifecycle: Lifecycle | None = None
    qc_journey: QcJourney | None = None
    application_flow: list[ApplicationStep] | None = None
    task_flow: TaskFlow | None = None


class Pay(Model):
    """Pay as shown on a card. Derived from lifecycle.payment, never typed in twice."""

    paid: bool
    rate_inr: float
    unit: str
    label: str


class JobCard(Model):
    """What a contributor sees in explore. No internal QC/config details."""

    id: str
    title: str
    summary: str
    language: str
    language_name: str
    category: str
    overview: list[Section]
    requirements: list[str]
    est_minutes: int
    location: str
    pay: Pay
    steps_to_qualify: list[str]
    has_assessment: bool
    has_offer: bool
    active_contributors: int
    application_flow: list[ApplicationStep]
    task_flow: TaskFlow


class Check(Model):
    key: str
    label: str
    ok: bool


class Checklist(Model):
    checks: list[Check]


class Overview(Model):
    live_jobs: int
    active_contributors: int
    qc_pending: int
    qc_oldest_age_s: float | None
    qc_p50_wait_s: float | None
    approved_paise: int
    paid_paise: int
