// Every console call in one place, typed. Paths = docs/CONTRACT.md §7 (console surface).

import { createClient } from "@arctic/ui/http.ts";
import type {
  AttemptView,
  Block,
  Decision,
  Enrollment,
  Form,
  Job,
  JobStatus,
  Layer,
  LedgerPage,
  Lifecycle,
  Page,
  Project,
  ProjectDetail,
  QcQueue,
  Review,
  Role,
  Section,
  StudioEvent,
  Template,
  Token,
  User,
  WorkItem
} from "@arctic/ui/model.ts";

export const http = createClient({
  baseUrl: "",
  tokenKey: "arctic.console.token",
  onUnauthorized: () => {
    if (location.pathname !== "/admin/login") location.assign(`/admin/login?next=${encodeURIComponent(location.pathname)}`);
  }
});

export interface Overview {
  live_jobs: number;
  active_contributors: number;
  qc_pending: number;
  qc_oldest_age_s: number | null;
  qc_p50_wait_s: number | null;
  approved_paise: number;
  paid_paise: number;
}

export interface Check {
  key: string;
  label: string;
  ok: boolean;
}

export type EnrollmentRow = Enrollment & { user_name: string };
export interface JobCreate {
  title: string;
  summary: string;
  language: string;
  template_ids: string[];
  est_minutes: number;
  location: string;
  overview: Section[];
  requirements: string[];
  payment: Pick<Lifecycle["payment"], "rate_inr" | "unit">;
}
export type JobPatch = Partial<Omit<Job, "id" | "created_at" | "stats" | "rev">> & { rev: number };
export interface ReviewIn {
  decision: Decision;
  reasons: string[];
  rubric: Record<string, number>;
  comment: string;
}
export interface QueueFilter {
  layer?: Layer;
  job_id?: string;
  kind?: "assessment" | "task";
  score_min?: number;
  score_max?: number;
}

export const api = {
  login: (email: string, password: string) => http.post<Token>("/v1/auth/login", { email, password }),
  devLogin: (email: string) => http.post<Token>("/v1/auth/dev-login", { email }),
  me: () => http.get<User>("/v1/me"),
  overview: () => http.get<Overview>("/v1/overview"),
  languages: () => http.get<Record<string, string>>("/v1/meta/languages"),

  users: (q: { role?: Role; q?: string; cursor?: string }) => http.get<Page<User>>("/v1/users", q),
  createUser: (body: { email: string; name: string; role: Role; password?: string }) => http.post<User>("/v1/users", body),
  patchUser: (id: string, body: Partial<Pick<User, "name" | "role" | "status" | "languages">>) => http.patch<User>(`/v1/users/${id}`, body),

  projects: (q: { q?: string; include_test?: boolean; cursor?: string }) => http.get<Page<Project>>("/v1/projects", q),
  project: (id: string) => http.get<ProjectDetail>(`/v1/projects/${id}`),
  createProject: (body: { name: string; client: string; description: string; is_test: boolean }) => http.post<Project>("/v1/projects", body),
  setMembers: (id: string, user_ids: string[]) => http.put<ProjectDetail>(`/v1/projects/${id}/members`, { user_ids }),

  templates: () => http.get<Template[]>("/v1/templates"),
  jobs: (q: { project_id?: string; status?: JobStatus; q?: string; cursor?: string }) => http.get<Page<Job>>("/v1/jobs", q),
  job: (id: string) => http.get<Job>(`/v1/jobs/${id}`),
  createJob: ({ projectId, body }: { projectId: string; body: JobCreate }) => http.post<Job>(`/v1/projects/${projectId}/jobs`, body),
  patchJob: (id: string, body: JobPatch) => http.patch<Job>(`/v1/jobs/${id}`, body),
  checklist: (id: string) => http.get<{ checks: Check[] }>(`/v1/jobs/${id}/checklist`),

  form: (jobId: string, kind: Form["kind"]) => http.get<Form>(`/v1/jobs/${jobId}/forms/${kind}`),
  saveForm: (jobId: string, kind: Form["kind"], blocks: Block[]) => http.put<Form>(`/v1/jobs/${jobId}/forms/${kind}`, { blocks }),
  publishForm: (jobId: string, kind: Form["kind"]) => http.post<Form>(`/v1/jobs/${jobId}/forms/${kind}/publish`),

  items: (jobId: string, q: { state?: string; cursor?: string }) => http.get<Page<WorkItem>>(`/v1/jobs/${jobId}/items`, q),
  importItems: (jobId: string, items: { payload: Record<string, unknown>; is_gold?: boolean }[]) =>
    http.post<{ inserted: number; queued_job_id: string | null }>(`/v1/jobs/${jobId}/items`, { items }),
  enrollments: (jobId: string, q: { stage?: string; cursor?: string }) => http.get<Page<EnrollmentRow>>(`/v1/jobs/${jobId}/enrollments`, q),

  queue: (q: QueueFilter & { cursor?: string }) => http.get<QcQueue>("/v1/qc/queue", { ...q }),
  next: (q: QueueFilter) => http.post<AttemptView | undefined>("/v1/qc/next", { layer: q.layer, job_id: q.job_id, kind: q.kind }),
  attempt: (id: string) => http.get<AttemptView>(`/v1/attempts/${id}`),
  review: (id: string, body: ReviewIn) => http.post<Review>(`/v1/attempts/${id}/reviews`, body),
  bulk: (attempt_ids: string[], body: ReviewIn) => http.post<{ done: string[]; failed: Record<string, string> }>("/v1/qc/bulk", { ...body, attempt_ids }),

  ledger: (q: { status?: string; job_id?: string; cursor?: string }) => http.get<LedgerPage>("/v1/ledger", q),
  approve: (ids: string[]) => http.post<{ moved: string[] }>("/v1/ledger/approve", { ids }),
  pay: (ids: string[]) => http.post<{ moved: string[] }>("/v1/ledger/pay", { ids }),

  events: (q: { ref_id?: string; job_id?: string; cursor?: string }) => http.get<Page<StudioEvent>>("/v1/events", q)
};
