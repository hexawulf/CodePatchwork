import type { Request, RequestHandler } from "express";
import { getAuth, type DecodedIdToken } from "firebase-admin/auth";
import type { User } from "@shared/schema";
import { isDatabaseBusy } from "../dbErrors";
import { storage } from "../storage";
import logger from "../logger";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

export type AuthenticatedRequest = Request & { user: User };

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice("Bearer ".length).trim();
  return token || null;
}

export const UNVERIFIED_EMAIL_MESSAGE = "Forbidden: Verify your email address first";

/**
 * Only accounts with a verified address may act. Google accounts always have one; an
 * email/password account can be opened by anyone in the name of any address.
 */
export function hasVerifiedEmail(token: DecodedIdToken): boolean {
  return token.email_verified === true;
}

/** Auth middleware — verifies Firebase ID Token from Authorization header. */
export const authMiddleware: RequestHandler = async (req, res, next) => {
  try {
    const idToken = extractBearerToken(req);
    if (!idToken) {
      return res.status(401).json({ message: "Unauthorized: No token" });
    }
    const decoded = await getAuth().verifyIdToken(idToken);
    if (!hasVerifiedEmail(decoded)) {
      return res.status(403).json({ message: UNVERIFIED_EMAIL_MESSAGE });
    }
    const user = await storage.getUser(decoded.uid);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    req.user = user;
    next();
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("Auth middleware error:", message);
    if (isDatabaseBusy(err)) {
      return res.status(503).json({ message: "The server is busy. Please try again." });
    }
    res.status(401).json({ message: "Unauthorized: Invalid token" });
  }
};

/** Optional auth — attaches user if a valid bearer token is present, continues regardless. */
export const optionalAuthMiddleware: RequestHandler = async (req, res, next) => {
  try {
    const idToken = extractBearerToken(req);
    if (idToken) {
      const decoded = await getAuth().verifyIdToken(idToken);
      const user = hasVerifiedEmail(decoded) ? await storage.getUser(decoded.uid) : undefined;
      if (user) {
        req.user = user;
      }
    }
  } catch (err: unknown) {
    if (isDatabaseBusy(err)) {
      return res.status(503).json({ message: "The server is busy. Please try again." });
    }
    // Silently continue without auth
  }
  next();
};
