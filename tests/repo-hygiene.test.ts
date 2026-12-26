import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LEAK_SCRIPT = path.join(REPO_ROOT, "scripts", "check-no-leaks.mjs");
const tempDirs: string[] = [];

function readRel(relPath: string): string {
  return readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("repository metadata, license, and docs hygiene", () => {
  it("ships an MIT LICENSE with the expected copyright holder", () => {
    const licensePath = path.join(REPO_ROOT, "LICENSE");
    expect(existsSync(licensePath), "LICENSE exists").toBe(true);
    const text = readRel("LICENSE");
    expect(text).toContain("MIT License");
    expect(text).toContain("Copyright (c) 2025-2026 Erling Wulf Weinreich (0xWulf)");
  });

  it("declares engines.node >=24.12 in package.json", () => {
    const pkg = JSON.parse(readRel("package.json")) as { engines?: { node?: string } };
    expect(pkg.engines?.node).toBe(">=24.12");
  });

  it("keeps README.md concise (<= 160 lines) and free of stale Node 20 / React 18 / ESLint 9 references", () => {
    const readme = readRel("README.md");
    const lines = readme.split("\n").length;
    expect(lines, `README.md has ${lines} lines (max 160)`).toBeLessThanOrEqual(160);
    expect(readme).not.toMatch(/Node\.js 20\+|React 18|ESLint 9/);
    expect(readme).toContain("docs/DEVELOPMENT.md");
  });

  it("keeps docs/DEVELOPMENT.md with API overview and lean deploy order (build then --omit=dev)", () => {
    const devDocPath = path.join(REPO_ROOT, "docs", "DEVELOPMENT.md");
    expect(existsSync(devDocPath), "docs/DEVELOPMENT.md exists").toBe(true);
    const devDoc = readRel("docs/DEVELOPMENT.md");
    expect(devDoc).toContain("GET /api/health");
    expect(devDoc).toContain("npm run build");
    expect(devDoc).toContain("--omit=dev");
    expect(devDoc.indexOf("npm run build")).toBeLessThan(devDoc.indexOf("--omit=dev"));
  });

  it("updates all four AGENTS.md files off React 18 / ESLint 9 and removes INTEGRATION_TESTS.md", () => {
    for (const file of ["AGENTS.md", "client/AGENTS.md", "server/AGENTS.md", "shared/AGENTS.md"]) {
      const content = readRel(file);
      expect(content, `${file} has no React 18`).not.toContain("React 18");
      expect(content, `${file} has no ESLint 9`).not.toContain("ESLint 9");
    }
    expect(existsSync(path.join(REPO_ROOT, "INTEGRATION_TESTS.md"))).toBe(false);
  });

  it("ships a valid RFC 9116 public/.well-known/security.txt expiring within one year", () => {
    const secTxtPath = path.join(REPO_ROOT, "public", ".well-known", "security.txt");
    expect(existsSync(secTxtPath), "public/.well-known/security.txt exists").toBe(true);
    const content = readRel("public/.well-known/security.txt");
    expect(content).toContain("Contact: mailto:dev@0xwulf.dev");
    const match = content.match(/^Expires:\s*(\S+)$/m);
    expect(match, "Expires field present").not.toBeNull();
    const expiresMs = Date.parse(match![1]);
    const now = Date.now();
    const oneYearMs = 366 * 24 * 60 * 60 * 1000;
    expect(expiresMs).toBeGreaterThan(now);
    expect(expiresMs).toBeLessThanOrEqual(now + oneYearMs);
  });
});

describe("SECRETS-003: .gitignore", () => {
  // Outside a git checkout (a release archive) there is nothing to ask.
  const inGit = existsSync(path.join(REPO_ROOT, ".git"));
  const ignored = (file: string) => {
    try {
      execFileSync("git", ["check-ignore", "-q", "--no-index", file], { cwd: REPO_ROOT, stdio: "pipe" });
      return true;
    } catch {
      return false;
    }
  };

  it("covers the service-account file that the setup guide names, and other secrets", () => {
    const named = readRel(".env.example").match(/^GOOGLE_APPLICATION_CREDENTIALS=\.\/(\S+)$/m)?.[1];
    expect(named).toBe("service-account.json");
    if (!inGit) return;
    for (const file of [named!, "service-account-prod.json", "x-firebase-adminsdk-abc.json", ".env", ".env.production", "db.dump", "tls.key"]) {
      expect(ignored(file), file).toBe(true);
    }
    expect(ignored(".env.example")).toBe(false);
  });

  it("INFRA-005: the dev server denies the same files and keeps Vite's host check", () => {
    const viteDev = readRel("server/viteDev.ts");
    expect(viteDev).toContain('"service-account*.json"');
    expect(viteDev).toContain('"*firebase-adminsdk*.json"');
    expect(viteDev).not.toMatch(/allowedHosts:/);
    // A refused file is a Vite error; it must not stop the server.
    expect(viteDev).not.toContain("process.exit");
    expect(readRel("server/index.ts")).toContain('process.env.NODE_ENV === "development"');
  });
});

describe("scripts/check-no-leaks.mjs", () => {
  it("passes on clean files and catches private IPs, /home paths, personal emails, and env hostnames", () => {
    expect(existsSync(LEAK_SCRIPT), "scripts/check-no-leaks.mjs exists").toBe(true);

    const dir = makeTempDir("cpw-leak-test-");
    mkdirSync(path.join(dir, "dist"), { recursive: true });
    writeFileSync(path.join(dir, "ok.txt"), "Contact dev@0xwulf.dev on 127.0.0.1\n");
    writeFileSync(path.join(dir, "dist", "app.js"), "console.log('clean');\n");

    const passOut = execFileSync(process.execPath, [LEAK_SCRIPT, "--scan-dir", dir], {
      encoding: "utf8",
    });
    expect(passOut).toContain("PASS");

    const cases: Array<{ name: string; content: string; env?: Record<string, string> }> = [
      { name: "private-ip", content: `host = ${"192."}${"168.50.10"}\n` },
      { name: "home-path", content: `dir = ${"/ho"}${"me/alice/project"}\n` },
      { name: "personal-mail", content: `${"owner@"}${"gmail.com"}\n` },
      {
        name: "env-hostname",
        content: "server = internal-box-42.local\n",
        env: { LEAK_GUARD_HOSTNAMES: "internal-box-42" },
      },
    ];

    for (const c of cases) {
      const badDir = makeTempDir(`cpw-leak-${c.name}-`);
      writeFileSync(path.join(badDir, "sample.txt"), c.content);
      let failed = false;
      try {
        execFileSync(process.execPath, [LEAK_SCRIPT, "--scan-dir", badDir], {
          env: { ...process.env, ...(c.env ?? {}) },
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch {
        failed = true;
      }
      expect(failed, `expected leak guard to catch ${c.name}`).toBe(true);
    }
  });
});
