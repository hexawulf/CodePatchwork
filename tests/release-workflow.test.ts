import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const workflow = read(".github/workflows/release.yml");

function job(name: string): string {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  expect(start, `job ${name} exists`).toBeGreaterThan(-1);
  const rest = workflow.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][a-z0-9_-]*:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

describe("release workflow gate and publish contract", () => {
  it("splits release into verify, gate (reusable CI), and publish needing both", () => {
    expect(workflow).toContain('tags: ["v*"]');
    expect(workflow).toMatch(/^permissions:\n {2}contents: read$/m);

    const verify = job("verify");
    const gate = job("gate");
    const publish = job("publish");

    expect(verify).toContain("scripts/verify-release.sh");
    expect(verify).toContain("fetch-depth: 0");
    expect(gate).toContain("uses: ./.github/workflows/ci.yml");
    expect(publish).toMatch(/needs:\s*\[\s*verify\s*,\s*gate\s*\]/);
  });

  it("grants write permissions to publish only", () => {
    const verify = job("verify");
    const gate = job("gate");
    const publish = job("publish");

    expect(verify).not.toMatch(/:\s*write\b/);
    expect(gate).not.toMatch(/:\s*write\b/);
    expect(publish).toContain("contents: write");
    expect(publish).toContain("id-token: write");
    expect(publish).toContain("attestations: write");
  });

  it("builds assets via scripts/build-release-assets.sh without dist and attests them", () => {
    const publish = job("publish");
    expect(publish).toContain("scripts/build-release-assets.sh");
    expect(publish).toContain("actions/attest@1e69f48acb82d1966a394da916b4c1698aa569d6");
    expect(publish).toContain("release/codepatchwork-${{ github.ref_name }}.tar.gz");
    expect(publish).toContain("release/codepatchwork-${{ github.ref_name }}-sbom.cdx.json");
    expect(publish).toContain("gh release create");
    expect(publish).not.toMatch(/(?:tar|zip).*dist|dist.*(?:tar|zip)/i);
    expect(publish).not.toContain("npm run build");
  });

  it("CICD-002 / CICD-003: publishes from the release environment, with a signed tag and without a cache", () => {
    expect(job("publish")).toMatch(/^ {4}environment: release$/m);
    for (const name of ["verify", "publish"]) {
      const text = job(name);
      expect(text, name).toContain("https://github.com/hexawulf.gpg");
      expect(text, name).toContain("package-manager-cache: false");
      expect(text, name).not.toMatch(/^\s+cache:/m);
    }
    expect(read("scripts/verify-release.sh")).toMatch(/RELEASE_KEY_FINGERPRINT:-[0-9A-F]{40}\}/);
  });
});
