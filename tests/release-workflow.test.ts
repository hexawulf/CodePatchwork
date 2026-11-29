import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");

describe("release workflow asset contract", () => {
  it("publishes a source archive, CycloneDX SBOM, and checksums without a dist archive", () => {
    expect(workflow).toContain('tags: ["v*"]');
    expect(workflow).toContain("git archive --format=tar.gz");
    expect(workflow).toContain("npm sbom --omit=dev --sbom-format=cyclonedx");
    expect(workflow).toContain("sha256sum");
    expect(workflow).toContain("release/codepatchwork-${RELEASE_TAG}.tar.gz");
    expect(workflow).toContain("release/codepatchwork-${RELEASE_TAG}-sbom.cdx.json");
    expect(workflow).toContain("release/SHA256SUMS");
    expect(workflow).not.toMatch(/(?:tar|zip).*dist|dist.*(?:tar|zip)/i);
    expect(workflow).not.toContain("npm run build");
  });

  it("attests the source archive and SBOM with the release permissions", () => {
    expect(workflow).toContain("contents: write");
    expect(workflow).toContain("id-token: write");
    expect(workflow).toContain("attestations: write");
    expect(workflow).toContain("actions/attest@1e69f48acb82d1966a394da916b4c1698aa569d6");
    expect(workflow).toContain("persist-credentials: false");
    expect(workflow).toContain("release/codepatchwork-${{ github.ref_name }}.tar.gz");
    expect(workflow).toContain("release/codepatchwork-${{ github.ref_name }}-sbom.cdx.json");
  });

  it("checks the tag version and extracts notes from the matching changelog section", () => {
    expect(workflow).toContain('test "$(node -p \'require("./package.json").version\')" = "$version"');
    expect(workflow).toContain('heading="## [$version]"');
    expect(workflow).toContain("gh release create");
  });
});
