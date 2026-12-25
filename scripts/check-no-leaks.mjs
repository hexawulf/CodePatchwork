#!/usr/bin/env node
// Zero-leak guard over git-tracked files and built dist/ assets.
// Flags private IPv4 ranges, /home/<user> paths, personal email addresses, and any
// comma-separated internal hostnames supplied via LEAK_GUARD_HOSTNAMES (never hardcoded).
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const BINARY_EXT = /\.(?:png|jpe?g|gif|webp|ico|woff2?|ttf|eot|otf|pdf|gz|tar|zip|mp4|webm)$/i;

const PRIVATE_IPV4 =
  /(?<![\d.])(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?![\d.])/;
const HOME_PATH = /\/home\/[A-Za-z0-9._-]+/;
const PERSONAL_EMAIL =
  /\b[A-Za-z0-9._%+-]+@(?:gmail|googlemail|icloud|me|proton|protonmail|yahoo|hotmail|outlook|live)\.[a-z]{2,}\b/i;
const PROJECT_DOMAIN_EMAIL = /\b([A-Za-z0-9._%+-]+)@(?:hexawulf|0xwulf)\.dev\b/gi;

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildHostnamePatterns() {
  const raw = process.env.LEAK_GUARD_HOSTNAMES || "";
  return raw
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean)
    .map((host) => ({
      host,
      re: new RegExp(`(?<![A-Za-z0-9_-])${escapeRegex(host)}(?![A-Za-z0-9_-])`, "i"),
    }));
}

function walkDir(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      out.push(...walkDir(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

function scanFile(filePath, displayName, hostPatterns, findings) {
  if (BINARY_EXT.test(filePath) || !existsSync(filePath)) return;
  const buf = readFileSync(filePath);
  if (buf.includes(0)) return; // skip binary content
  const lines = buf.toString("utf8").split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const loc = `${displayName}:${i + 1}`;

    const ipMatch = line.match(PRIVATE_IPV4);
    if (ipMatch) {
      findings.push(`${loc} private IPv4 address (${ipMatch[0]})`);
    }

    const homeMatch = line.match(HOME_PATH);
    if (homeMatch) {
      findings.push(`${loc} user home path (${homeMatch[0]})`);
    }

    const mailMatch = line.match(PERSONAL_EMAIL);
    if (mailMatch) {
      findings.push(`${loc} personal email (${mailMatch[0]})`);
    }

    for (const m of line.matchAll(PROJECT_DOMAIN_EMAIL)) {
      if (m[0].toLowerCase() !== "dev@0xwulf.dev") {
        findings.push(`${loc} non-public maintainer email (${m[0]})`);
      }
    }

    for (const { host, re } of hostPatterns) {
      if (re.test(line)) {
        findings.push(`${loc} forbidden internal hostname (${host})`);
      }
    }
  }
}

const args = process.argv.slice(2);
const scanDirIdx = args.indexOf("--scan-dir");
const requireDist = args.includes("--require-dist");
const hostPatterns = buildHostnamePatterns();
const findings = [];
let scannedCount = 0;

if (scanDirIdx !== -1) {
  const targetDir = path.resolve(args[scanDirIdx + 1] || "");
  for (const file of walkDir(targetDir)) {
    scannedCount++;
    scanFile(file, path.relative(targetDir, file), hostPatterns, findings);
  }
} else {
  const cwd = process.cwd();
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd, encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
  for (const rel of tracked) {
    scannedCount++;
    scanFile(path.join(cwd, rel), rel, hostPatterns, findings);
  }

  const distDir = path.join(cwd, "dist");
  if (existsSync(distDir)) {
    for (const file of walkDir(distDir)) {
      scannedCount++;
      scanFile(file, path.relative(cwd, file), hostPatterns, findings);
    }
  } else if (requireDist) {
    console.error("check-no-leaks: FAIL — --require-dist set but dist/ does not exist");
    process.exit(1);
  }
}

if (findings.length > 0) {
  console.error(`check-no-leaks: FAIL — ${findings.length} leak(s) found:`);
  for (const f of findings.slice(0, 50)) {
    console.error(`  - ${f}`);
  }
  process.exit(1);
}

console.log(`check-no-leaks: PASS (scanned ${scannedCount} files, 0 leaks)`);
