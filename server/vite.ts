import express, { type Express } from "express";
import { randomUUID } from "crypto";
import fs from "fs";
import path from "path";
import { createServer as createViteServer, createLogger } from "vite";
import { type Server } from "http";
import { storage } from "./storage";

const viteLogger = createLogger();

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

export async function setupVite(app: Express, server: Server) {
  // Loaded lazily: vite.config.ts reads package.json and CHANGELOG.md, which only exist in a
  // source checkout (development), not next to the production bundle in dist/.
  const { default: viteConfig } = await import("../vite.config");
  const vite = await createViteServer({
    ...viteConfig,
    configFile: false,
    customLogger: {
      ...viteLogger,
      error: (msg, options) => {
        viteLogger.error(msg, options);
        process.exit(1);
      },
    },
    server: {
      middlewareMode: true,
      hmr: { server },
      allowedHosts: true as const,
    },
    appType: "custom",
  });

  app.use(vite.middlewares);
  app.use("/{*splat}", async (req, res, next) => {
    const url = req.originalUrl;

    try {
      const clientTemplate = path.resolve(
        import.meta.dirname,
        "..",
        "client",
        "index.html",
      );

      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${randomUUID()}"`,
      );
      const transformed = await vite.transformIndexHtml(url, template);
      const pathname = pathnameFromOriginalUrl(req.originalUrl);
      const page = htmlForPath(transformed, pathname, pathname.startsWith("/shared/"));
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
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
  app.get("/shared/:shareId", async (req, res) => {
    try {
      const snippet = await storage.getSnippetByShareId(req.params.shareId);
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
