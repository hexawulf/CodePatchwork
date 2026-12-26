import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const log = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }));
vi.mock("../logger", () => ({ default: log }));

import { createApp, installErrorHandler } from "../app";
import { accountRef, errorInfo, sourceRef } from "../logFields";

const lines = () => log.info.mock.calls.map(([line]) => String(line).replace(/ \d+ms$/, ""));

function makeApp() {
  const app = createApp();
  app.get("/api/health", (req, res) => void res.status(req.query.down ? 503 : 200).json({}));
  app.post("/api/echo", (req, res) => void res.json(req.body));
  app.get("/api/boom", () => {
    throw Object.assign(new Error("Failed query: params: SECRET"), { code: "XX000" });
  });
  installErrorHandler(app);
  return app;
}

beforeEach(() => {
  for (const fn of Object.values(log)) fn.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("createApp: order of the middleware", () => {
  it("API-104 / LOGGING-003: a request over the limit is refused and logged without reading its body", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const app = makeApp();
    const ip = "203.0.113.77";
    const broken = () =>
      request(app).post("/api/echo").set("X-Forwarded-For", ip).set("Content-Type", "application/json").send("{broken");
    // Bodies that cannot be parsed count
    for (let i = 0; i < 120; i++) expect((await broken()).status, `request ${i + 1}`).toBe(400);
    // Over the limit the body is not parsed any more: 429, not 400
    expect((await broken()).status).toBe(429);
    expect(lines().at(0)).toBe("POST /api/echo 400");
    expect(lines().at(-1)).toBe("POST /api/echo 429");
  });

  it("sends the security headers with refused bodies too", async () => {
    const res = await request(makeApp()).post("/api/echo").set("Content-Type", "application/json").send("{broken");
    expect(res.status).toBe(400);
    expect(res.headers["content-security-policy"]).toContain("script-src 'self'");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("LOGGING-003: logs /API/... like /api/..., without the query string and with a bounded length", async () => {
    const app = makeApp();
    await request(app).get("/API/Echo?token=SECRET");
    await request(app).get(`/api/${"x".repeat(3000)}`);
    await request(app).get("/apiary");
    expect(lines()).toEqual(["GET /API/Echo 404", `GET /api/${"x".repeat(195)} 404`]);
  });

  it("LOGGING-002: logs failed health checks only", async () => {
    const app = makeApp();
    await request(app).get("/api/health");
    await request(app).get("/api/health?down=1");
    expect(lines()).toEqual(["GET /api/health 503"]);
  });

  it("LOGGING-001: logs class, code and place of an unhandled error; hides the message in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const res = await request(makeApp()).get("/api/boom").set("X-Forwarded-For", "203.0.113.78");
    expect([res.status, res.body.message]).toEqual([500, "Internal server error"]);
    const [label, meta] = log.error.mock.calls[0];
    expect(label).toBe("GET /api/boom failed");
    expect(meta).toMatchObject({ status: 500, error: "Error", code: "XX000" });
    expect(meta.at).toContain("app.test.ts");
    expect(JSON.stringify(log.error.mock.calls)).not.toContain("SECRET");
  });
});

describe("logFields", () => {
  it("describes anything that can be thrown", () => {
    expect(errorInfo("text SECRET")).toEqual({ error: "string" });
    expect(errorInfo(undefined)).toEqual({ error: "undefined" });
    const cause = Object.assign(new Error("db SECRET"), { code: "22021" });
    const info = errorInfo(new TypeError("outer SECRET\n    at fake (SECRET:1:1", { cause }));
    expect(info).toMatchObject({ error: "TypeError", cause: "22021" });
    expect(JSON.stringify(info)).not.toContain("SECRET");
  });

  it("makes references that are stable but show neither the UID nor the address", () => {
    expect(accountRef("some-uid")).toMatch(/^[0-9a-f]{12}$/);
    expect(accountRef("some-uid")).toBe(accountRef("some-uid"));
    expect(sourceRef("203.0.113.1")).toBe(sourceRef("203.0.113.1"));
    expect(sourceRef("203.0.113.1")).not.toBe(sourceRef("203.0.113.2"));
    expect(sourceRef(undefined)).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe("logger", () => {
  it("writes details to the line and rotates at 10 MB, keeping 5 files", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cpw-log-"));
    vi.stubEnv("LOG_DIR", dir);
    vi.spyOn(process.stdout, "write").mockReturnValue(true);
    try {
      const { default: real } = await vi.importActual<typeof import("../logger")>("../logger");
      const file = real.transports.find((t) => "filename" in t) as any;
      expect([file.maxsize, file.maxFiles, file.tailable]).toEqual([10_000_000, 5, true]);
      real.error("Query failed", { error: "DrizzleQueryError", cause: "57014" });
      await vi.waitFor(() => {
        const text = readFileSync(path.join(dir, "codepatchwork.log"), "utf8");
        expect(text).toContain('[error]: Query failed {"error":"DrizzleQueryError","cause":"57014"}');
      });
      file.maxsize = 2_000;
      for (let i = 0; i < 40; i++) {
        real.info("x".repeat(1_500));
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(readdirSync(dir)).toEqual(expect.arrayContaining(["codepatchwork.log", "codepatchwork1.log"]));
      expect(readdirSync(dir).length).toBeLessThanOrEqual(5);
    } finally {
      vi.restoreAllMocks();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
