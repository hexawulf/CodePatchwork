import { generateKeyPairSync } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { build as esbuild } from "esbuild";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CHECK_BUNDLE_SCRIPT = path.join(REPO_ROOT, "scripts", "check-prod-bundle.mjs");

let buildDir = "";
let bundledServer = "";
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeDummyServiceAccount(dir: string): string {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const saPath = path.join(dir, "dummy-sa.json");
  writeFileSync(
    saPath,
    JSON.stringify({
      type: "service_account",
      project_id: "codepatchwork-ci",
      private_key_id: "test-key-id",
      private_key: pem,
      client_email: "test@example.test",
      client_id: "000000000000000000000",
    }),
  );
  return saPath;
}

function makeUnsignedToken(uid: string, projectId = "codepatchwork-ci"): string {
  const b64u = (v: unknown) => Buffer.from(JSON.stringify(v), "utf8").toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "none", typ: "JWT" };
  const payload = {
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    sub: uid,
    user_id: uid,
    uid,
    auth_time: now,
    iat: now,
    exp: now + 3600,
    email: `${uid}@example.test`,
    name: uid,
    firebase: {},
  };
  return `${b64u(header)}.${b64u(payload)}.`;
}

beforeAll(async () => {
  buildDir = mkdtempSync(path.join(tmpdir(), "cpw-sec-server-"));
  bundledServer = path.join(buildDir, "index.js");
  symlinkSync(path.join(REPO_ROOT, "node_modules"), path.join(buildDir, "node_modules"));
  // Minimal public/index.html so serveStatic does not fail if the server gets that far
  mkdirSync(path.join(buildDir, "public", "assets"), { recursive: true });
  writeFileSync(path.join(buildDir, "public", "index.html"), "<!doctype html><html><body></body></html>");
  await esbuild({
    entryPoints: [path.join(REPO_ROOT, "server", "index.ts")],
    platform: "node",
    packages: "external",
    bundle: true,
    format: "esm",
    outfile: bundledServer,
  });
});

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

afterAll(() => {
  if (buildDir) rmSync(buildDir, { recursive: true, force: true });
});

describe("E2E auth security guards", () => {
  it("refuses to start in NODE_ENV=production when FIREBASE_AUTH_EMULATOR_HOST is set", async () => {
    const dir = makeTempDir("cpw-emul-guard-");
    const saPath = makeDummyServiceAccount(dir);
    const logsDir = path.join(dir, "logs");

    const result = await new Promise<{ code: number | null; output: string }>((resolve) => {
      const child = spawn(process.execPath, [bundledServer], {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          NODE_ENV: "production",
          HOST: "127.0.0.1",
          PORT: "13119",
          LOG_DIR: logsDir,
          GOOGLE_APPLICATION_CREDENTIALS: saPath,
          FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:39923",
          DATABASE_URL: "postgresql://invalid:invalid@127.0.0.1:1/none",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });

      let output = "";
      child.stdout.on("data", (d) => (output += String(d)));
      child.stderr.on("data", (d) => (output += String(d)));

      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        resolve({ code: null, output: `${output}\n[TIMEOUT: server stayed running!]` });
      }, 4000);

      child.on("exit", (code) => {
        clearTimeout(timer);
        resolve({ code, output });
      });
    });

    expect(result.code, `expected non-zero exit, got ${result.code}\n${result.output}`).not.toBe(0);
    expect(result.code, `server must exit immediately, not time out\n${result.output}`).not.toBeNull();
    expect(result.output).toMatch(/FIREBASE_AUTH_EMULATOR_HOST/);
  });

  it("rejects unsigned tokens with 401 when FIREBASE_AUTH_EMULATOR_HOST is not set", async () => {
    const dir = makeTempDir("cpw-no-emul-");
    const port = 13121;
    const env = { ...process.env };
    delete env.FIREBASE_AUTH_EMULATOR_HOST;
    delete env.GOOGLE_APPLICATION_CREDENTIALS;

    const child = spawn(process.execPath, [bundledServer], {
      cwd: REPO_ROOT,
      env: {
        ...env,
        NODE_ENV: "test",
        HOST: "127.0.0.1",
        PORT: String(port),
        LOG_DIR: path.join(dir, "logs"),
        VITE_FIREBASE_PROJECT_ID: "codepatchwork-ci",
        DATABASE_URL: "postgresql://invalid:invalid@127.0.0.1:1/none",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    try {
      let ready = false;
      for (let i = 0; i < 40; i++) {
        try {
          const r = await fetch(`http://127.0.0.1:${port}/api/test`);
          if (r.ok) {
            ready = true;
            break;
          }
        } catch {
          // wait
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(ready, "test server started on /api/test").toBe(true);

      const unsignedToken = makeUnsignedToken("alice");
      const authRes = await fetch(`http://127.0.0.1:${port}/api/auth/user`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: unsignedToken }),
      });
      expect(authRes.status).toBe(401);

      const snippetsRes = await fetch(`http://127.0.0.1:${port}/api/snippets`, {
        headers: { Authorization: `Bearer ${unsignedToken}` },
      });
      expect(snippetsRes.status).toBe(401);
    } finally {
      child.kill("SIGTERM");
      await new Promise((r) => child.once("exit", r));
    }
  });

  it("gates E2E Firebase aliases in vite.config.ts strictly behind mode === 'e2e'", () => {
    const viteCfg = readFileSync(path.join(REPO_ROOT, "vite.config.ts"), "utf8");
    expect(viteCfg).toContain('mode === "e2e"');
    expect(viteCfg).toContain("isE2e ?");
  });

  it("scripts/check-prod-bundle.mjs passes clean dist/ and fails when e2eAuth leaks in", () => {
    const cleanRoot = makeTempDir("cpw-clean-dist-");
    mkdirSync(path.join(cleanRoot, "dist", "public", "assets"), { recursive: true });
    writeFileSync(path.join(cleanRoot, "dist", "public", "assets", "app.js"), "console.log('ok');");

    const okOut = execFileSync(process.execPath, [CHECK_BUNDLE_SCRIPT], {
      cwd: cleanRoot,
      encoding: "utf8",
    });
    expect(okOut).toContain("PASS");

    writeFileSync(
      path.join(cleanRoot, "dist", "public", "assets", "leaked.js"),
      "const q = new URLSearchParams(location.search).get('e2eAuth');",
    );
    expect(() =>
      execFileSync(process.execPath, [CHECK_BUNDLE_SCRIPT], {
        cwd: cleanRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }),
    ).toThrow();
  });
});
