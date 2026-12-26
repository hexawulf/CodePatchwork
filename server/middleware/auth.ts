import type { Request, RequestHandler, Response } from "express";
import { getAuth, type DecodedIdToken } from "firebase-admin/auth";
import type { User } from "@shared/schema";
import { audit } from "../audit";
import { errorInfo } from "../logFields";
import { storage } from "../storage";
import logger from "../logger";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
      /** When the caller last signed in (seconds since 1970), from the ID token. */
      authTime?: number;
    }
  }
}

export type AuthenticatedRequest = Request & { user: User };

export const UNVERIFIED_EMAIL_MESSAGE = "Forbidden: Verify your email address first";
export const BUSY_MESSAGE = "The server is busy. Please try again.";

/** A caller that could not be identified, with the answer to send. */
export class AuthError extends Error {
  constructor(
    public readonly status: 401 | 403 | 503,
    message: string,
  ) {
    super(message);
  }
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice("Bearer ".length).trim();
  return token || null;
}

/** Codes that say the token or the account is not acceptable. Anything else is a fault on our side. */
const REJECTED_CODES = new Set([
  "auth/argument-error",
  "auth/id-token-expired",
  "auth/id-token-revoked",
  "auth/invalid-id-token",
  "auth/user-disabled",
  "auth/user-not-found",
]);

function isRejected(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  // firebase-admin reports a failed download of Google's public keys as an argument error.
  if (/fetching (public keys|Json Web Keys)/i.test(err.message)) return false;
  return REJECTED_CODES.has(String((err as { code?: unknown }).code));
}

const ACCOUNT_CHECK_MS = 60_000;
const MAX_CHECKED = 10_000;
/** Sign-ins whose account was confirmed as active, and until when that answer is used. */
const checked = new Map<string, number>();

/** Forget the cached account checks of one user, or of all users. */
export function forgetAccountChecks(uid?: string): void {
  if (uid === undefined) return checked.clear();
  for (const key of Array.from(checked.keys())) {
    if (key.startsWith(`${uid}:`)) checked.delete(key);
  }
}

/**
 * Verify the signature of an ID token and, at most once a minute per sign-in, that the account was
 * not disabled, deleted or signed out everywhere since the token was issued.
 */
async function verifyActiveToken(idToken: string): Promise<DecodedIdToken> {
  const decoded = await getAuth().verifyIdToken(idToken);
  const key = `${decoded.uid}:${decoded.auth_time}`;
  if ((checked.get(key) ?? 0) > Date.now()) return decoded;
  await getAuth().verifyIdToken(idToken, true);
  if (checked.size >= MAX_CHECKED) checked.clear();
  checked.set(key, Date.now() + ACCOUNT_CHECK_MS);
  return decoded;
}

/** The verified token of the caller. Logs the reason and throws an AuthError when there is none. */
export async function verifyCaller(req: Request, idToken: string): Promise<DecodedIdToken> {
  let decoded: DecodedIdToken;
  try {
    decoded = await verifyActiveToken(idToken);
  } catch (err: unknown) {
    if (isRejected(err)) {
      audit(req, "auth.failed", { reason: errorInfo(err).code });
      throw new AuthError(401, "Unauthorized: Invalid token");
    }
    logger.error("Token check unavailable", errorInfo(err));
    throw new AuthError(503, BUSY_MESSAGE);
  }
  // Only accounts with a verified address may act. Google accounts always have one; an
  // email/password account can be opened by anyone in the name of any address.
  if (decoded.email_verified !== true) {
    audit(req, "auth.failed", { reason: "email-not-verified" }, decoded.uid);
    throw new AuthError(403, UNVERIFIED_EMAIL_MESSAGE);
  }
  return decoded;
}

/** The stored user of a verified caller. A storage fault is not the caller's fault: 503, not 401. */
async function loadUser(req: Request, idToken: string): Promise<User | undefined> {
  const decoded = await verifyCaller(req, idToken);
  try {
    const user = await storage.getUser(decoded.uid);
    if (user) req.authTime = decoded.auth_time;
    return user;
  } catch (err: unknown) {
    logger.error("User lookup failed", errorInfo(err));
    throw new AuthError(503, BUSY_MESSAGE);
  }
}

export function sendAuthError(res: Response, err: unknown): void {
  if (!(err instanceof AuthError)) throw err;
  res.status(err.status).json({ message: err.message });
}

/** Auth middleware — verifies Firebase ID Token from Authorization header. */
export const authMiddleware: RequestHandler = async (req, res, next) => {
  const idToken = extractBearerToken(req);
  if (!idToken) {
    return res.status(401).json({ message: "Unauthorized: No token" });
  }
  try {
    const user = await loadUser(req, idToken);
    if (!user) return res.status(404).json({ message: "User not found" });
    req.user = user;
  } catch (err: unknown) {
    return sendAuthError(res, err);
  }
  next();
};

/** Optional auth — attaches the user of a valid token; a token that is not valid counts as signed out. */
export const optionalAuthMiddleware: RequestHandler = async (req, res, next) => {
  const idToken = extractBearerToken(req);
  if (idToken) {
    try {
      req.user = await loadUser(req, idToken);
    } catch (err: unknown) {
      if (!(err instanceof AuthError) || err.status === 503) return sendAuthError(res, err);
    }
  }
  next();
};
