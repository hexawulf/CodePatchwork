import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ci = read(".github/workflows/ci.yml");
const release = read(".github/workflows/release.yml");

/** The text of one top-level job in a workflow file. */
function job(workflow: string, name: string): string {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  expect(start, `job ${name} exists`).toBeGreaterThan(-1);
  const rest = workflow.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][a-z0-9_-]*:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

/** Collect every `uses:` reference in a workflow file. */
function allUses(workflow: string): string[] {
  return [...workflow.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map((m) => m[1]);
}

/** Verify every actions/checkout block sets `persist-credentials: false`. */
function assertCheckoutsDoNotPersistCredentials(workflow: string, label: string): void {
  const matches = [...workflow.matchAll(/uses:\s*actions\/checkout@\S+/g)];
  expect(matches.length, `${label} has checkout steps`).toBeGreaterThan(0);
  for (const match of matches) {
    const idx = match.index ?? 0;
    const after = workflow.slice(idx, idx + 260);
    const nextStep = after.slice(1).search(/\n\s+-\s+(?:name|uses|run):/);
    const block = nextStep === -1 ? after : after.slice(0, nextStep + 1);
    expect(block, `${label} checkout at offset ${idx}`).toContain("persist-credentials: false");
  }
}

describe("CI workflow triggers, jobs, and supply-chain pins", () => {
  it("supports push, pull_request, and workflow_call", () => {
    expect(ci).toMatch(/^\s{2}workflow_call:/m);
    expect(ci).toMatch(/^\s{2}push:/m);
    expect(ci).toMatch(/^\s{2}pull_request:/m);
  });

  it("preserves existing job names required by branch protection and adds release dry run", () => {
    expect(ci).toContain("name: Lint, Typecheck, Unit & Integration Tests");
    expect(ci).toContain("name: Secrets scan (gitleaks)");
    expect(ci).toContain("name: E2E Smoke Tests (Playwright Chromium)");
    expect(ci).toContain("name: Release dry run & production install");
  });

  it("pins every external uses: reference across ci.yml and release.yml to a 40-char SHA", () => {
    for (const [label, wf] of [
      ["ci.yml", ci],
      ["release.yml", release],
    ] as const) {
      const refs = allUses(wf);
      expect(refs.length, `${label} has uses: entries`).toBeGreaterThan(0);
      for (const ref of refs) {
        if (ref.startsWith("./.github/workflows/")) continue;
        expect(ref, `${label} ref ${ref}`).toMatch(/@[0-9a-f]{40}$/);
      }
    }
  });

  it("sets persist-credentials: false on every checkout step in both workflows", () => {
    assertCheckoutsDoNotPersistCredentials(ci, "ci.yml");
    assertCheckoutsDoNotPersistCredentials(release, "release.yml");
  });

  it("keeps read-only token permissions for the whole CI workflow", () => {
    expect(ci).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(ci).not.toMatch(/:\s*write\b/);
  });

  it("runs npm audit, scripts/build-release-assets.sh, and prod-install-smoke.sh in Release dry run & production install", () => {
    const dryRun = job(ci, "release-dry-run");
    expect(dryRun).toContain("name: Release dry run & production install");
    expect(dryRun).toContain("npm audit --omit=dev");
    expect(dryRun).toContain("scripts/build-release-assets.sh");
    expect(dryRun).toContain("scripts/prod-install-smoke.sh");
  });
});

describe("dependency install and update policy", () => {
  it("DEPS-002: never runs dependency install scripts, in the workflows or in the documented build", () => {
    for (const file of [".github/workflows/ci.yml", ".github/workflows/release.yml", "README.md", "docs/DEVELOPMENT.md"]) {
      const installs = read(file).split("\n").filter((line) => /^\s*(run: )?npm ci\b/.test(line));
      expect(installs.length, file).toBeGreaterThan(0);
      for (const line of installs) expect(line, file).toContain("--ignore-scripts");
    }
  });

  it("DEPS-001: Dependabot waits a week in every ecosystem", () => {
    const config = read(".github/dependabot.yml");
    const count = (re: RegExp) => [...config.matchAll(re)].length;
    expect(count(/^ {4}cooldown:\n {6}default-days: 7$/gm)).toBe(count(/package-ecosystem:/g));
  });
});

describe("CI secrets scan job", () => {
  const secrets = job(ci, "secrets");

  it("scans the full history with a pinned, checksum-verified gitleaks binary", () => {
    expect(secrets).toMatch(/GITLEAKS_VERSION: "?\d+\.\d+\.\d+"?/);
    expect(secrets).toMatch(/GITLEAKS_SHA256: "?[0-9a-f]{64}"?/);
    expect(secrets).toContain("sha256sum -c");
    expect(secrets).toContain("fetch-depth: 0");
    expect(secrets).toMatch(/gitleaks"? git .*--exit-code 1/);
    expect(secrets).toContain("--redact");
  });
});

describe(".gitleaksignore", () => {
  const lines = read(".gitleaksignore")
    .split("\n")
    .filter((l) => l.trim() !== "" && !l.startsWith("#"));

  it("only holds fingerprints in commit:file:rule:line form", () => {
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toMatch(/^[0-9a-f]{40}:[\w./-]+:[\w-]+:\d+$/);
  });

  it("only allows findings from commits that already exist (no blanket rules)", () => {
    for (const line of lines) expect(line).not.toMatch(/^\*|:\*/);
  });
});
