const POOL_TIMEOUTS = new Set([
  "timeout exceeded when trying to connect", // no free connection in the pool
  "Connection terminated due to connection timeout", // a new connection took too long
]);

/**
 * True when PostgreSQL cancelled the statement (statement_timeout, SQLSTATE 57014) or the pool gave
 * no connection in time (see server/db.ts). Drizzle wraps the driver's error in `cause`.
 */
export function isDatabaseBusy(err: unknown): boolean {
  for (let e = err, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if ((e as { code?: unknown }).code === "57014" || POOL_TIMEOUTS.has(e.message)) return true;
  }
  return false;
}
