import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const VERIFY_SCRIPT = path.join(REPO_ROOT, "scripts", "verify-release.sh");
const BUILD_ASSETS_SCRIPT = path.join(REPO_ROOT, "scripts", "build-release-assets.sh");

const tempDirs: string[] = [];

// Two throwaway signing keys: the release key and somebody else's.
let gnupgHome = "";
let releaseKey = "";
let otherKey = "";

function newKey(name: string): string {
  const env = { ...process.env, GNUPGHOME: gnupgHome };
  const run = (args: string[]) => execFileSync("gpg", ["--batch", ...args], { env, encoding: "utf8", stdio: "pipe" });
  run(["--passphrase", "", "--quick-gen-key", `${name} <${name}@example.test>`, "ed25519", "sign", "never"]);
  return run(["--list-keys", "--with-colons", name]).match(/^fpr:+([0-9A-F]{40}):/m)![1];
}

beforeAll(() => {
  gnupgHome = mkdtempSync(path.join(tmpdir(), "cpw-gpg-"));
  releaseKey = newKey("release");
  otherKey = newKey("other");
});

afterAll(() => {
  execFileSync("gpgconf", ["--homedir", gnupgHome, "--kill", "all"]);
  rmSync(gnupgHome, { recursive: true, force: true });
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GNUPGHOME: gnupgHome },
  }).trim();
}

function signTag(cwd: string, tag: string, key = releaseKey): void {
  git(cwd, ["-c", "gpg.format=openpgp", "tag", "-u", key, "-m", tag, tag]);
}

function setupTempGitRepo(opts: { pkgVersion?: string; changelog?: string } = {}) {
  const base = makeTempDir("cpw-verify-");
  const originDir = path.join(base, "origin.git");
  const workDir = path.join(base, "work");

  git(base, ["init", "--bare", "--initial-branch=main", originDir]);
  git(base, ["clone", originDir, workDir]);
  git(workDir, ["config", "user.name", "Test Operator"]);
  git(workDir, ["config", "user.email", "test@example.test"]);
  git(workDir, ["config", "commit.gpgsign", "false"]);
  git(workDir, ["checkout", "-b", "main"]);

  writeFileSync(
    path.join(workDir, "package.json"),
    JSON.stringify({ name: "codepatchwork", version: opts.pkgVersion ?? "3.2.0" }, null, 2) + "\n",
  );
  writeFileSync(
    path.join(workDir, "CHANGELOG.md"),
    opts.changelog ??
      [
        "# Changelog",
        "",
        "## [3.2.0] — 2026-12-26",
        "",
        "### Added",
        "- Verified release gate.",
        "",
        "## [3.1.1] — 2026-12-06",
        "",
        "- Previous release.",
        "",
      ].join("\n"),
  );

  git(workDir, ["add", "package.json", "CHANGELOG.md"]);
  git(workDir, ["commit", "-m", "chore: initial release fixture"]);
  git(workDir, ["push", "-u", "origin", "main"]);

  return { base, originDir, workDir };
}

