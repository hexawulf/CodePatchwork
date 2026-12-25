#!/usr/bin/env node
// Measure first-load JavaScript gzip size on the production build (dist/public/index.html)
// exactly as PROOFS.md defines: sum of gzip -9 over every unique /assets/*.js referenced
// by index.html (entry script + modulepreload links). Fails if total exceeds 215,000 bytes.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const DEFAULT_BUDGET_BYTES = 215_000;
const budgetBytes = Number(process.env.BUNDLE_BUDGET_BYTES ?? DEFAULT_BUDGET_BYTES);
const distPublic = path.resolve(process.cwd(), process.env.DIST_PUBLIC_DIR ?? "dist/public");
const indexPath = path.join(distPublic, "index.html");

if (!existsSync(indexPath)) {
  console.error(`check-bundle-budget: ${indexPath} does not exist (run npm run build first)`);
  process.exit(1);
}

const html = readFileSync(indexPath, "utf8");
const refs = [...new Set([...html.matchAll(/\/assets\/[^"']+\.js/g)].map((m) => m[0]))].sort();

if (refs.length === 0) {
  console.error("check-bundle-budget: no /assets/*.js references found in index.html");
  process.exit(1);
}

let totalGzipBytes = 0;
console.log(`First-load JS assets referenced by ${path.relative(process.cwd(), indexPath)}:`);
for (const ref of refs) {
  const fullPath = path.join(distPublic, ref.replace(/^\//, ""));
  if (!existsSync(fullPath)) {
    console.error(`check-bundle-budget: referenced asset missing: ${fullPath}`);
    process.exit(1);
  }
  // Use gzip -9c directly to match PROOFS.md byte-for-byte
  const gzBytes = execFileSync("gzip", ["-9c", fullPath], { maxBuffer: 20 * 1024 * 1024 }).byteLength;
  totalGzipBytes += gzBytes;
  console.log(`${String(gzBytes).padStart(8)}  ${ref}`);
}

console.log(`TOTAL_GZIP_BYTES=${totalGzipBytes} (budget=${budgetBytes})`);

if (totalGzipBytes > budgetBytes) {
  console.error(
    `check-bundle-budget: FAIL — ${totalGzipBytes} bytes exceeds budget of ${budgetBytes} bytes (+${totalGzipBytes - budgetBytes} B)`,
  );
  process.exit(1);
}

console.log(`check-bundle-budget: PASS (${budgetBytes - totalGzipBytes} bytes headroom)`);
