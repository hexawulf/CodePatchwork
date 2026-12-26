import express, { type Express, type NextFunction, type Request, type Response } from "express";
import logger from "./logger";
import { errorInfo, logPath } from "./logFields";
import { CSP_REPORT_PATH, createCspReportRouter, installSecurityHeaders } from "./middleware/csp";
import { apiLimiter, authLimiter, writeLimiter } from "./middleware/rateLimit";

/**
 * The Express app with everything that runs before the routes. The order matters: a request is
 * logged and counted by the rate limiters before its body is read.
 */
export function createApp(): Express {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  // ── Security headers ──
  installSecurityHeaders(app, {
    authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
    // Rollback switches that need no rebuild, see docs/DEVELOPMENT.md.
    relaxed: process.env.CSP_RELAXED === "on",
    allowEval: process.env.CSP_ALLOW_EVAL === "on",
    reports: process.env.CSP_REPORTS !== "off" && process.env.CSP_REPORT_ONLY !== "off",
  });

  // ── CSP reports: own body limit, own rate limit, own log lines ──
  app.use(CSP_REPORT_PATH, createCspReportRouter());

  // ── Request log. /api is matched as Express routes it: in any letter case ──
  app.use((req, res, next) => {
    const path = logPath(req.originalUrl);
    if (/^\/api(\/|$)/i.test(path)) {
      const t0 = Date.now();
      res.on("finish", () => {
        // Uptime checks ask every minute; only their failures are of interest.
        if (/^\/api\/health\/?$/i.test(path) && res.statusCode < 400) return;
        logger.info(`${req.method} ${path} ${res.statusCode} ${Date.now() - t0}ms`);
      });
    }
    next();
  });

  // ── API answers are always JSON; rate limits ──
  app.use("/api", (_req, res, next) => {
    res.setHeader("Content-Type", "application/json");
    next();
  });
  app.use("/api", apiLimiter);
  app.use("/api/auth", authLimiter);
  app.use("/api", writeLimiter);

  // ── Bodies ──
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false }));

  return app;
}

/** Last handler: answers what no route handled, without details in production. */
export function installErrorHandler(app: Express): void {
  app.use((err: Error & { status?: number }, req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || 500;
    logger[status < 500 ? "warn" : "error"](`${req.method} ${logPath(req.originalUrl)} failed`, {
      status,
      ...errorInfo(err),
    });
    if (res.headersSent) return;
    const fallback = status < 500 ? "Bad request" : "Internal server error";
    res.status(status).json({
      message: process.env.NODE_ENV === "production" ? fallback : err.message || fallback,
    });
  });
}
