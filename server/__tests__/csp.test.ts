import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const log = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }));
vi.mock("../logger", () => ({ default: log }));

import {
  CSP_REPORT_PATH,
  createCspReportRouter,
  installSecurityHeaders,
  sanitizeCspReports,
} from "../middleware/csp";

// The enforcing policy exactly as production sent it in 3.0.1 (rollback target with CSP_ALLOW_EVAL=on).
const ENFORCING_3_0_1 =
  "default-src 'self';base-uri 'self';font-src 'self' https://fonts.gstatic.com;form-action 'self';" +
  "frame-ancestors 'self';img-src 'self' data: https://*.googleusercontent.com;object-src 'none';" +
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.gstatic.com https://apis.google.com " +
  "https://*.firebaseio.com https://*.firebaseapp.com;script-src-attr 'none';" +
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;upgrade-insecure-requests;" +
  "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com " +
  "https://www.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com;" +
  "frame-src https://accounts.google.com https://*.firebaseapp.com";

// The stricter 3.2.0 enforcing policy: drops 'unsafe-eval' from script-src, everything else identical.
const ENFORCING_3_2_0 = ENFORCING_3_0_1.replace(" 'unsafe-eval'", "");

function headerApp(opts: { authDomain?: string; reportOnly?: boolean; allowEval?: boolean } = {}) {
  const app = express();
  installSecurityHeaders(app, opts);
  app.get("/", (_req, res) => res.send("ok"));
  return app;
}

function reportApp(limit = 100) {
  const app = express();
  app.use(CSP_REPORT_PATH, createCspReportRouter({ limit, windowMs: 60_000 }));
  app.use((_req, res) => res.status(404).json({ message: "Not found" }));
  return app;
}

