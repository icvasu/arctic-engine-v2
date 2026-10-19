// API shapes. Mirrors api/app/domain/*.py one-to-one; when a field changes there, it changes here.
// Ids are server-generated strings; timestamps are ISO strings; money is integer paise.

export type Role = "admin" | "manager" | "qc" | "reviewer" | "contributor";

export const ROLE_LABEL: Record<Role, string> = {
  admin: "Admin",
  manager: "Project manager",
  qc: "QC",
  reviewer: "Reviewer",
  contributor: "Contributor"
};

interface Doc {
  id: string;
  created_at: string;
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export interface User extends Doc {
  email: string | null;
  phone: string | null;
  name: string;
  role: Role;
  languages: string[];
  dialects: string[];
  upi_id: string | null;
  source: Record<string, string>;
  trust: number;
  status: "pending" | "active" | "blocked";
}

export interface Token {
  access_token: string;
  user: User;
}

export interface Project extends Doc {
  name: string;
  client: string;
  description: string;
  status: "active" | "archived";
  is_test: boolean;
  rev: number;
}

export interface ProjectDetail extends Project {
  members: { id: string; name: string; email: string | null; role: string }[];
}

// ── Templates & blocks ──────────────────────────────────────────────────────

export type CategoryId = "voice" | "physical_ai" | "llm_rl" | "vision";

export type BlockType =
  | "heading"
  | "instructions"
  | "short_text"
  | "long_text"
  | "single_choice"
  | "multi_choice"
  | "rating"
  | "consent"
  | "image_prompt"
  | "video_prompt"
  | "audio_prompt"
  | "audio_record"
  | "transcribe"
  | "stt_segments"
  | "mos_rating"
  | "ab_voice"
  | "video_segments"
  | "trajectory_rating"
  | "bbox"
  | "image_classify"
  | "pairwise"
  | "prompt_write"
  | "ranking"
  | "rubric_grade";

export type QcView =
  | "answers"
  | "audio_waveform"
  | "transcript_diff"
  | "segment_timeline"
  | "video_timeline"
  | "bbox_overlay"
  | "side_by_side"
  | "rubric_scores"
  | "gold_compare";

export interface Template extends Doc {
  key: string;
  version: number;
  name: string;
  category: CategoryId;
  description: string;
  blocks: BlockType[];
  qc_views: QcView[];
  metric: string;
  exports: string[];
  item_fields: string[];
  active: boolean;
}

export interface Block {
  id: string;
  type: BlockType;
  label: string;
  help?: string | null;
  required: boolean;
  options?: string[] | null;
  /** Assessment answer key. Never sent to contributors. */
  correct?: string | string[] | null;
  points?: number | null;
  config?: Record<string, string | number | boolean> | null;
}

export interface Form extends Doc {
  job_id: string;
  kind: "assessment" | "task";
  /** 0 = never published. */
  version: number;
  status: "draft" | "published";
  blocks: Block[];
  published: Record<string, Block[]>;
  rev: number;
}

export interface PublishedForm {
  form_id: string;
  version: number;
  blocks: Block[];
}

// ── Jobs ────────────────────────────────────────────────────────────────────

export type JobStatus = "draft" | "live" | "paused" | "closed";
export type Layer = "qc" | "reviewer";
export type Decision = "accept" | "reject" | "rework" | "escalate";
export type Distribution = "exclusive" | "open" | "consensus";

export interface Lifecycle {
  assessment: { enabled: boolean; pass_score: number; max_attempts: number; manual_review: boolean };
  offer: { enabled: boolean; auto_send: boolean; terms: string };
  tasks: { distribution: Distribution; consensus_k: number; claim_ttl_hours: number; daily_cap: number; gold_rate: number };
  qc: { layers: Layer[]; sample_rate: number; auto_checks: boolean };
  payment: { enabled: boolean; unit: "task" | "audio_minute" | "hour"; rate_inr: number; release: "on_accept" | "weekly" };
}

export interface QcJourney {
  decisions: Decision[];
  reasons: string[];
  rubric: { id: string; label: string }[];
  views: QcView[];
  allow_fix: boolean;
  comment_on_reject: boolean;
  blind: boolean;
}

export type ApplicationStepType = "profile" | "languages" | "device_check" | "screening" | "documents" | "consent";
export type TaskStepType = "guidelines" | "warmup" | "work" | "self_check" | "feedback";

export interface FlowStep<T extends string> {
  id: string;
  type: T;
  label: string;
  enabled: boolean;
}

export interface TaskFlow {
  steps: FlowStep<TaskStepType>[];
  autosave: boolean;
  shortcuts: boolean;
  time_limit_min: number;
}

export interface Section {
  title: string;
  body: string;
}

export interface JobStats {
  items: number;
  ready: number;
  in_qc: number;
  accepted: number;
  applicants: number;
  active: number;
}

export interface Job extends Doc {
  project_id: string;
  title: string;
  summary: string;
  language: string;
  category: string;
  overview: Section[];
  requirements: string[];
  est_minutes: number;
  location: string;
  template_ids: string[];
  status: JobStatus;
  assessment_form_id: string;
  task_form_id: string;
  lifecycle: Lifecycle;
  qc_journey: QcJourney;
  application_flow: FlowStep<ApplicationStepType>[];
  task_flow: TaskFlow;
  stats: JobStats;
  rev: number;
}

export interface Pay {
  paid: boolean;
  rate_inr: number;
  unit: string;
  label: string;
}

/** A job as contributors see it on Explore. */
export interface JobCard {
  id: string;
  title: string;
  summary: string;
  language: string;
  language_name: string;
  category: string;
  overview: Section[];
  requirements: string[];
  est_minutes: number;
  location: string;
  pay: Pay;
  steps_to_qualify: string[];
  active_contributors: number;
  application_flow: FlowStep<ApplicationStepType>[];
  task_flow: TaskFlow;
}

// ── Funnel & work ───────────────────────────────────────────────────────────

export type Stage = "assessment" | "assessment_review" | "offered" | "active" | "rejected" | "removed";

export interface Enrollment extends Doc {
  job_id: string;
  user_id: string;
  stage: Stage;
  application: Record<string, unknown>;
  assessment_score: number | null;
  assessment_attempts: number;
  updated_at: string;
}

export interface ExploreCard {
  job: JobCard;
  enrollment: Enrollment | null;
}

export interface ExploreDetail extends ExploreCard {
  assessment: PublishedForm | null;
  prefill: Record<string, unknown>;
}

export type ItemState = "ready" | "in_progress" | "in_qc" | "in_review" | "rework" | "accepted";

export interface WorkItem extends Doc {
  job_id: string;
  seq: number;
  payload: Record<string, unknown>;
  is_gold: boolean;
  gold_answers: Record<string, unknown>;
  state: ItemState;
  holder_id: string | null;
  lease_until: string | null;
  excluded_user_ids: string[];
  worked_by: string[];
  attempt_count: number;
}

export interface ContributorItem {
  id: string;
  job_id: string;
  seq: number;
  payload: Record<string, unknown>;
  state: ItemState;
  lease_until: string | null;
}

export type AttemptState = "draft" | "submitted" | "accepted" | "rejected" | "rework" | "superseded";

export interface Attempt extends Doc {
  kind: "assessment" | "task";
  job_id: string;
  user_id: string | null;
  user_name: string | null;
  work_item_id: string | null;
  form_id: string;
  form_version: number;
  answers: Record<string, unknown>;
  auto_score: number | null;
  state: AttemptState;
  stage: Layer | null;
  submitted_at: string | null;
  review_lease: { by: string; until: string } | null;
}

export interface ItemView {
  item: ContributorItem;
  form_version: number;
  blocks: Block[];
  draft: Attempt | null;
  last_feedback: { decision: Decision; reasons: string[]; comment: string } | null;
}

export interface SubmitResult {
  attempt: Attempt;
  expected_review_minutes: number | null;
}

// ── QC ──────────────────────────────────────────────────────────────────────

export interface Review extends Doc {
  attempt_id: string;
  job_id: string;
  layer: Layer;
  reviewer_id: string;
  reviewer_name: string | null;
  decision: Decision;
  reasons: string[];
  rubric: Record<string, number>;
  comment: string;
  wait_s: number;
}

export interface QueueRow {
  attempt: Attempt;
  job_title: string;
  waited_s: number;
}

export interface QcQueue extends Page<QueueRow> {
  stats: { pending: number; oldest_age_s: number | null; p50_wait_s: number | null };
}

export interface AttemptView {
  attempt: Attempt;
  job_title: string;
  qc_journey: QcJourney;
  blocks: Block[];
  item: WorkItem | null;
  reviews: Review[];
}

// ── Money & audit ───────────────────────────────────────────────────────────

export type LedgerStatus = "pending" | "approved" | "paid" | "failed";

export interface LedgerEntry extends Doc {
  user_id: string;
  user_name: string | null;
  job_id: string;
  job_title: string | null;
  attempt_id: string;
  units: number;
  rate_inr: number;
  amount_paise: number;
  status: LedgerStatus;
  payout_ref: string | null;
}

export interface Totals {
  pending: number;
  approved: number;
  paid: number;
  failed: number;
  total: number;
}

export interface LedgerPage extends Page<LedgerEntry> {
  totals: Totals;
}

export interface StudioEvent extends Doc {
  type: string;
  actor_id: string | null;
  actor_name: string | null;
  ref: { collection: string; id: string };
  job_id: string | null;
  data: Record<string, unknown>;
}
