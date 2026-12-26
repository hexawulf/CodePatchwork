#!/usr/bin/env node
// author: 0xWulf
// description: Write a CycloneDX SBOM of the production dependencies and prove that none is missing
// date modified: 2026-12-26
//
// `npm sbom --omit=dev` drops production packages that a dev package also uses (39 of them in 3.3.0,
// among them zod and qs). So npm gets a copy of the lockfile that holds no dev entries at all.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const out = process.argv[2];
if (!out) {
  console.error("Usage: build-sbom.mjs <output-file>");
  process.exit(2);
}
if (!existsSync("package-lock.json")) {
  console.error("build-sbom: package-lock.json not found");
  process.exit(1);
}

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
delete pkg.devDependencies;
delete pkg.overrides; // already applied in the lockfile; may refer to dev packages
lock.packages = Object.fromEntries(Object.entries(lock.packages).filter(([, entry]) => !entry.dev));
delete lock.packages[""].devDependencies;

const nameOf = (location, entry) => entry.name ?? location.slice(location.lastIndexOf("node_modules/") + 13);
const expected = new Set(
  Object.entries(lock.packages)
    .filter(([location]) => location !== "")
    .map(([location, entry]) => `${nameOf(location, entry)}@${entry.version}`),
);

const dir = mkdtempSync(path.join(tmpdir(), "cpw-sbom-"));
let sbom;
try {
  writeFileSync(path.join(dir, "package.json"), JSON.stringify(pkg));
  writeFileSync(path.join(dir, "package-lock.json"), JSON.stringify(lock));
  sbom = execFileSync(
    "npm",
    ["sbom", "--package-lock-only", "--sbom-format=cyclonedx", "--sbom-type=application"],
    { cwd: dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const listed = new Set(
  (JSON.parse(sbom).components ?? []).map((c) => `${c.group ? `${c.group}/` : ""}${c.name}@${c.version}`),
);
const missing = [...expected].filter((id) => !listed.has(id));
if (missing.length > 0) {
  console.error(`build-sbom: ${missing.length} production packages are missing: ${missing.slice(0, 20).join(", ")}`);
  process.exit(1);
}
writeFileSync(out, sbom);
console.log(`build-sbom: PASS (${listed.size} components, all ${expected.size} production packages listed)`);
