import type { Express, Request, Response } from "express";
import { createServer, type Server } from "http";
import logger from "./logger";
import { errorInfo } from "./logFields";
import { isValidId } from "./routes/helpers";
import { registerAuthRoutes } from "./routes/auth";
import { registerSnippetRoutes } from "./routes/snippets";
import { registerCollectionRoutes } from "./routes/collections";
import { registerCommentRoutes } from "./routes/comments";

const HEALTH_CACHE_MS = 2_000;

/** Ask the database for the time, at most once per HEALTH_CACHE_MS however many clients ask. */
function healthProbe(): () => Promise<unknown> {
  let last: { until: number; result: Promise<unknown> } | undefined;
  return () => {
    if (!last || last.until <= Date.now()) {
      const result = import("./db")
        .then(({ pool }) => pool.query("SELECT NOW() as current_time"))
        .then((answer) => answer.rows[0].current_time);
      last = { until: Date.now() + HEALTH_CACHE_MS, result };
    }
    return last.result;
  };
}

export async function registerRoutes(app: Express): Promise<Server> {
  // Answers for a signed-in caller must not stay in the browser's disk cache after sign-out.
  app.use("/api", (req, res, next) => {
    res.vary("Authorization");
    if (req.headers.authorization) res.setHeader("Cache-Control", "no-store");
    next();
  });

  // Malformed numeric ids are a client error, not a server error.
  for (const name of ["id", "snippetId", "collectionId"]) {
    app.param(name, (_req, res, next, value) => {
      if (!isValidId(String(value))) {
        return res.status(400).json({ message: "Invalid ID" });
      }
      next();
    });
  }

  // ─── Health / Test ────────────────────────────────────────────
  app.get("/api/test", (_req, res) => {
    res.json({ message: "API test successful" });
  });

  const databaseTime = healthProbe();
  app.get("/api/health", async (_req: Request, res: Response) => {
    try {
      const dbTime = await databaseTime();
      res.json({
        status: "healthy",
        timestamp: new Date().toISOString(),
        database: "connected",
        dbTime,
      });
    } catch (error: unknown) {
      logger.error("Health check failed", errorInfo(error));
      res.status(503).json({
        status: "unhealthy",
        timestamp: new Date().toISOString(),
        database: "disconnected",
      });
    }
  });

  registerAuthRoutes(app);
  registerSnippetRoutes(app);
  registerCollectionRoutes(app);
  registerCommentRoutes(app);

  // ─── API 404 catch-all ────────────────────────────────────────
  app.use("/api", (_req, res) => {
    res.status(404).json({ message: "Not found" });
  });

  return createServer(app);
}
