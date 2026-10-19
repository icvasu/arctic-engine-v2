// One fetch wrapper for both apps. Errors are RFC 7807 problem+json; every error carries the server's
// X-Request-Id so a support ticket can be matched to a log line in one search.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly title: string,
    readonly detail: string,
    readonly requestId: string | null,
    readonly extra: Record<string, unknown> = {}
  ) {
    super(detail || title);
  }
}

type Query = Record<string, string | number | boolean | null | undefined>;

export interface ApiClient {
  get<T>(path: string, query?: Query): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  token: { get(): string | null; set(t: string): void; clear(): void };
}

export function createClient({ baseUrl, tokenKey, onUnauthorized }: { baseUrl: string; tokenKey: string; onUnauthorized: () => void }): ApiClient {
  const token = {
    get: () => safe(() => localStorage.getItem(tokenKey)),
    set: (t: string) => safe(() => localStorage.setItem(tokenKey, t)),
    clear: () => safe(() => localStorage.removeItem(tokenKey))
  };

  async function call<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
    const qs = query
      ? "?" +
        new URLSearchParams(
          Object.entries(query)
            .filter(([, v]) => v !== undefined && v !== null && v !== "")
            .map(([k, v]) => [k, String(v)])
        ).toString()
      : "";
    const t = token.get();
    const res = await fetch(`${baseUrl}${path}${qs === "?" ? "" : qs}`, {
      method,
      headers: { ...(body !== undefined && { "Content-Type": "application/json" }), ...(t && { Authorization: `Bearer ${t}` }) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (res.status === 204) return undefined as T;
    const data: unknown = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text();
    if (res.ok) return data as T;
    if (res.status === 401) {
      token.clear();
      onUnauthorized();
    }
    const p = (typeof data === "object" && data ? data : {}) as Record<string, unknown>;
    const { title, detail, status: _s, type: _t, ...extra } = p;
    throw new ApiError(res.status, String(title ?? res.statusText), String(detail ?? ""), res.headers.get("x-request-id"), extra);
  }

  return {
    get: (path, query) => call("GET", path, undefined, query),
    post: (path, body) => call("POST", path, body ?? {}),
    put: (path, body) => call("PUT", path, body ?? {}),
    patch: (path, body) => call("PATCH", path, body ?? {}),
    token
  };
}

function safe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null; // storage blocked (private mode): behave as signed out
  }
}

/** Human message for a toast: the server's detail plus the request id to quote to support. */
export function errorMessage(e: unknown): { title: string; description?: string } {
  if (e instanceof ApiError) {
    const unmet = Array.isArray(e.extra.unmet) ? (e.extra.unmet as string[]).join(" · ") : undefined;
    return { title: e.detail || e.title, description: [unmet, e.requestId && `Ref ${e.requestId}`].filter(Boolean).join(" — ") || undefined };
  }
  return { title: e instanceof Error ? e.message : "Something went wrong" };
}