describe("CSP headers", () => {
  it("drops 'unsafe-eval' from the enforcing policy by default while keeping all other directives identical", async () => {
    const res = await request(headerApp()).get("/");
    expect(res.headers["content-security-policy"]).toBe(ENFORCING_3_2_0);
    expect(res.headers["content-security-policy"]).not.toContain("unsafe-eval");
    expect(res.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(res.headers["cross-origin-opener-policy"]).toBe("unsafe-none");
  });

  it("restores the exact 3.0.1 enforcing policy when allowEval is true (CSP_ALLOW_EVAL=on rollback)", async () => {
    const res = await request(headerApp({ allowEval: true })).get("/");
    expect(res.headers["content-security-policy"]).toBe(ENFORCING_3_0_1);
  });

  it("adds the configured auth domain to frame-src only", async () => {
    const res = await request(headerApp({ authDomain: "demo-project.firebaseapp.com" })).get("/");
    expect(res.headers["content-security-policy"]).toBe(
      `${ENFORCING_3_2_0} https://demo-project.firebaseapp.com`,
    );
  });

  it("sends a report-only policy that also drops 'unsafe-inline' and https://*.firebaseio.com from script-src", async () => {
    const res = await request(headerApp()).get("/");
    const ro = res.headers["content-security-policy-report-only"];
    expect(ro).toBeTruthy();
    expect(ro).not.toContain("unsafe-eval");
    expect(ro).toContain(
      "script-src 'self' https://www.gstatic.com https://apis.google.com https://*.firebaseapp.com;",
    );
    expect(ro).toContain(`report-uri ${CSP_REPORT_PATH}`);
    expect(ro).toContain("report-to csp-endpoint");
    // report-only ignores upgrade-insecure-requests and warns in the console
    expect(ro).not.toContain("upgrade-insecure-requests");
    // style-src still keeps 'unsafe-inline' and connect-src still keeps https://*.firebaseio.com
    expect(ro).toContain("style-src 'self' 'unsafe-inline' https://fonts.googleapis.com");
    expect(ro).toContain("https://*.firebaseio.com");
    // every other directive must match ENFORCING_3_2_0 identically
    const normalize = (policy: string) =>
      policy
        .split(";")
        .filter((d) => !/^(upgrade-insecure-requests|report-uri|report-to)/.test(d))
        .map((d) =>
          d.startsWith("script-src ")
            ? d.replace(" 'unsafe-inline'", "").replace(" https://*.firebaseio.com", "")
            : d,
        )
        .join(";");
    expect(normalize(ro)).toBe(normalize(ENFORCING_3_2_0));
    expect(res.headers["reporting-endpoints"]).toBe(`csp-endpoint="${CSP_REPORT_PATH}"`);
  });

  it("omits the report-only policy when disabled", async () => {
    const res = await request(headerApp({ reportOnly: false })).get("/");
    expect(res.headers["content-security-policy"]).toBe(ENFORCING_3_2_0);
    expect(res.headers["content-security-policy-report-only"]).toBeUndefined();
    expect(res.headers["reporting-endpoints"]).toBeUndefined();
  });
});

describe("sanitizeCspReports", () => {
  it("keeps only whitelisted fields from a legacy report-uri body", () => {
    const [r] = sanitizeCspReports({
      "csp-report": {
        "document-uri": "https://codepatchwork.com/?token=abc#frag",
        "violated-directive": "script-src-elem 'self' https://x.example",
        "effective-directive": "script-src-elem",
        "blocked-uri": "https://apis.google.com/_/scs/x.js?key=SECRET&u=1",
        "source-file": "https://codepatchwork.com/assets/vendor-firebase-abc.js?v=2",
        "line-number": 12,
        "column-number": 34,
        disposition: "report",
        "original-policy": "default-src 'self'",
        referrer: "https://evil.example/?secret=1",
        "script-sample": "const token = 'abc'",
        cookie: "sid=1",
      },
    });
    expect(r).toEqual({
      effectiveDirective: "script-src-elem",
      violatedDirective: "script-src-elem",
      blockedUri: "https://apis.google.com/_/scs/x.js",
      documentUri: "https://codepatchwork.com/",
      sourceFile: "https://codepatchwork.com/assets/vendor-firebase-abc.js",
      lineNumber: 12,
      columnNumber: 34,
      disposition: "report",
    });
  });

  it("reads the Reporting API array format", () => {
    const out = sanitizeCspReports([
      {
        type: "csp-violation",
        url: "https://codepatchwork.com/",
        body: {
          documentURL: "https://codepatchwork.com/shared/AbCdEf123456?x=1",
          effectiveDirective: "script-src",
          blockedURL: "eval",
          sourceFile: "https://apis.google.com/js/api.js",
          lineNumber: 5,
          columnNumber: 9,
          disposition: "report",
        },
      },
      { type: "deprecation", body: { id: "x" } },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      effectiveDirective: "script-src",
      blockedUri: "eval",
      documentUri: "https://codepatchwork.com/shared/:id",
      sourceFile: "https://apis.google.com/js/api.js",
      lineNumber: 5,
    });
  });

  it("never keeps data: payloads, credentials or oversized values", () => {
    const [r] = sanitizeCspReports({
      "csp-report": {
        "effective-directive": "img-src",
        "blocked-uri": "data:image/png;base64,AAAA" + "A".repeat(500),
        "source-file": "https://user:pw@codepatchwork.com/a.js",
      },
    });
    expect(r.blockedUri).toBe("data:");
    expect(r.sourceFile).toBe("https://codepatchwork.com/a.js");
    const [long] = sanitizeCspReports({
      "csp-report": { "effective-directive": "x".repeat(300), "blocked-uri": "https://a.example/" + "p".repeat(500) },
    });
    expect(long.effectiveDirective).toBe("[invalid]");
    expect((long.blockedUri ?? "").length).toBeLessThanOrEqual(200);
  });

  it("returns nothing for junk and caps the batch size", () => {
    expect(sanitizeCspReports(null)).toEqual([]);
    expect(sanitizeCspReports("x")).toEqual([]);
    expect(sanitizeCspReports({})).toEqual([]);
    const many = Array.from({ length: 50 }, () => ({
      type: "csp-violation",
      body: { effectiveDirective: "script-src", blockedURL: "eval" },
    }));
    expect(sanitizeCspReports(many)).toHaveLength(10);
  });
});

describe(`POST ${CSP_REPORT_PATH}`, () => {
  beforeEach(() => {
    log.warn.mockClear();
  });

  it("accepts application/csp-report and logs only the violation fields", async () => {
    const res = await request(reportApp())
      .post(CSP_REPORT_PATH)
      .set("Content-Type", "application/csp-report")
      .set("Cookie", "session=SECRET-COOKIE")
      .set("Authorization", "Bearer SECRET-TOKEN")
      .send(
        JSON.stringify({
          "csp-report": {
            "effective-directive": "script-src",
            "blocked-uri": "eval",
            "document-uri": "https://codepatchwork.com/?token=SECRET-QUERY",
            "source-file": "https://apis.google.com/js/api.js",
            "line-number": 3,
          },
        }),
      );
    expect(res.status).toBe(204);
    expect(log.warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(log.warn.mock.calls);
    expect(logged).toContain("csp-violation");
    expect(logged).toContain("script-src");
    expect(logged).not.toContain("SECRET");
  });

  it("accepts application/reports+json and application/json", async () => {
    const body = [{ type: "csp-violation", body: { effectiveDirective: "connect-src", blockedURL: "https://x.example/p?q=1" } }];
    const a = await request(reportApp())
      .post(CSP_REPORT_PATH)
      .set("Content-Type", "application/reports+json")
      .send(JSON.stringify(body));
    const b = await request(reportApp()).post(CSP_REPORT_PATH).send(body);
    expect(a.status).toBe(204);
    expect(b.status).toBe(204);
    expect(log.warn).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain("q=1");
  });

  it("rejects bodies above 8 kB without logging", async () => {
    const res = await request(reportApp())
      .post(CSP_REPORT_PATH)
      .set("Content-Type", "application/csp-report")
      .send(JSON.stringify({ "csp-report": { "blocked-uri": "x".repeat(20_000) } }));
    expect(res.status).toBe(413);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("answers malformed JSON with 400 and logs nothing", async () => {
    const res = await request(reportApp())
      .post(CSP_REPORT_PATH)
      .set("Content-Type", "application/csp-report")
      .send("{not json");
    expect(res.status).toBe(400);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("answers 204 for valid JSON that holds no report and logs nothing", async () => {
    const res = await request(reportApp()).post(CSP_REPORT_PATH).send({ hello: "world" });
    expect(res.status).toBe(204);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("is rate limited", async () => {
    const app = reportApp(2);
    const post = () =>
      request(app)
        .post(CSP_REPORT_PATH)
        .send({ "csp-report": { "effective-directive": "script-src", "blocked-uri": "eval" } });
    expect((await post()).status).toBe(204);
    expect((await post()).status).toBe(204);
    expect((await post()).status).toBe(429);
  });

  it("does not answer GET", async () => {
    const res = await request(reportApp()).get(CSP_REPORT_PATH);
    expect(res.status).toBe(404);
  });
});
