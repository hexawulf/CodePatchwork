import express, { type Express, type NextFunction, type Request, type Response, type Router } from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import logger from "../logger";

/** Public path the browser posts CSP violation reports to. */
export const CSP_REPORT_PATH = "/api/csp-report";
/** Reporting API group name, advertised in the Reporting-Endpoints header. */
export const CSP_REPORT_GROUP = "csp-endpoint";

type Directives = Record<string, string[] | null>;

const REPORTING: Directives = {
  reportUri: [CSP_REPORT_PATH],
  reportTo: [CSP_REPORT_GROUP],
};

/**
 * The policy. Scripts come from this origin and from apis.google.com, which the Firebase sign-in
 * popup needs; there is no 'unsafe-inline' and no host where other people can publish files.
 * The popup also needs the project's own auth domain as a frame.
 *
 * In a random sample of page loads Google's script also sends telemetry to
 * apis.google.com/js/gen_204, which redirects to www.google.com. That stays blocked on purpose:
 * sign-in works without it, and the violation reports about it are harmless.
 */
function strictDirectives(authDomain?: string): Directives {
  return {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", "https://apis.google.com"],
    styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
    fontSrc: ["'self'", "https://fonts.gstatic.com"],
    connectSrc: [
      "'self'",
      "https://identitytoolkit.googleapis.com",
      "https://securetoken.googleapis.com",
      "https://www.googleapis.com",
    ],
    frameSrc: [
      "https://accounts.google.com",
      authDomain ? `https://${authDomain}` : "https://*.firebaseapp.com",
    ],
    imgSrc: ["'self'", "data:", "https://*.googleusercontent.com"],
  };
}

/**
 * The policy of 3.2.0 to 3.3.1, kept as a rollback (`CSP_RELAXED=on`). With `allowEval`
 * (`CSP_ALLOW_EVAL=on`) it is the 3.0.1 policy. The key order keeps both byte-for-byte identical.
 */
function relaxedDirectives(authDomain: string | undefined, allowEval: boolean): Directives {
  return {
    defaultSrc: ["'self'"],
    scriptSrc: [
      "'self'",
      "'unsafe-inline'",
      ...(allowEval ? ["'unsafe-eval'"] : []),
      "https://www.gstatic.com",
      "https://apis.google.com",
      "https://*.firebaseio.com",
      "https://*.firebaseapp.com",
    ],
    styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
    fontSrc: ["'self'", "https://fonts.gstatic.com"],
    connectSrc: [
      "'self'",
      "https://identitytoolkit.googleapis.com",
      "https://securetoken.googleapis.com",
      "https://www.googleapis.com",
      "https://*.firebaseio.com",
      "https://*.firebaseapp.com",
    ],
    frameSrc: [
      "https://accounts.google.com",
      "https://*.firebaseapp.com",
      ...(authDomain ? [`https://${authDomain}`] : []),
    ],
    imgSrc: ["'self'", "data:", "https://*.googleusercontent.com"],
  };
}

export interface SecurityHeaderOptions {
  /** Firebase auth domain, the only Firebase host allowed in frame-src. */
  authDomain?: string;
  /** Let the browser report violations to CSP_REPORT_PATH. Default true. */
  reports?: boolean;
  /** Rollback switch (`CSP_RELAXED=on`): enforce the older policy, send the strict one as report-only. */
  relaxed?: boolean;
  /** Rollback switch (`CSP_ALLOW_EVAL=on`): like `relaxed`, plus 'unsafe-eval'. */
  allowEval?: boolean;
}

/** Helmet headers with the enforcing CSP; violations are reported to this server. */
export function installSecurityHeaders(app: Express, options: SecurityHeaderOptions = {}): void {
  const { authDomain, reports = true, allowEval = false } = options;
  const relaxed = options.relaxed === true || allowEval;

  if (reports) {
    app.use((_req, res, next) => {
      res.setHeader("Reporting-Endpoints", `${CSP_REPORT_GROUP}="${CSP_REPORT_PATH}"`);
      next();
    });
  }

  app.use(
    helmet({
      referrerPolicy: { policy: "strict-origin-when-cross-origin" },
      // A page that opens the app loses control of the tab; the app keeps the link to the Google popup.
      crossOriginOpenerPolicy: { policy: relaxed ? "unsafe-none" : "same-origin-allow-popups" },
      crossOriginEmbedderPolicy: false,
      contentSecurityPolicy: {
        directives: relaxed
          ? relaxedDirectives(authDomain, allowEval)
          : { ...strictDirectives(authDomain), ...(reports ? REPORTING : {}) },
      },
    }),
  );

  if (relaxed && reports) {
    app.use(
      helmet.contentSecurityPolicy({
        reportOnly: true,
        directives: {
          ...strictDirectives(authDomain),
          // Ignored (with a console warning) in report-only policies.
          upgradeInsecureRequests: null,
          ...REPORTING,
        },
      }),
    );
  }
}

