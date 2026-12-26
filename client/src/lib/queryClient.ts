import { QueryClient, type QueryFunction, type QueryKey } from "@tanstack/react-query";
import { auth } from "@/lib/firebase";
import { isDemoMode } from "@/demo/demoMode";

import { ApiError } from "@/lib/apiError";

export { ApiError };

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    throw new ApiError(res.status, `${res.status}: ${text}`);
  }
}

interface ApiRequestOptions {
  expectJson?: boolean;
}

/**
 * Resolve a TanStack Query key into a request URL.
 * Supports single URL keys (["/api/snippets?tag=go"]) and segmented path keys
 * (["/api/collections", 12, "snippets"] -> "/api/collections/12/snippets").
 */
export function buildQueryUrl(queryKey: QueryKey): string {
  const segments = queryKey
    .filter((part): part is string | number => typeof part === "string" || typeof part === "number")
    .map((part, idx) => (idx === 0 ? String(part).replace(/\/+$/, "") : encodeURIComponent(String(part))));
  return segments.join("/");
}

/** Invalidate all snippet list, filtered, public, and metadata queries. */
export function invalidateSnippetQueries(qc: QueryClient): Promise<void> {
  return qc.invalidateQueries({
    predicate: (query) => {
      const first = query.queryKey[0];
      return (
        typeof first === "string" &&
        (first.startsWith("/api/snippets") ||
          first.startsWith("/api/public/snippets") ||
          first.startsWith("/api/meta") ||
          first === "/api/languages" ||
          first === "/api/tags" ||
          first === "/api/collections")
      );
    },
  });
}

async function getAuthToken(): Promise<string | null> {
  try {
    const currentUser = auth.currentUser;
    if (currentUser) {
      return await currentUser.getIdToken();
    }
  } catch {
    // Token retrieval failed, continue unauthenticated
  }
  return null;
}

let authEpoch = 0;

/** Remember who is signed in now; the returned check says whether that has changed since. */
function watchSession(): () => boolean {
  const epoch = authEpoch;
  const uid = auth.currentUser?.uid ?? null;
  return () => epoch !== authEpoch || (auth.currentUser?.uid ?? null) !== uid;
}

/**
 * Send one API request for the current account.
 *
 * If the account changes before the answer is in, the promise never settles. The code that waits
 * for it belongs to the previous account: letting it run would restore that account's snippets into
 * the shared cache, show its toasts, or send the rest of its import with the next account's token.
 */
export async function apiRequest<T = unknown>(
  method: string,
  url: string,
  data?: unknown,
  options: ApiRequestOptions = {},
): Promise<T> {
  if (isDemoMode()) {
    // The signed-out /demo workspace never calls the network: reads come from synthetic
    // fixtures and every write is refused. Loaded on demand to keep it out of the main bundle.
    const { demoRequest } = await import("@/demo/demoApi");
    return (await demoRequest(method, url, data)) as T;
  }

  const sessionChanged = watchSession();
  const never = () => new Promise<never>(() => {});
  const token = await getAuthToken();
  if (sessionChanged()) return never();

  try {
    const result = await sendRequest<T>(method, url, token, data, options);
    return sessionChanged() ? never() : result;
  } catch (error) {
    if (sessionChanged()) return never();
    throw error;
  }
}

async function sendRequest<T>(
  method: string,
  url: string,
  token: string | null,
  data: unknown,
  options: ApiRequestOptions,
): Promise<T> {
  const headers: Record<string, string> = {};
  if (data !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(url, {
    method,
    headers,
    body: data !== undefined ? JSON.stringify(data) : undefined,
    credentials: "include",
  });

  if (options.expectJson === false || res.status === 204) {
    await throwIfResNotOk(res);
    return undefined as T;
  }

  const contentType = res.headers.get("content-type");

  if (contentType?.includes("application/json")) {
    const json = await res.json();
    if (!res.ok) {
      throw new ApiError(res.status, json.message || `API error: ${res.status}`);
    }
    return json as T;
  }

  const text = await res.text();
  if (!res.ok) {
    throw new ApiError(res.status, `${res.status}: ${text.slice(0, 200)}`);
  }
  throw new Error("Unexpected non-JSON response: " + text.slice(0, 200));
}

type UnauthorizedBehavior = "returnNull" | "throw";

/**
 * Cancel in-flight queries and clear the shared cache on any auth identity change.
 * Advancing authEpoch also ensures any response that beat cancellation is discarded.
 */
export function resetQueryCacheForAuthChange(qc: QueryClient = queryClient): void {
  authEpoch += 1;
  void qc.cancelQueries();
  qc.clear();
}

export function getQueryFn<T>({
  on401: unauthorizedBehavior,
}: {
  on401: UnauthorizedBehavior;
}): QueryFunction<T> {
  return async ({ queryKey, signal }) => {
    const sessionChanged = watchSession();
    const token = await getAuthToken();

    if (sessionChanged()) {
      throw new DOMException("Auth session changed", "AbortError");
    }

    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const url = buildQueryUrl(queryKey);
    const res = await fetch(url, {
      headers,
      credentials: "include",
      signal,
    });

    if (sessionChanged()) {
      throw new DOMException("Auth session changed", "AbortError");
    }

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null as T;
    }

    await throwIfResNotOk(res);
    if (!res.headers.get("content-type")?.includes("application/json")) {
      throw new Error("Unexpected non-JSON response");
    }
    const data = (await res.json()) as T;

    if (sessionChanged()) {
      throw new DOMException("Auth session changed", "AbortError");
    }

    return data;
  };
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});
