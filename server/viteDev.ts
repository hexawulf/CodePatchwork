// Dev-only Vite middleware. Loaded exclusively through
// `await import("./viteDev")` in the development branch of server/index.ts.
//
// Hard rule: NO static import of "vite", "@vitejs/*", or "../vite.config"
// anywhere in this module (not even inside a function). esbuild bundles
// server/index.ts without code splitting, so any static external import is
// hoisted to the top of dist/index.js and crashes production under
// `npm ci --omit=dev`. Vite and vite.config.ts are loaded dynamically at
// runtime via `await import("vite")` and `vite.loadConfigFromFile`.
// tests/prod-bundle.test.ts fails if a static import sneaks back in.
import { randomUUID } from "crypto";
import fs from "fs";
import path from "path";
import type { Express } from "express";
import type { Server } from "http";
import { htmlForPath, pathnameFromOriginalUrl } from "./static";

export async function setupVite(app: Express, server: Server) {
  const vite = await import("vite");
  const configPath = path.resolve(import.meta.dirname, "..", "vite.config.ts");
  const loaded = await vite.loadConfigFromFile(
    { command: "serve", mode: "development" },
    configPath,
  );
  if (!loaded) {
    throw new Error(`Could not load the Vite config from ${configPath}`);
  }
  const viteConfig = loaded.config;

  const viteServer = await vite.createServer({
    ...viteConfig,
    configFile: false,
    server: {
      middlewareMode: true,
      hmr: { server },
      // Vite's host check stays on (no "allowedHosts"): it answers only for localhost and IP
      // addresses, so a page on a domain that is pointed at 127.0.0.1 cannot read from this server.
      fs: {
        deny: [
          // Vite's own defaults, which this list replaces
          ".env",
          ".env.*",
          "*.{crt,pem,key,p12,pfx,cer,der}",
          ".npmrc",
          ".yarnrc.yml",
          "**/.git/**",
          // Firebase Admin keys, see .env.example
          "service-account*.json",
          "*firebase-adminsdk*.json",
        ],
      },
    },
    appType: "custom",
  });

  app.use(viteServer.middlewares);
  app.use("/{*splat}", async (req, res, next) => {
    const url = req.originalUrl;

    try {
      const clientTemplate = path.resolve(import.meta.dirname, "..", "client", "index.html");

      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${randomUUID()}"`,
      );
      const transformed = await viteServer.transformIndexHtml(url, template);
      const pathname = pathnameFromOriginalUrl(req.originalUrl);
      const page = htmlForPath(transformed, pathname, pathname.startsWith("/shared/"));
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      viteServer.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}
