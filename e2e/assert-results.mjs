// Fail the E2E run on any failed, flaky, skipped, or missing tests.
// Reads the JSON report written by playwright.config.ts.
//
// Usage: node e2e/assert-results.mjs [local|live|auth]
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPORT =
  process.env.E2E_RESULTS_FILE || path.join(__dirname, "..", "playwright-report", "e2e-results.json");

export const MIN_PASSED = {
  local: 21,
  live: 14,
  auth: 10,
};

export function check(report, mode) {
  const s = report.stats || {};
  const problems = [];
  if ((s.unexpected || 0) > 0) problems.push(`${s.unexpected} failed`);
  if ((s.flaky || 0) > 0) problems.push(`${s.flaky} flaky`);
  if ((s.skipped || 0) > 0) {
    problems.push(`${s.skipped} skipped (a required E2E run must not skip tests)`);
  }
  const min = MIN_PASSED[mode];
  if (typeof min !== "number") {
    problems.push(`unknown mode "${mode}"`);
  } else if ((s.expected || 0) < min) {
    problems.push(`only ${s.expected || 0} passed, expected at least ${min} (${mode})`);
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2] || "local";
  let report;
  try {
    report = JSON.parse(readFileSync(REPORT, "utf8"));
  } catch (err) {
    console.error(`assert-results: cannot read ${REPORT}: ${err.message}`);
    process.exit(1);
  }
  const problems = check(report, mode);
  const s = report.stats || {};
  console.log(
    `assert-results (${mode}): passed=${s.expected ?? 0} skipped=${s.skipped ?? 0} failed=${s.unexpected ?? 0} flaky=${s.flaky ?? 0}`,
  );
  if (problems.length > 0) {
    console.error(`assert-results: FAIL — ${problems.join("; ")}`);
    process.exit(1);
  }
  console.log("assert-results: PASS");
}