function runVerify(cwd: string, tag: string): { ok: boolean; output: string } {
  try {
    const out = execFileSync("bash", [VERIFY_SCRIPT, tag], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GNUPGHOME: gnupgHome, RELEASE_KEY_FINGERPRINT: releaseKey },
    });
    return { ok: true, output: out };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return { ok: false, output: `${e.stdout ?? ""}${e.stderr ?? ""}${e.message ?? ""}` };
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("scripts/verify-release.sh", () => {
  it("passes for a valid vX.Y.Z tag on origin/main matching package.json and non-empty CHANGELOG", () => {
    const { workDir } = setupTempGitRepo();
    signTag(workDir, "v3.2.0");

    const res = runVerify(workDir, "v3.2.0");
    expect(res.ok, res.output).toBe(true);
  });

  it("CICD-002: refuses a tag that the release key did not sign", () => {
    const { workDir } = setupTempGitRepo();
    const refused = (output: RegExp) => {
      const res = runVerify(workDir, "v3.2.0");
      expect(res.ok, res.output).toBe(false);
      expect(res.output).toMatch(output);
      git(workDir, ["tag", "-d", "v3.2.0"]);
    };
    git(workDir, ["tag", "v3.2.0"]); // lightweight
    refused(/not a signed annotated tag/);
    git(workDir, ["-c", "tag.gpgsign=false", "tag", "-a", "-m", "x", "v3.2.0"]); // annotated, not signed
    refused(/no valid signature/);
    signTag(workDir, "v3.2.0", otherKey);
    refused(/no valid signature/);
  });

  it("refuses tags that do not match strict vX.Y.Z format", () => {
    const { workDir } = setupTempGitRepo();
    for (const badTag of ["3.2.0", "v3.2", "v3.2.0-rc1", "release-3.2.0"]) {
      signTag(workDir, badTag);
      const res = runVerify(workDir, badTag);
      expect(res.ok, `expected ${badTag} to fail`).toBe(false);
      expect(res.output).toMatch(/vX\.Y\.Z|tag format/i);
    }
  });

  it("refuses a tag pointing to a commit that is not an ancestor of origin/main", () => {
    const { workDir } = setupTempGitRepo();
    git(workDir, ["checkout", "-b", "unmerged-side"]);
    writeFileSync(path.join(workDir, "side.txt"), "not on main\n");
    git(workDir, ["add", "side.txt"]);
    git(workDir, ["commit", "-m", "feat: unmerged commit"]);
    signTag(workDir, "v3.2.0");

    const res = runVerify(workDir, "v3.2.0");
    expect(res.ok, res.output).toBe(false);
    expect(res.output).toMatch(/origin\/main|ancestor/i);
  });

  it("refuses a tag whose version differs from package.json", () => {
    const { workDir } = setupTempGitRepo({ pkgVersion: "3.1.1" });
    signTag(workDir, "v3.2.0");

    const res = runVerify(workDir, "v3.2.0");
    expect(res.ok, res.output).toBe(false);
    expect(res.output).toMatch(/package\.json/i);
  });

  it("refuses a tag with a missing CHANGELOG section", () => {
    const { workDir } = setupTempGitRepo({
      changelog: "# Changelog\n\n## [3.1.1] — 2026-12-06\n\n- Old release.\n",
    });
    signTag(workDir, "v3.2.0");

    const res = runVerify(workDir, "v3.2.0");
    expect(res.ok, res.output).toBe(false);
    expect(res.output).toMatch(/CHANGELOG/i);
  });

  it("refuses a tag with an empty CHANGELOG section", () => {
    const { workDir } = setupTempGitRepo({
      changelog: [
        "# Changelog",
        "",
        "## [3.2.0] — 2026-12-26",
        "",
        "   ",
        "## [3.1.1] — 2026-12-06",
        "",
        "- Old release.",
        "",
      ].join("\n"),
    });
    signTag(workDir, "v3.2.0");

    const res = runVerify(workDir, "v3.2.0");
    expect(res.ok, res.output).toBe(false);
    expect(res.output).toMatch(/CHANGELOG|empty/i);
  });
});

