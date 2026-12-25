// Shared Playwright fixtures with a hard read-only guard for non-loopback base URLs.
// When baseURL is not loopback (127.0.0.1 / localhost / ::1), EVERY non-GET/HEAD/OPTIONS
// request to the app's own origin is aborted on `page` AND blocked before dispatch on the
// `request` fixture, failing the test immediately.
import { test as base, expect, type APIRequestContext } from "@playwright/test";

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

function guardRequestContext(
  ctx: APIRequestContext,
  baseOrigin: string,
  blocked: string[],
): APIRequestContext {
  const writeMethods = new Map<string, string>([
    ["post", "POST"],
    ["put", "PUT"],
    ["patch", "PATCH"],
    ["delete", "DELETE"],
  ]);

  return new Proxy(ctx, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && writeMethods.has(prop)) {
        const verb = writeMethods.get(prop)!;
        return async (url: string, options?: unknown) => {
          const targetOrigin = resolveTargetOrigin(url, baseOrigin);
          if (targetOrigin === baseOrigin) {
            const detail = `${verb} ${new URL(url, baseOrigin).href}`;
            blocked.push(detail);
            throw new Error(`Live read-only guard blocked non-GET APIRequestContext call: ${detail}`);
          }
          const fn = Reflect.get(target, prop, target) as (u: string, o?: unknown) => unknown;
          return fn.call(target, url, options);
        };
      }

      if (prop === "fetch") {
        return async (urlOrRequest: string | { url(): string; method(): string }, options?: { method?: string }) => {
          const url = typeof urlOrRequest === "string" ? urlOrRequest : urlOrRequest.url();
          const method = (
            options?.method ??
            (typeof urlOrRequest === "string" ? "GET" : urlOrRequest.method())
          ).toUpperCase();
          const targetOrigin = resolveTargetOrigin(url, baseOrigin);
          if (!SAFE_METHODS.has(method) && targetOrigin === baseOrigin) {
            const detail = `${method} ${new URL(url, baseOrigin).href}`;
            blocked.push(detail);
            throw new Error(`Live read-only guard blocked non-GET request.fetch call: ${detail}`);
          }
          return target.fetch(urlOrRequest as never, options as never);
        };
      }

      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export const test = base.extend({
  page: async ({ page, baseURL }, use) => {
    const resolvedBase = baseURL ?? process.env.CODEPATCHWORK_BASE_URL ?? "http://127.0.0.1:3099";
    if (isLoopbackBaseUrl(resolvedBase)) {
      await use(page);
      return;
    }

    const baseOrigin = new URL(resolvedBase).origin;
    const blockedWrites: string[] = [];

    await page.route("**/*", async (route) => {
      const req = route.request();
      const method = req.method().toUpperCase();
      if (!SAFE_METHODS.has(method) && resolveTargetOrigin(req.url(), baseOrigin) === baseOrigin) {
        blockedWrites.push(`${method} ${req.url()}`);
        await route.abort("blockedbyclient");
        return;
      }
      await route.continue();
    });

    await use(page);

    if (blockedWrites.length > 0) {
      throw new Error(
        `Live read-only guard aborted non-GET page request(s) to ${baseOrigin}: ${blockedWrites.join(", ")}`,
      );
    }
  },

  request: async ({ request, baseURL }, use) => {
    const resolvedBase = baseURL ?? process.env.CODEPATCHWORK_BASE_URL ?? "http://127.0.0.1:3099";
    if (isLoopbackBaseUrl(resolvedBase)) {
      await use(request);
      return;
    }

    const baseOrigin = new URL(resolvedBase).origin;
    const blockedWrites: string[] = [];
    const guarded = guardRequestContext(request, baseOrigin, blockedWrites);

    await use(guarded);

    if (blockedWrites.length > 0) {
      throw new Error(
        `Live read-only guard blocked non-GET request fixture call(s) to ${baseOrigin}: ${blockedWrites.join(", ")}`,
      );
    }
  },
});

export { expect };
