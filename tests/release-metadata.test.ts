import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseReleaseDate } from "../shared/releaseInfo";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const { version } = JSON.parse(read("package.json")) as { version: string };

describe("release metadata stays in step with package.json", () => {
  it("has a CHANGELOG section for the current version", () => {
    expect(read("CHANGELOG.md")).toMatch(new RegExp(`^## \\[${version.replace(/\./g, "\\.")}\\]`, "m"));
  });

  it("shows the current version in the README badge and release history", () => {
    const readme = read("README.md");
    expect(readme).toContain(`version-${version}-`);
    expect(readme).toContain(`[${version} —`);
  });

  it("takes the About modal version from the build, not from a hard-coded string", () => {
    const about = read("client/src/components/AboutModal.tsx");
    expect(about).toContain("__APP_VERSION__");
    expect(about).not.toMatch(/v\d+\.\d+\.\d+/);
    expect(about).not.toMatch(/Released [A-Z][a-z]+ \d{1,2}, \d{4}/);
  });

  it("defines both build constants from package.json and the CHANGELOG", () => {
    const config = read("vite.config.ts");
    expect(config).toContain("__APP_VERSION__");
    expect(config).toContain("__APP_RELEASE_DATE__");
    expect(config).toContain("parseReleaseDate");
  });
});

describe("parseReleaseDate", () => {
  const log = [
    "# Changelog",
    "## [Unreleased]",
    "- x",
    "## [3.1.0] — 2026-12-03",
    "## [3.0.1] - 2026-11-30",
  ].join("\n");

  it("reads the date of an em-dash heading", () => {
    expect(parseReleaseDate(log, "3.1.0")).toBe("2026-12-03");
  });

  it("reads the date of a hyphen heading", () => {
    expect(parseReleaseDate(log, "3.0.1")).toBe("2026-11-30");
  });

  it("returns null for a version without a dated section", () => {
    expect(parseReleaseDate(log, "9.9.9")).toBeNull();
    expect(parseReleaseDate("## [3.2.0]\n", "3.2.0")).toBeNull();
  });

  it("does not treat a version as a prefix of another one", () => {
    expect(parseReleaseDate("## [3.1.10] — 2026-01-01\n", "3.1.1")).toBeNull();
  });
});
