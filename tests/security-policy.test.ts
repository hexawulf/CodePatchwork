import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("SECURITY.md supported versions", () => {
  const pkg = JSON.parse(read("package.json")) as { version: string };
  const major = pkg.version.split(".")[0];
  const policy = read("SECURITY.md");

  it("lists the current major version as supported", () => {
    expect(policy).toMatch(new RegExp(`\\|\\s*\`${major}\\.x\`\\s*\\|\\s*Yes\\s*\\|`));
  });

  it("lists every older major as unsupported", () => {
    const rows = [...policy.matchAll(/\|\s*`(\d+)\.x`\s*\|\s*(Yes|No)\s*\|/g)];
    expect(rows.length).toBeGreaterThan(0);
    for (const [, rowMajor, supported] of rows) {
      if (rowMajor !== major) expect(supported, `${rowMajor}.x`).toBe("No");
    }
  });

  it("names a private reporting channel", () => {
    expect(policy).toContain("GitHub Security Advisories");
    expect(policy).toContain("dev@0xwulf.dev");
  });
});
