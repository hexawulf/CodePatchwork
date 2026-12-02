import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ci = read(".github/workflows/ci.yml");

/** The text of one top-level job in ci.yml. */
function job(name: string): string {
  const start = ci.indexOf(`\n  ${name}:\n`);
  expect(start, `job ${name} exists`).toBeGreaterThan(-1);
  const rest = ci.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

describe("CI secrets scan job", () => {
  const secrets = job("secrets");

  it("scans the full history with a pinned, checksum-verified gitleaks binary", () => {
    expect(secrets).toMatch(/GITLEAKS_VERSION: "?\d+\.\d+\.\d+"?/);
    expect(secrets).toMatch(/GITLEAKS_SHA256: "?[0-9a-f]{64}"?/);
    expect(secrets).toContain("sha256sum -c");
    expect(secrets).toContain("fetch-depth: 0");
    expect(secrets).toMatch(/gitleaks"? git .*--exit-code 1/);
    expect(secrets).toContain("--redact");
  });

  it("does not run unpinned third-party actions or persist credentials", () => {
    expect(secrets).toContain("persist-credentials: false");
    const uses = [...secrets.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
    expect(uses.length).toBeGreaterThan(0);
    for (const ref of uses) expect(ref).toMatch(/@[0-9a-f]{40}$/);
  });

  it("keeps read-only token permissions for the whole workflow", () => {
    expect(ci).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(secrets).not.toContain("contents: write");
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
