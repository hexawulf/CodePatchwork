// Production server module: static file serving, canonical URLs, and OpenGraph meta injection.
//
// Hard rule: NO import of "vite", "@vitejs/*", or "../vite.config" in this module.
// Dev-only Vite middleware lives in server/viteDev.ts and loads vite lazily at
// runtime. tests/prod-bundle.test.ts pins this invariant.
import express, { type Express } from "express";
import fs from "fs";
import path from "path";
import { sharePageLimiter } from "./middleware/rateLimit";
import { storage } from "./storage";

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const CANONICAL_TAG = /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/;

/** Replace or remove the document canonical. `null` drops the tag. */
export function setCanonical(html: string, href: string | null): string {
  if (href == null) {
    return html.replace(/^[ \t]*<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>[ \t]*\r?\n?/m, "");
  }
  const tag = `<link rel="canonical" href="${escapeHtmlAttr(href)}">`;
  if (CANONICAL_TAG.test(html)) {
    return html.replace(CANONICAL_TAG, () => tag);
  }
  return html.replace(/<head[^>]*>/, (head) => `${head}\n    ${tag}`);
}

/** Pathname for HTML selection. Wildcard middleware receives the root path, so callers pass `originalUrl`. */
export function pathnameFromOriginalUrl(originalUrl: string): string {
  const pathOnly = originalUrl.split("?")[0] || "/";
  return pathOnly.startsWith("/") ? pathOnly : `/${pathOnly}`;
}

function decodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

const STATIC_INTRO = /[ \t]*<!-- static-intro:start -->[\s\S]*?<!-- static-intro:end -->[ \t]*\r?\n?/;

/** Drop the homepage's static intro (see client/index.html); other routes render their own content. */
export function stripStaticIntro(html: string): string {
  return html.replace(STATIC_INTRO, "");
}

/** Self canonical for the public demo workspace: /demo and its routes (query string and trailing slash ignored). */
function demoCanonical(pathname: string): string | null {
  if (pathname !== "/demo" && !pathname.startsWith("/demo/")) return null;
  const segments = pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(decodePathSegment(segment)));
  return `https://codepatchwork.com/${segments.join("/")}`;
}

/**
 * Keep the homepage canonical (and its static intro) on `/`. Point a public share page and the demo
 * workspace at themselves. Drop the canonical elsewhere.
 */
export function htmlForPath(html: string, pathname: string, shareCanonical: boolean): string {
  if (pathname === "/") return html;
  html = stripStaticIntro(html);
  const share = pathname.match(/^\/shared\/([^/]+)\/?$/);
  if (share && shareCanonical) {
    const shareId = encodeURIComponent(decodePathSegment(share[1]));
    return setCanonical(html, `https://codepatchwork.com/shared/${shareId}`);
  }
  const demo = demoCanonical(pathname);
  if (demo) return setCanonical(html, demo);
  return setCanonical(html, null);
}

export function injectShareMeta(html: string, title: string, description: string): string {
  const safeTitle = escapeHtmlAttr(`${title} — CodePatchwork`);
  const safeDesc = escapeHtmlAttr(description);
  return html
    .replace(/<title>[^<]*<\/title>/, () => `<title>${safeTitle}</title>`)
    .replace(
      /<meta property="og:title" content="[^"]*"\s*\/?>/,
      () => `<meta property="og:title" content="${safeTitle}">`,
    )
    .replace(
      /<meta property="og:description" content="[^"]*"\s*\/?>/,
      () => `<meta property="og:description" content="${safeDesc}">`,
    );
}

export function serveStatic(app: Express) {
  const distPath = path.resolve(import.meta.dirname, "public");
  const indexPath = path.resolve(distPath, "index.html");

  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  const indexHtml = fs.readFileSync(indexPath, "utf-8");
  const securityTxtPath = path.resolve(distPath, ".well-known", "security.txt");
  const securityTxt = fs.existsSync(securityTxtPath)
    ? fs.readFileSync(securityTxtPath, "utf-8")
    : null;

  // Express static and sendFile ignore dot folders by default, so serve RFC 9116 security.txt explicitly.
  app.get("/.well-known/security.txt", (_req, res) => {
    if (securityTxt === null) {
      res.status(404).type("text/plain; charset=utf-8").send("Not found\n");
      return;
    }
    res
      .status(200)
      .setHeader("Content-Type", "text/plain; charset=utf-8")
      .setHeader("Cache-Control", "public, max-age=86400")
      .send(securityTxt);
  });

  app.use(
    "/assets",
    express.static(path.resolve(distPath, "assets"), {
      maxAge: "1y",
      immutable: true,
    }),
  );

  app.use(
    express.static(distPath, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith(".html")) {
          res.setHeader("Cache-Control", "no-cache");
        }
      },
    }),
  );

  // Inject dynamic OpenGraph tags for public shared snippets so links unfurl cleanly.
  app.get("/shared/:shareId", sharePageLimiter, async (req, res) => {
    try {
      const snippet = res.locals.skipShareLookup
        ? undefined
        : await storage.getSharePreview(String(req.params.shareId));
      if (snippet?.isPublic) {
        const desc =
          snippet.description?.trim() ||
          `${snippet.language || "Code"} snippet shared on CodePatchwork`;
        const pathname = pathnameFromOriginalUrl(req.originalUrl);
        res
          .setHeader("Content-Type", "text/html; charset=UTF-8")
          .setHeader("Cache-Control", "no-cache")
          .send(htmlForPath(injectShareMeta(indexHtml, snippet.title, desc), pathname, true));
        return;
      }
    } catch {
      // Fall through to standard index.html
    }
    res
      .setHeader("Content-Type", "text/html; charset=UTF-8")
      .setHeader("Cache-Control", "no-cache")
      .send(htmlForPath(indexHtml, pathnameFromOriginalUrl(req.originalUrl), false));
  });

  // `/` is served by express.static as dist/public/index.html, which keeps the homepage canonical.
  app.use("/{*splat}", (req, res) => {
    res
      .setHeader("Content-Type", "text/html; charset=UTF-8")
      .setHeader("Cache-Control", "no-cache")
      .send(htmlForPath(indexHtml, pathnameFromOriginalUrl(req.originalUrl), false));
  });
}
