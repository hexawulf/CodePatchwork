import { createHash, createHmac, randomBytes } from "crypto";

export interface ErrorInfo {
  error: string;
  code?: string;
  cause?: string;
  at?: string;
}

function codeOf(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" || typeof code === "number" ? String(code).slice(0, 60) : undefined;
}

/**
 * What may be logged about an error: its class, its code, the code of its cause and the place it was
 * thrown. Never the message: Drizzle puts the query parameters in it, body-parser a piece of the body.
 */
export function errorInfo(err: unknown): ErrorInfo {
  if (!(err instanceof Error)) return { error: typeof err };
  const info: ErrorInfo = { error: err.name };
  const code = codeOf(err);
  if (code) info.code = code;
  if (err.cause instanceof Error) info.cause = codeOf(err.cause) ?? err.cause.name;
  // The stack starts with the message, which may itself contain lines that look like a frame.
  const stack = err.stack ?? "";
  const start = stack.indexOf(err.message);
  const frame = (start < 0 ? "" : stack.slice(start + err.message.length))
    .split("\n")
    .find((line) => /^\s+at .*:\d+:\d+\)?$/.test(line));
  if (frame) info.at = frame.trim().slice(3, 203);
  return info;
}

/**
 * A stable reference to an account that does not expose the Firebase UID. To find the account:
 * SELECT id FROM users WHERE left(encode(sha256(id::bytea), 'hex'), 12) = '<ref>'
 */
export function accountRef(uid: string): string {
  return createHash("sha256").update(uid).digest("hex").slice(0, 12);
}

// Addresses are easy to guess, so their reference uses a key that is lost at every restart.
const sourceKey = randomBytes(32);

/** Groups requests from one client address without storing the address. */
export function sourceRef(ip: string | undefined): string {
  return createHmac("sha256", sourceKey).update(ip ?? "").digest("hex").slice(0, 12);
}

/** The path a client asked for, without the query string and bounded for the log. */
export function logPath(originalUrl: string): string {
  return originalUrl.split("?")[0].slice(0, 200);
}
