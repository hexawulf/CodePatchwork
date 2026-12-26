import dotenv from "dotenv";
dotenv.config({ quiet: true });

import fs from "fs";
import path from "path";
import { initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { createApp, installErrorHandler } from "./app";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { errorInfo } from "./logFields";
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

/* ── 2. Middleware, routes and boot ───────────────────────────── */
const app = createApp();

/**
 * Every signed-in request needs the account lookup behind the revocation check. Say at start-up when
 * the service account may not do it, instead of answering 503 later.
 */
async function checkUserLookup(): Promise<void> {
  try {
    await getAuth().getUsers([{ uid: "startup-check" }]);
    logger.info("Firebase user lookup works");
  } catch (err: unknown) {
    logger.error("Firebase user lookup failed; signed-in requests will be answered with 503", errorInfo(err));
  }
}

(async () => {
  const server = await registerRoutes(app);

  // Only when asked for by name: an unset NODE_ENV must not start the Vite dev server.
  if (process.env.NODE_ENV === "development") {
    const { setupVite } = await import("./viteDev");
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }
  installErrorHandler(app);

  const port = Number(process.env.PORT) || 3001;
  // Loopback only: nginx on the same host is the only client. Set HOST to override.
  const host = process.env.HOST || "127.0.0.1";
  server.listen({ host, port, reusePort: true }, () => {
    logger.info(`Serving on ${host}:${port}`);
  });
  if (process.env.NODE_ENV !== "test") void checkUserLookup();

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
  logger.error("Failed to start server", {
    ...errorInfo(error),
    reason: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});
