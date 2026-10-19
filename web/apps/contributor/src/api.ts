// Typed fetchers for the contributor surface (docs/CONTRACT.md §7). One function per route; no logic.

import { createClient } from "@arctic/ui/http.ts";
import type {
  Attempt,
  ContributorItem,
  Decision,
  Enrollment,
  ExploreCard,
  ExploreDetail,
  ItemView,
  LedgerPage,
  Page,
  SubmitResult,
  Token,
  User
} from "@arctic/ui/model.ts";

export const api = createClient({
  baseUrl: "",
  tokenKey: "arctic.contributor.token",
  onUnauthorized: () => {
    const here = window.location.pathname + window.location.search;
    if (!here.startsWith("/login")) window.location.assign(`/login?next=${encodeURIComponent(here)}`);
  }
});

export type Languages = Record<string, string>;

export interface MyAttempt {
  attempt: Attempt;
  job_title: string;
  expected_review_minutes: number | null;
  last_review: { decision: Decision; reasons: string[]; comment: string } | null;
}

export interface AssessmentResult {
  enrollment: Enrollment;
  score: number | null;
  passed: boolean | null;
}

export type OtpTarget = { phone: string } | { email: string };

export const fetchers = {
  languages: () => api.get<Languages>("/v1/meta/languages"),
  me: () => api.get<User>("/v1/me"),
  updateMe: (patch: Partial<Pick<User, "name" | "email" | "languages" | "dialects" | "upi_id">>) => api.patch<User>("/v1/me", patch),

  otpRequest: (t: OtpTarget) => api.post<{ sent: boolean; dev_code?: string | null }>("/v1/auth/otp/request", t),
  otpVerify: (t: OtpTarget & { code: string; source: Record<string, string> }) => api.post<Token>("/v1/auth/otp/verify", t),

  explore: (q: { language?: string; category?: string; cursor?: string | null }) =>
    api.get<Page<ExploreCard>>("/v1/explore", { language: q.language, category: q.category, cursor: q.cursor, limit: 24 }),
  exploreJob: (jobId: string) => api.get<ExploreDetail>(`/v1/explore/${jobId}`),
  myJobs: () => api.get<ExploreCard[]>("/v1/me/jobs"),
  myAttempts: (cursor?: string | null) => api.get<Page<MyAttempt>>("/v1/me/attempts", { cursor }),
  myEarnings: (cursor?: string | null) => api.get<LedgerPage>("/v1/me/earnings", { cursor }),

  apply: (jobId: string, body: { application: Record<string, unknown>; languages: string[]; dialects: string[] }) =>
    api.post<Enrollment>(`/v1/jobs/${jobId}/apply`, body),
  submitAssessment: (jobId: string, answers: Record<string, unknown>) =>
    api.post<AssessmentResult>(`/v1/jobs/${jobId}/assessment`, { answers }),
  acceptOffer: (jobId: string, upi_id: string | null) => api.post<Enrollment>(`/v1/jobs/${jobId}/offer/accept`, { upi_id }),
  /** Next item for me, or null when the job has nothing left (204). */
  claim: async (jobId: string) => (await api.post<{ item: ContributorItem } | undefined>(`/v1/jobs/${jobId}/claim`))?.item ?? null,

  item: (itemId: string) => api.get<ItemView>(`/v1/items/${itemId}`),
  saveDraft: (itemId: string, answers: Record<string, unknown>) => api.put<Attempt>(`/v1/items/${itemId}/draft`, { answers }),
  submit: (itemId: string, answers: Record<string, unknown>) => api.post<SubmitResult>(`/v1/items/${itemId}/submit`, { answers })
};
