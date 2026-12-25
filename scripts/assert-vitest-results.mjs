#!/usr/bin/env node
// Fail a Vitest run if any test failed, was skipped/pending/todo, or fewer tests passed than expected.
// Usage: node scripts/assert-vitest-results.mjs <json-report-path> [min-passed]
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function checkVitestReport(report, minPassed = 175) {
  const problems = [];
  const passed = report.numPassedTests ?? 0;
  const failed = report.numFailedTests ?? 0;
  const pending = report.numPendingTests ?? 0;
  const todo = report.numTodoTests ?? 0;
  const failedSuites = report.numFailedTestSuites ?? 0;

  if (failed > 0 || failedSuites > 0) {
    problems.push(`${failed} failed tests (${failedSuites} failed suites)`);
  }
  if (pending > 0) {
    problems.push(`${pending} skipped/pending tests (required Vitest runs must not skip tests)`);
  }
  if (todo > 0) {
    problems.push(`${todo} todo tests`);
  }
  if (passed < minPassed) {
    problems.push(`only ${passed} passed, expected at least ${minPassed}`);
  }
  return { problems, passed, failed, pending, todo };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const reportPath = process.argv[2];
  const minPassed = Number(process.argv[3] ?? 175);
  if (!reportPath) {
    console.error("Usage: node scripts/assert-vitest-results.mjs <json-report-path> [min-passed]");
    process.exit(2);
  }
  let report;
  try {
    report = JSON.parse(readFileSync(reportPath, "utf8"));
  } catch (err) {
    console.error(`assert-vitest-results: cannot read ${reportPath}: ${err.message}`);
    process.exit(1);
  }
  const { problems, passed, failed, pending, todo } = checkVitestReport(report, minPassed);
  console.log(
    `assert-vitest-results: passed=${passed} failed=${failed} skipped=${pending} todo=${todo} (min=${minPassed})`,
  );
  if (problems.length > 0) {
    console.error(`assert-vitest-results: FAIL — ${problems.join("; ")}`);
    process.exit(1);
  }
  console.log("assert-vitest-results: PASS");
}
