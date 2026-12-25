import { afterEach, describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { apiLimiter, authLimiter, writeLimiter } from "../middleware/rateLimit";

const originalNodeEnv = process.env.NODE_ENV;

afterEach(() => {
  process.env.NODE_ENV = originalNodeEnv;
});

describe("API rate limiting (real server/middleware/rateLimit.ts)", () => {
  it("enforces authLimiter 429 after 30 requests outside NODE_ENV=test", async () => {
    process.env.NODE_ENV = "production";
    const app = express();
    app.set("trust proxy", 1);
    app.use("/api/auth", authLimiter);
    app.post("/api/auth/user", (_req, res) => res.json({ ok: true }));

    const ip = "203.0.113.10";
    for (let i = 0; i < 30; i++) {
      const res = await request(app).post("/api/auth/user").set("X-Forwarded-For", ip);
      expect(res.status, `auth request ${i + 1}`).toBe(200);
    }

    const limited = await request(app).post("/api/auth/user").set("X-Forwarded-For", ip);
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({
      message: "Too many authentication requests, please try again later.",
    });
  });

  it("enforces writeLimiter 429 after 120 state-changing requests while exempting GET", async () => {
    process.env.NODE_ENV = "production";
    const app = express();
    app.set("trust proxy", 1);
    app.use("/api", writeLimiter);
    app.get("/api/snippets", (_req, res) => res.json([]));
    app.post("/api/snippets", (_req, res) => res.status(201).json({ id: 1 }));

    const ip = "203.0.113.20";
    // GET requests never count toward writeLimiter
    expect((await request(app).get("/api/snippets").set("X-Forwarded-For", ip)).status).toBe(200);

    for (let i = 0; i < 120; i++) {
      const res = await request(app).post("/api/snippets").set("X-Forwarded-For", ip);
      expect(res.status, `write request ${i + 1}`).toBe(201);
    }

    const limited = await request(app).post("/api/snippets").set("X-Forwarded-For", ip);
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({
      message: "Too many write requests, please try again later.",
    });

    // GET remains unblocked even after writeLimiter trips
    expect((await request(app).get("/api/snippets").set("X-Forwarded-For", ip)).status).toBe(200);
  });

  it("enforces apiLimiter 429 after 300 requests while exempting /api/health", async () => {
    process.env.NODE_ENV = "production";
    const app = express();
    app.set("trust proxy", 1);
    app.use("/api", apiLimiter);
    app.get("/api/health", (_req, res) => res.json({ status: "healthy" }));
    app.get("/api/public/snippets", (_req, res) => res.json([]));

    const ip = "203.0.113.30";
    for (let i = 0; i < 300; i++) {
      const res = await request(app).get("/api/public/snippets").set("X-Forwarded-For", ip);
      expect(res.status, `api request ${i + 1}`).toBe(200);
    }

    const limited = await request(app).get("/api/public/snippets").set("X-Forwarded-For", ip);
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({
      message: "Too many requests, please try again later.",
    });

    // /api/health remains accessible even when rate-limited
    const health = await request(app).get("/api/health").set("X-Forwarded-For", ip);
    expect(health.status).toBe(200);
  });

  it("skips all three limiters when NODE_ENV=test", async () => {
    process.env.NODE_ENV = "test";
    const app = express();
    app.set("trust proxy", 1);
    app.use("/api", apiLimiter);
    app.use("/api/auth", authLimiter);
    app.use("/api", writeLimiter);
    app.post("/api/auth/user", (_req, res) => res.json({ ok: true }));

    // Even using the already-exhausted IP, NODE_ENV=test bypasses rate limiting
    const res = await request(app).post("/api/auth/user").set("X-Forwarded-For", "203.0.113.10");
    expect(res.status).toBe(200);
  });
});
