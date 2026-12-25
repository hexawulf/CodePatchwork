import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { build as esbuild } from "esbuild";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function readRel(relPath: string): string {
  return readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

function findStaticDevImports(bundleText: string): string[] {
  const staticImports = [
    ...bundleText.matchAll(/^\s*import\s+[^\n]*from\s+["']([^"']+)["']/gm),
  ].map((m) => m[1]);
  return staticImports.filter((specifier) => /^(?:vite|@vitejs\/)/.test(specifier));
}

describe("production server bundle has no dev-only static imports", () => {
  it("keeps vite dev middleware isolated in server/viteDev.ts without static vite imports", () => {
    const viteDevPath = path.join(REPO_ROOT, "server", "viteDev.ts");
    expect(existsSync(viteDevPath), "server/viteDev.ts exists").toBe(true);
    const viteDev = readRel("server/viteDev.ts");
    expect(viteDev).not.toMatch(/^\s*import\s+.*from\s+["'](?:vite|@vitejs\/|\.\.\/vite\.config)/m);
    expect(viteDev).toContain('await import("vite")');
    expect(viteDev).toContain("loadConfigFromFile");
  });

  it("keeps production static serving in server/static.ts free of vite imports", () => {
    const staticPath = path.join(REPO_ROOT, "server", "static.ts");
    expect(existsSync(staticPath), "server/static.ts exists").toBe(true);
    const staticMod = readRel("server/static.ts");
    expect(staticMod).not.toMatch(/from\s+["'](?:vite|@vitejs\/|\.\.\/vite\.config)/);
    expect(staticMod).not.toContain('import("vite")');
  });

  it("bundles server/index.ts with production esbuild flags without static vite or @vitejs/* imports", async () => {
    const result = await esbuild({
      entryPoints: [path.join(REPO_ROOT, "server", "index.ts")],
      platform: "node",
      packages: "external",
      bundle: true,
      format: "esm",
      write: false,
    });
    expect(result.outputFiles).toHaveLength(1);
    const bundle = result.outputFiles[0].text;
    expect(findStaticDevImports(bundle)).toEqual([]);
  });
});
