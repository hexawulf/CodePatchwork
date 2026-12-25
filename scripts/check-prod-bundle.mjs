#!/usr/bin/env node
// Fail the build if the production dist/ directory contains E2E auth stub markers.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const distDir = path.resolve(process.cwd(), "dist");
if (!existsSync(distDir)) {
  console.error("check-prod-bundle: dist/ does not exist (run npm run build first)");
  process.exit(1);
}

const FORBIDDEN = ["e2eAuth", "e2ePendingSignInUser", "e2e/stubs", "auth-lookup-stub"];
const hits = [];

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (/\.(?:js|mjs|cjs|html|css|map)$/.test(entry.name)) {
      const content = readFileSync(full, "utf8");
      for (const token of FORBIDDEN) {
        if (content.includes(token)) {
          hits.push(`${path.relative(process.cwd(), full)} contains "${token}"`);
        }
      }
    }
  }
}

walk(distDir);

if (hits.length > 0) {
  console.error("check-prod-bundle: FAIL — E2E stub markers found in production dist/:");
  for (const hit of hits) console.error(`  - ${hit}`);
  process.exit(1);
}

console.log("check-prod-bundle: PASS (no E2E auth stubs found in dist/)");