describe("scripts/build-release-assets.sh", () => {
  it("builds source archive without dist/, CycloneDX SBOM, and valid SHA256SUMS", () => {
    const workDir = makeTempDir("cpw-assets-repo-");
    const outDir = makeTempDir("cpw-assets-out-");
    const label = "v3.1.1-dryrun";

    // Run in an isolated temp git repo so this test passes inside source tarballs (git archive exports) too.
    git(workDir, ["init", "--initial-branch=main"]);
    git(workDir, ["config", "user.name", "Test Operator"]);
    git(workDir, ["config", "user.email", "test@example.test"]);
    git(workDir, ["config", "commit.gpgsign", "false"]);
    for (const f of ["README.md", "CHANGELOG.md", "LICENSE"]) {
      copyFileSync(path.join(REPO_ROOT, f), path.join(workDir, f));
    }
    writeFileSync(
      path.join(workDir, "package.json"),
      JSON.stringify(
        { name: "codepatchwork", version: "3.1.1", dependencies: { shared: "1.0.0" }, devDependencies: { tool: "1.0.0" } },
        null,
        2,
      ) + "\n",
    );
    // "shared" is used by a dev package too; npm marks it as a plain production package.
    const resolved = (name: string) => `https://registry.npmjs.org/${name}/-/${name}-1.0.0.tgz`;
    writeFileSync(
      path.join(workDir, "package-lock.json"),
      JSON.stringify({
        name: "codepatchwork",
        version: "3.1.1",
        lockfileVersion: 3,
        requires: true,
        packages: {
          "": { name: "codepatchwork", version: "3.1.1", dependencies: { shared: "1.0.0" }, devDependencies: { tool: "1.0.0" } },
          "node_modules/shared": { version: "1.0.0", resolved: resolved("shared") },
          "node_modules/tool": { version: "1.0.0", resolved: resolved("tool"), dev: true, dependencies: { shared: "1.0.0" } },
        },
      }),
    );
    git(workDir, ["add", "package.json", "package-lock.json", "README.md", "CHANGELOG.md", "LICENSE"]);
    git(workDir, ["commit", "-m", "chore: fixture for build-release-assets"]);
    // Create an untracked dist/ directory on disk to prove the archive excludes dist/
    mkdirSync(path.join(workDir, "dist"), { recursive: true });
    writeFileSync(path.join(workDir, "dist", "index.js"), "// should never be archived\n");

    execFileSync("bash", [BUILD_ASSETS_SCRIPT, "HEAD", label, outDir], {
      cwd: workDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });

    const tarPath = path.join(outDir, `codepatchwork-${label}.tar.gz`);
    const sbomPath = path.join(outDir, `codepatchwork-${label}-sbom.cdx.json`);
    const sumsPath = path.join(outDir, "SHA256SUMS");

    const sums = readFileSync(sumsPath, "utf8");
    expect(sums).toContain(`codepatchwork-${label}.tar.gz`);
    expect(sums).toContain(`codepatchwork-${label}-sbom.cdx.json`);

    // Checksums must verify cleanly
    execFileSync("sha256sum", ["-c", "SHA256SUMS"], {
      cwd: outDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });

    // SBOM must be valid CycloneDX JSON
    const sbom = JSON.parse(readFileSync(sbomPath, "utf8")) as {
      bomFormat?: string;
      components: { name: string }[];
    };
    expect(sbom.bomFormat).toBe("CycloneDX");
    expect(sbom.components.map((c) => c.name)).toEqual(["shared"]);

    // Tarball must not contain dist/
    const entries = execFileSync("tar", ["-tzf", tarPath], {
      cwd: outDir,
      encoding: "utf8",
    })
      .split("\n")
      .filter(Boolean);
    expect(entries.length).toBeGreaterThanOrEqual(4);
    for (const entry of entries) {
      expect(entry).not.toMatch(/^[^/]+\/dist(\/|$)/);
    }
  });
});

describe("scripts/build-sbom.mjs", () => {
  it("CICD-001: lists every production package of this repository and no dev package", () => {
    const out = path.join(makeTempDir("cpw-sbom-"), "sbom.json");
    execFileSync(process.execPath, [path.join(REPO_ROOT, "scripts", "build-sbom.mjs"), out], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: "pipe",
    });
    const names = (JSON.parse(readFileSync(out, "utf8")) as { components: { name: string }[] }).components.map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(["zod", "qs", "express", "firebase-admin"]));
    expect(names).not.toContain("vitest");
  });
});
