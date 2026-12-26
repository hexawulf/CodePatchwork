import rateLimit from "express-rate-limit";
import type { RequestHandler } from "express";

const skipInTest = () => process.env.NODE_ENV === "test";

/** General API read/browse limiter (skips /api/health and test env). */
export const apiLimiter: RequestHandler = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: (req) => skipInTest() || /^\/(api\/)?health\/?$/i.test(req.path),
  message: { message: "Too many requests, please try again later." },
});

/**
 * Limiter for failed sign-ins. Every page load of a signed-in user exchanges a token, and ID tokens
 * are signed and cannot be guessed, so good requests do not count: otherwise a few people behind one
 * address would lock each other out.
 */
export const authLimiter: RequestHandler = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: skipInTest,
  message: { message: "Too many authentication requests, please try again later." },
});

/** Limiter for state-changing API requests. The token exchange changes nothing the user can see. */
export const writeLimiter: RequestHandler = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: (req) =>
    skipInTest() ||
    !["POST", "PUT", "PATCH", "DELETE"].includes(req.method) ||
    /^\/(api\/)?auth\/user\/?$/i.test(req.path),
  message: { message: "Too many write requests, please try again later." },
});

/**
 * Limiter for the database lookup behind share pages. Over the limit the page is still served, only
 * without the snippet's title and description in its link preview.
 */
export const sharePageLimiter: RequestHandler = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: false,
  legacyHeaders: false,
  skip: skipInTest,
  handler: (_req, res, next) => {
    res.locals.skipShareLookup = true;
    next();
  },
});
