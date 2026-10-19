// React Query hooks. Keys are hierarchical so one invalidate refreshes a whole area (e.g. ["job", id]).

import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { errorMessage } from "@arctic/ui/http.ts";
import type { Page } from "@arctic/ui/model.ts";
import { toast } from "sonner";
import { api } from "./api";

export const keys = {
  me: ["me"] as const,
  overview: ["overview"] as const,
  languages: ["languages"] as const,
  templates: ["templates"] as const,
  users: (f: object) => ["users", f] as const,
  projects: (f: object) => ["projects", f] as const,
  project: (id: string) => ["project", id] as const,
  jobs: (f: object) => ["jobs", f] as const,
  job: (id: string) => ["job", id] as const,
  checklist: (id: string) => ["job", id, "checklist"] as const,
  form: (id: string, kind: string) => ["job", id, "form", kind] as const,
  items: (id: string, f: object) => ["job", id, "items", f] as const,
  enrollments: (id: string, f: object) => ["job", id, "enrollments", f] as const,
  queue: (f: object) => ["qc", "queue", f] as const,
  attempt: (id: string) => ["qc", "attempt", id] as const,
  ledger: (f: object) => ["ledger", f] as const,
  events: (f: object) => ["events", f] as const
};

export const useMe = () => useQuery({ queryKey: keys.me, queryFn: api.me, retry: false, staleTime: 5 * 60_000 });
export const useOverview = () => useQuery({ queryKey: keys.overview, queryFn: api.overview, refetchInterval: 30_000 });
export const useTemplates = () => useQuery({ queryKey: keys.templates, queryFn: api.templates, staleTime: Infinity });
export const useLanguages = () => useQuery({ queryKey: keys.languages, queryFn: api.languages, staleTime: Infinity });
// `enabled: !!id` — never fire a request with an empty id while a parent query is still loading.
export const useJob = (id: string) => useQuery({ queryKey: keys.job(id), queryFn: () => api.job(id), enabled: !!id });
export const useProject = (id: string) => useQuery({ queryKey: keys.project(id), queryFn: () => api.project(id), enabled: !!id });
export const useChecklist = (id: string) => useQuery({ queryKey: keys.checklist(id), queryFn: () => api.checklist(id), enabled: !!id });

/** Cursor-paginated list: `items` is every page flattened, `more()` loads the next page. */
export function usePaged<T>(queryKey: QueryKey, fetch: (cursor?: string) => Promise<Page<T>>) {
  const q = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => fetch(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined
  });
  return {
    ...q,
    items: q.data?.pages.flatMap((p) => p.items) ?? [],
    first: q.data?.pages[0],
    more: () => void q.fetchNextPage()
  };
}

/** A mutation that toasts errors with the request id and invalidates the given keys on success. */
export function useAction<A, R>(fn: (a: A) => Promise<R>, opts: { invalidate?: QueryKey[]; success?: string | ((r: R) => string) } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      opts.invalidate?.forEach((k) => void qc.invalidateQueries({ queryKey: k }));
      if (opts.success) toast.success(typeof opts.success === "string" ? opts.success : opts.success(r));
    },
    onError: (e) => {
      const m = errorMessage(e);
      toast.error(m.title, { description: m.description });
    }
  });
}
