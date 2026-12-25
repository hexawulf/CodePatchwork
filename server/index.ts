import dotenv from "dotenv";
dotenv.config({ quiet: true });

import fs from "fs";
import path from "path";
import { initializeApp, cert } from "firebase-admin/app";
import express, { Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { apiLimiter, authLimiter, writeLimiter } from "./middleware/rateLimit";
import { CSP_REPORT_PATH, createCspReportRouter, installSecurityHeaders } from "./middleware/csp";
import logger from "./logger";

if (process.env.NODE_ENV === "production") {
  console.log = () => {};
}

/* ── 1. Firebase Admin setup ──────────────────────────────────── */
if (process.env.FIREBASE_AUTH_EMULATOR_HOST && process.env.NODE_ENV !== "test") {
  const msg =
    "FIREBASE_AUTH_EMULATOR_HOST is set outside NODE_ENV=test; refusing to start with disabled token signature verification.";
  process.stderr.write(`${msg}\n`);
  logger.error(msg);
  process.exit(1);
}

const credentialsEnv = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (credentialsEnv) {
  const svcPath = path.resolve(process.cwd(), credentialsEnv);
  if (!fs.existsSync(svcPath)) {
    logger.error(`Service account JSON not found at ${svcPath}. Aborting.`);
    process.exit(1);
  }
  const serviceAccount = JSON.parse(fs.readFileSync(svcPath, { encoding: "utf-8" }));
  initializeApp({
    credential: cert(serviceAccount),
  });
} else if (process.env.NODE_ENV === "test") {
  // Test/E2E harness without service account credentials: public routes work,
  // while authenticated routes still fail closed (401).
  initializeApp({
    projectId: process.env.VITE_FIREBASE_PROJECT_ID || "codepatchwork-test",
  });
} else {
  logger.error("GOOGLE_APPLICATION_CREDENTIALS is not set. Aborting.");
  process.exit(1);
}

/* ── 2. Express setup ─────────────────────────────────────────── */
const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
// CSP violation reports have their own tiny body limit and rate limit, so they are mounted
// before the global JSON parser and the /api limiters.
app.use(CSP_REPORT_PATH, createCspReportRouter());
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false }));

/* ── 3. Helmet security headers (enforcing CSP without unsafe-eval + stricter report-only probe) ── */
installSecurityHeaders(app, {
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
  // CSP_ALLOW_EVAL=on is the rollback switch to restore 'unsafe-eval' without a rebuild.
  allowEval: process.env.CSP_ALLOW_EVAL === "on",
  // CSP_REPORT_ONLY=off is the rollback switch for the report-only policy.
  reportOnly: process.env.CSP_REPORT_ONLY !== "off",
});

/* ── 4. Ensure API responses are always JSON + rate limiting ──── */
app.use("/api", (_req, res, next) => {
  res.setHeader("Content-Type", "application/json");
  next();
});
app.use("/api", apiLimiter);
app.use("/api/auth", authLimiter);
app.use("/api", writeLimiter);

/* ── 5. Request logging ───────────────────────────────────────── */
app.use((req, res, next) => {
  const t0 = Date.now();
  res.on("finish", () => {
    if (req.path.startsWith("/api")) {
      const ms = Date.now() - t0;
      logger.info(`${req.method} ${req.path} ${res.statusCode} ${ms}ms`);
    }
  });
  next();
});

/* ── 6. Route registration + boot ─────────────────────────────── */
(async () => {
  const server = await registerRoutes(app);

  app.use((err: Error & { status?: number }, req: Request, res: Response, _next: NextFunction) => {
    logger.error(`${req.method} ${req.path}:`, err.stack || err);
    if (!res.headersSent) {
      res.status(err.status || 500).json({
        message:
          process.env.NODE_ENV === "production"
            ? "Internal server error"
            : err.message || "Internal server error",
      });
    }
  });

  if (app.get("env") === "development") {
    const { setupVite } = await import("./viteDev");
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = Number(process.env.PORT) || 3001;
  // Loopback only: nginx on the same host is the only client. Set HOST to override.
  const host = process.env.HOST || "127.0.0.1";
  server.listen({ host, port, reusePort: true }, () => {
    logger.info(`Serving on ${host}:${port}`);
  });

  const shutdown = (signal: string) => {
    logger.info(`${signal} received, shutting down gracefully`);
    server.close(() => {
      logger.info("Server closed");
      process.exit(0);
    });
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
})().catch((error) => {
  logger.error("Failed to start server:", error);
  process.exit(1);
});
