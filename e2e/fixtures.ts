// Shared Playwright fixtures with a hard read-only guard for non-loopback base URLs.
// When baseURL is not loopback (127.0.0.1 / localhost / ::1), EVERY non-GET/HEAD/OPTIONS
// request to the app's own origin is stopped and fails the test. The guard sits where
// contexts are created, so it covers every page and tab, contexts a test opens itself,
// `page.request` / `context.request` and the `request` fixture.
// e2e/live-guard.spec.ts proves each of these routes against a local server.
import {
  test as base,
  expect,
  type APIRequestContext,
  type BrowserContext,
} from "@playwright/test";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function isLoopbackBaseUrl(rawUrl: string | undefined): boolean {
  const target = rawUrl ?? process.env.CODEPATCHWORK_BASE_URL ?? "http://127.0.0.1:3099";
  try {
    const { hostname } = new URL(target);
    return (
      hostname === "127.0.0.1" ||
      hostname === "localhost" ||
      hostname === "::1" ||
      hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

function resolveTargetOrigin(urlOrPath: string, baseOrigin: string): string | null {
  try {
    return new URL(urlOrPath, baseOrigin).origin;
  } catch {
    return null;
  }
}

/** Guard one APIRequestContext in place (`page.request` and `context.request` are the same object). */
function guardRequests(ctx: APIRequestContext, baseOrigin: string, blocked: string[]): void {
  const stopWrite = (method: string, url: string) => {
    if (SAFE_METHODS.has(method) || resolveTargetOrigin(url, baseOrigin) !== baseOrigin) return;
    const detail = `${method} ${new URL(url, baseOrigin).href}`;
    blocked.push(detail);
    throw new Error(`Live read-only guard blocked ${detail}`);
  };

  for (const verb of ["post", "put", "patch", "delete"] as const) {
    const original = ctx[verb].bind(ctx);
    ctx[verb] = async (url, options) => {
      stopWrite(verb.toUpperCase(), url);
      return original(url, options);
    };
  }

  const originalFetch = ctx.fetch.bind(ctx);
  ctx.fetch = async (urlOrRequest, options) => {
    const isUrl = typeof urlOrRequest === "string";
    const method = options?.method ?? (isUrl ? "GET" : urlOrRequest.method());
    stopWrite(method.toUpperCase(), isUrl ? urlOrRequest : urlOrRequest.url());
    return originalFetch(urlOrRequest, options);
  };
}

async function guardContext(ctx: BrowserContext, baseOrigin: string, blocked: string[]): Promise<void> {
  guardRequests(ctx.request, baseOrigin, blocked);
  await ctx.route("**/*", async (route) => {
    const method = route.request().method().toUpperCase();
    const url = route.request().url();
    if (!SAFE_METHODS.has(method) && resolveTargetOrigin(url, baseOrigin) === baseOrigin) {
      blocked.push(`${method} ${url}`);
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
}

export const test = base.extend<{ liveGuard: void }>({
  // Automatic, so it wraps both factories before Playwright creates `context`, `page` or `request`.
  liveGuard: [
    async ({ browser, playwright, baseURL }, use) => {
      const resolvedBase = baseURL ?? process.env.CODEPATCHWORK_BASE_URL ?? "http://127.0.0.1:3099";
      if (isLoopbackBaseUrl(resolvedBase)) {
        await use();
        return;
      }

      const baseOrigin = new URL(resolvedBase).origin;
      const blocked: string[] = [];
      const newBrowserContext = browser.newContext;
      const newRequestContext = playwright.request.newContext;
      browser.newContext = async (options) => {
        const ctx = await newBrowserContext.call(browser, options);
        await guardContext(ctx, baseOrigin, blocked);
        return ctx;
      };
      playwright.request.newContext = async (options) => {
        const ctx = await newRequestContext.call(playwright.request, options);
        guardRequests(ctx, baseOrigin, blocked);
        return ctx;
      };

      try {
        await use();
      } finally {
        browser.newContext = newBrowserContext;
        playwright.request.newContext = newRequestContext;
      }

      if (blocked.length > 0) {
        throw new Error(`Live read-only guard stopped write(s) to ${baseOrigin}: ${blocked.join(", ")}`);
      }
    },
    { auto: true },
  ],
});

export { expect };
