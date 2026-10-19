// React Query hooks and keys. Every screen reads server state through here, so cache invalidation
// rules live in one place: a funnel or work mutation refreshes "me" data, never more.

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, fetchers } from "./api";

export const keys = {
  languages: ["languages"] as const,
  me: ["me"] as const,
  explore: (language: string, category: string) => ["explore", language, category] as const,
  exploreJob: (id: string) => ["explore", "job", id] as const,
  myJobs: ["me", "jobs"] as const,
  myAttempts: ["me", "attempts"] as const,
  earnings: ["me", "earnings"] as const,
  item: (id: string) => ["item", id] as const
};

export const isSignedIn = () => Boolean(api.token.get());

export function useLanguages() {
  return useQuery({ queryKey: keys.languages, queryFn: fetchers.languages, staleTime: Infinity });
}

/** Display name for a language code. Never show raw codes to contributors. */
export function useLanguageName() {
  const { data } = useLanguages();
  return (code: string) => data?.[code] ?? code;
}

export function useMe() {
  return useQuery({ queryKey: keys.me, queryFn: fetchers.me, enabled: isSignedIn() });
}

export function useExplore(language: string, category: string) {
  return useInfiniteQuery({
    queryKey: keys.explore(language, category),
    queryFn: ({ pageParam }) => fetchers.explore({ language, category, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (p) => p.next_cursor
  });
}

export function useExploreJob(id: string) {
  return useQuery({ queryKey: keys.exploreJob(id), queryFn: () => fetchers.exploreJob(id) });
}

export function useMyJobs() {
  return useQuery({ queryKey: keys.myJobs, queryFn: fetchers.myJobs });
}

export function useMyAttempts() {
  return useInfiniteQuery({
    queryKey: keys.myAttempts,
    queryFn: ({ pageParam }) => fetchers.myAttempts(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (p) => p.next_cursor
  });
}

export function useEarnings() {
  return useInfiniteQuery({
    queryKey: keys.earnings,
    queryFn: ({ pageParam }) => fetchers.myEarnings(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (p) => p.next_cursor
  });
}

export function useItem(id: string) {
  return useQuery({ queryKey: keys.item(id), queryFn: () => fetchers.item(id), staleTime: Infinity, gcTime: 0 });
}

/** After any funnel/work change, refresh what the contributor sees about themselves. */
export function useRefreshMine() {
  const qc = useQueryClient();
  return (jobId?: string) => {
    void qc.invalidateQueries({ queryKey: ["me"] });
    void qc.invalidateQueries({ queryKey: ["explore"] });
    if (jobId) void qc.invalidateQueries({ queryKey: keys.exploreJob(jobId) });
  };
}

export function useUpdateMe() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fetchers.updateMe, onSuccess: (u) => qc.setQueryData(keys.me, u) });
}
