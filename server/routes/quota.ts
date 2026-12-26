import { LIMITS, QUOTAS } from "@shared/limits";
import { storage, type SnippetUsage } from "../storage";
import { HttpError } from "./helpers";

interface UsageChange {
  snippets?: number;
  publicSnippets?: number;
  codeBytes?: number;
}

/**
 * Why a change would exceed the user's quota, or null when it fits. Only growth is refused, so a
 * library that is already over a limit can still be edited down, unpublished and deleted.
 */
export function quotaProblem(usage: SnippetUsage, change: UsageChange): string | null {
  const over = (key: keyof SnippetUsage) =>
    (change[key] ?? 0) > 0 && usage[key] + (change[key] ?? 0) > QUOTAS[key];
  if (over("snippets")) return `Your library is full (${QUOTAS.snippets} snippets).`;
  if (over("publicSnippets")) return `You can publish at most ${QUOTAS.publicSnippets} snippets.`;
  if (over("codeBytes")) return `Your library is full (${QUOTAS.codeBytes / 1_000_000} MB of code).`;
  return null;
}

/** Answer 409 when the change does not fit. Parallel requests may overshoot by a few snippets. */
export async function requireQuota(userId: string, change: UsageChange): Promise<void> {
  if (!Object.values(change).some((n) => n > 0)) return;
  const problem = quotaProblem(await storage.getSnippetUsage(userId), change);
  if (problem) throw new HttpError(409, problem);
}

export const codeBytes = (code: string): number => Buffer.byteLength(code, "utf8");

/** Bounds for a public list request, whatever limit the client asks for. */
export const PUBLIC_LIST_BOUNDS = {
  limit: LIMITS.publicListRows,
  maxCodeBytes: LIMITS.publicListCodeBytes,
} as const;
