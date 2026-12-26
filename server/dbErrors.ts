const POOL_TIMEOUTS = new Set([
  "timeout exceeded when trying to connect", // no free connection in the pool
  "Connection terminated due to connection timeout", // a new connection took too long
]);

/** Drizzle wraps the driver's error in `cause`, so the whole chain is searched. */
function someCause(err: unknown, matches: (e: Error) => boolean): boolean {
  for (let e = err, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if (matches(e)) return true;
  }
  return false;
}

/** True when a text holds a character PostgreSQL cannot store, in practice NUL (SQLSTATE 22021). */
export function isUnstorableText(err: unknown): boolean {
  return someCause(err, (e) => (e as { code?: unknown }).code === "22021");
}

/**
 * True when PostgreSQL cancelled the statement (statement_timeout, SQLSTATE 57014) or the pool gave
 * no connection in time (see server/db.ts).
 */
export function isDatabaseBusy(err: unknown): boolean {
  return someCause(err, (e) => (e as { code?: unknown }).code === "57014" || POOL_TIMEOUTS.has(e.message));
}
