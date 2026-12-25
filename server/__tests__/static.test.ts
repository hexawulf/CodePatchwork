import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const getSnippetByShareId = vi.hoisted(() => vi.fn());
vi.mock("../storage", () => ({
  storage: {
    getSnippetByShareId,
  },
}));

import { serveStatic } from "../static";

const PUBLIC_DIR = path.resolve(import.meta.dirname, "..", "public");
const ASSETS_DIR = path.join(PUBLIC_DIR, "assets");
const WELL_KNOWN_DIR = path.join(PUBLIC_DIR, ".well-known");
const SECURITY_TXT = "Contact: mailto:dev@0xwulf.dev\nExpires: 2027-12-25T23:59:59.000Z\n";
const INDEX_HTML = [
  "<!doctype html>",
  "<html>",
  "<head>",
  '  <title>CodePatchwork</title>',
  '  <link rel="canonical" href="https://codepatchwork.com/">',
  '  <meta property="og:title" content="CodePatchwork">',
  '  <meta property="og:description" content="Default desc">',
  "</head>",
  "<body>",
  "  <!-- static-intro:start -->",
  "  <div>Intro</div>",
  "  <!-- static-intro:end -->",
  "  <div id=\"root\"></div>",
  "</body>",
  "</html>",
].join("\n");

let createdPublicDir = false;

beforeAll(() => {
  mkdirSync(ASSETS_DIR, { recursive: true });
  mkdirSync(WELL_KNOWN_DIR, { recursive: true });
  createdPublicDir = true;
  writeFileSync(path.join(PUBLIC_DIR, "index.html"), INDEX_HTML);
  writeFileSync(path.join(ASSETS_DIR, "app-abc123.js"), "console.log('ok');");
  writeFileSync(path.join(WELL_KNOWN_DIR, "security.txt"), SECURITY_TXT);
});

afterAll(() => {
  if (createdPublicDir) {
    rmSync(PUBLIC_DIR, { recursive: true, force: true });
  }
});

beforeEach(() => {
  getSnippetByShareId.mockReset();
});

describe("serveStatic", () => {
  it("serves homepage with canonical, immutable assets, OG-injected shared pages, and SPA fallback", async () => {
    const app = express();
    serveStatic(app);

    // Homepage keeps canonical & static intro and no-cache header
    const home = await request(app).get("/");
    expect(home.status).toBe(200);
    expect(home.headers["cache-control"]).toBe("no-cache");
    expect(home.text).toContain('rel="canonical" href="https://codepatchwork.com/"');
    expect(home.text).toContain("<div>Intro</div>");

    // Hashed assets get 1y immutable cache
    const asset = await request(app).get("/assets/app-abc123.js");
    expect(asset.status).toBe(200);
    expect(asset.headers["cache-control"]).toContain("immutable");

    // Public shared snippet injects OG title/description and self canonical
    getSnippetByShareId.mockResolvedValueOnce({
      id: 1,
      title: "Fast Sort",
      description: "Quick sort helper",
      language: "typescript",
      isPublic: true,
    });
    const shared = await request(app).get("/shared/abc123");
    expect(shared.status).toBe(200);
    expect(shared.text).toContain("<title>Fast Sort — CodePatchwork</title>");
    expect(shared.text).toContain('property="og:description" content="Quick sort helper"');
    expect(shared.text).toContain('rel="canonical" href="https://codepatchwork.com/shared/abc123"');
    expect(shared.text).not.toContain("<div>Intro</div>");

    // Private or throwing shared lookup falls back without OG injection or canonical
    getSnippetByShareId.mockRejectedValueOnce(new Error("db down"));
    const sharedErr = await request(app).get("/shared/missing");
    expect(sharedErr.status).toBe(200);
    expect(sharedErr.text).toContain("<title>CodePatchwork</title>");
    expect(sharedErr.text).not.toContain('rel="canonical"');

    // /.well-known/security.txt is served as text/plain, never the SPA HTML shell
    const secTxt = await request(app).get("/.well-known/security.txt");
    expect(secTxt.status).toBe(200);
    expect(secTxt.headers["content-type"]).toContain("text/plain");
    expect(secTxt.text).toContain("Contact: mailto:dev@0xwulf.dev");
    expect(secTxt.text).not.toMatch(/<!doctype|<html/i);

    // SPA fallback on /collections drops canonical and static intro
    const spa = await request(app).get("/collections");
    expect(spa.status).toBe(200);
    expect(spa.text).not.toContain('rel="canonical"');
    expect(spa.text).not.toContain("<div>Intro</div>");
  });

  it("throws when the build public directory does not exist", () => {
    rmSync(PUBLIC_DIR, { recursive: true, force: true });
    try {
      const app = express();
      expect(() => serveStatic(app)).toThrow(/Could not find the build directory/);
    } finally {
      mkdirSync(ASSETS_DIR, { recursive: true });
      writeFileSync(path.join(PUBLIC_DIR, "index.html"), INDEX_HTML);
      writeFileSync(path.join(ASSETS_DIR, "app-abc123.js"), "console.log('ok');");
    }
  });
});