export interface SanitizedCspReport {
  effectiveDirective?: string;
  violatedDirective?: string;
  blockedUri?: string;
  documentUri?: string;
  sourceFile?: string;
  lineNumber?: number;
  columnNumber?: number;
  disposition?: "enforce" | "report";
}

const MAX_VALUE_LENGTH = 200;
/** A page rarely breaks more than one rule at a time; more entries would only fill the log. */
const MAX_REPORTS_PER_REQUEST = 2;
const KEYWORD = /^[a-z][a-z-]{0,30}$/i;
const DIRECTIVE = /^[a-z][a-z-]{0,39}$/;

function pick(body: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (body[key] !== undefined) return body[key];
  }
  return undefined;
}

/** A URL reduced to origin + path: no credentials, query or fragment. Share ids are masked. */
function sanitizeUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value === "") return undefined;
  if (KEYWORD.test(value)) return value; // "inline", "eval", "self", "wasm-eval", ...
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return url.protocol;
    const path = url.pathname.replace(/\/shared\/[^/]+/, "/shared/:id");
    return `${url.origin}${path}`.slice(0, MAX_VALUE_LENGTH);
  } catch {
    return "[invalid]";
  }
}

/** Violated directives arrive as the whole directive text; keep only the directive name. */
function sanitizeDirective(value: unknown): string | undefined {
  if (typeof value !== "string" || value === "") return undefined;
  const name = value.trim().split(/\s+/)[0];
  return DIRECTIVE.test(name) ? name : "[invalid]";
}

function sanitizeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10_000_000
    ? value
    : undefined;
}

function sanitizeOne(raw: unknown): SanitizedCspReport | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  const disposition = pick(body, "disposition");
  const report: SanitizedCspReport = {
    effectiveDirective: sanitizeDirective(pick(body, "effective-directive", "effectiveDirective")),
    violatedDirective: sanitizeDirective(pick(body, "violated-directive", "violatedDirective")),
    blockedUri: sanitizeUrl(pick(body, "blocked-uri", "blockedURL", "blockedURI")),
    documentUri: sanitizeUrl(pick(body, "document-uri", "documentURL", "documentURI")),
    sourceFile: sanitizeUrl(pick(body, "source-file", "sourceFile")),
    lineNumber: sanitizeNumber(pick(body, "line-number", "lineNumber")),
    columnNumber: sanitizeNumber(pick(body, "column-number", "columnNumber")),
    disposition: disposition === "enforce" || disposition === "report" ? disposition : undefined,
  };
  if (!report.effectiveDirective && !report.violatedDirective && !report.blockedUri) return null;
  return report;
}

/**
 * Turn a report-uri body ({"csp-report": {...}}), a Reporting API body ([{type, body}]) or a
 * plain violation object into whitelisted fields. Everything else in the payload is dropped.
 */
export function sanitizeCspReports(payload: unknown): SanitizedCspReport[] {
  const candidates: unknown[] = [];
  if (Array.isArray(payload)) {
    for (const entry of payload) {
      if (
        typeof entry === "object" &&
        entry !== null &&
        (entry as Record<string, unknown>).type === "csp-violation"
      ) {
        candidates.push((entry as Record<string, unknown>).body);
      }
    }
  } else if (typeof payload === "object" && payload !== null) {
    const legacy = (payload as Record<string, unknown>)["csp-report"];
    candidates.push(legacy !== undefined ? legacy : payload);
  }
  const out = new Map<string, SanitizedCspReport>();
  for (const candidate of candidates) {
    if (out.size === MAX_REPORTS_PER_REQUEST) break;
    const report = sanitizeOne(candidate);
    if (report) out.set(JSON.stringify(report), report);
  }
  return Array.from(out.values());
}

export interface CspReportRouterOptions {
  limit?: number;
  windowMs?: number;
}

/**
 * Receives CSP violation reports. Mount it BEFORE the global JSON parser so the 8 kB limit
 * applies. Logs only the whitelisted fields; never cookies, headers, tokens or query strings.
 */
export function createCspReportRouter(options: CspReportRouterOptions = {}): Router {
  const router = express.Router();
  const limiter = rateLimit({
    windowMs: options.windowMs ?? 60_000,
    limit: options.limit ?? 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { message: "Too many reports" },
  });
  const parser = express.json({
    limit: "8kb",
    type: ["application/csp-report", "application/reports+json", "application/json"],
  });

  router.post("/", limiter, parser, (req: Request, res: Response) => {
    for (const report of sanitizeCspReports(req.body)) {
      logger.warn("csp-violation", report);
    }
    res.status(204).end();
  });

  router.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    res.status(err.status === 413 ? 413 : 400).json({ message: "Invalid report" });
  });

  return router;
}
