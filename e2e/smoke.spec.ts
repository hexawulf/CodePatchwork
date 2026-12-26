import { expect, test, isLoopbackBaseUrl } from "./fixtures";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import path from "node:path";

type CspViolation = {
  effectiveDirective: string;
  blockedURI: string;
  sourceFile: string;
  lineNumber: number;
};
type CspWindow = Window & { __cspViolations: CspViolation[] };

test.describe("CodePatchwork 2.0 E2E smoke", () => {
  test("health, public API, and meta endpoints respond cleanly", async ({ request }) => {
    const home = await request.get("/");
    expect(home.status()).toBe(200);
    const csp = home.headers()["content-security-policy"];
    expect(csp).toContain("default-src 'self'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("script-src 'self' https://apis.google.com;");
    expect(csp).toContain("report-uri /api/csp-report");
    expect(home.headers()["content-security-policy-report-only"]).toBeUndefined();
    // Live runs stay read-only: only post a sample report to a loopback server.
    if (isLoopbackBaseUrl(process.env.CODEPATCHWORK_BASE_URL)) {
      const report = await request.post("/api/csp-report", {
        headers: { "content-type": "application/csp-report" },
        data: JSON.stringify({
          "csp-report": { "effective-directive": "script-src", "blocked-uri": "eval" },
        }),
      });
      expect(report.status()).toBe(204);
    }
    const health = await request.get("/api/health");
    expect(health.status()).toBe(200);
    const healthBody = await health.json();
    expect(healthBody.status).toBe("healthy");
    expect(healthBody.database).toBe("connected");

    const pub = await request.get("/api/public/snippets");
    expect(pub.status()).toBe(200);
    const snippets = await pub.json();
    expect(Array.isArray(snippets)).toBe(true);
    expect(snippets.length).toBeGreaterThan(0);

    const meta = await request.get("/api/meta");
    expect(meta.status()).toBe(200);
    const metaBody = await meta.json();
    expect(metaBody.counts.public).toBeGreaterThan(0);

    // /.well-known/security.txt must be plain text, not the SPA HTML shell
    const secTxt = await request.get("/.well-known/security.txt");
    expect(secTxt.status()).toBe(200);
    expect(secTxt.headers()["content-type"]).toContain("text/plain");
    const secBody = await secTxt.text();
    expect(secBody).toContain("Contact: mailto:dev@0xwulf.dev");
    expect(secBody).not.toMatch(/<!doctype|<html/i);

    // Protected route must still fail closed with 401
    const unauth = await request.get("/api/snippets");
    expect(unauth.status()).toBe(401);
  });

  test("library loads, filters, opens Snippet Drawer, Command Palette, Theme toggle, and About modal", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const serverErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("response", (res) => {
      if (res.status() >= 500) {
        serverErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // Snippet cards render
    const firstArticle = page.getByRole("article").first();
    await expect(firstArticle).toBeVisible({ timeout: 10000 });

    // Search box accepts input without error
    const searchInput = page.getByRole("textbox").first();
    await searchInput.fill("python");
    await expect(searchInput).toHaveValue("python");
    await searchInput.fill("");

    // Open Snippet Inspector Drawer
    await firstArticle.getByRole("button", { name: "Inspect snippet" }).click();
    await expect(page.getByRole("button", { name: /copy/i }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /markdown/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /download/i })).toBeVisible();
    await page.keyboard.press("Escape");

    // Open Command Palette via Ctrl+K
    await page.keyboard.press("Control+k");
    const paletteInput = page.getByPlaceholder(/jump to snippet/i);
    await expect(paletteInput).toBeVisible();
    await paletteInput.press("Escape");
    await expect(paletteInput).toBeHidden();

    // Toggle theme dark <-> light
    const beforeDark = await page.evaluate(() =>
      document.documentElement.classList.contains("dark"),
    );
    await page.getByRole("button", { name: "Toggle theme" }).click();
    const afterDark = await page.evaluate(() =>
      document.documentElement.classList.contains("dark"),
    );
    expect(afterDark).not.toBe(beforeDark);

    // Open About modal without exposing developer contact details in test output.
    await page.getByRole("button", { name: "About CodePatchwork" }).click();
    await expect(page.getByRole("heading", { name: "Developer" })).toBeVisible();
    // The version comes from package.json at build time, so it cannot drift from the release.
    const { version } = JSON.parse(readFileSync(path.resolve(process.cwd(), "package.json"), "utf8")) as {
      version: string;
    };
    await expect(page.getByRole("dialog")).toContainText(`CodePatchwork v${version}`);
    await page.keyboard.press("Escape");

    expect(pageErrors).toEqual([]);
    expect(serverErrors).toEqual([]);
  });

  test("a page that opens the app cannot control its tab", async ({ page, context, baseURL }) => {
    await page.route("https://opener.example/", (route) =>
      route.fulfill({ contentType: "text/html", body: "<title>opener</title>" }),
    );
    await page.goto("https://opener.example/");
    const opened = context.waitForEvent("page");
    await page.evaluate((url) => {
      (window as Window & { __tab?: Window | null }).__tab = window.open(url);
    }, baseURL!);
    const app = await opened;
    await app.waitForLoadState();
    await expect(app.getByRole("button", { name: /sign in with google/i })).toBeVisible();
    expect(await app.evaluate(() => window.opener === null)).toBe(true);
    // For the opener the tab counts as closed.
    expect(await page.evaluate(() => (window as Window & { __tab?: Window | null }).__tab?.closed)).toBe(true);
  });

  test("Google sign-in click triggers no CSP violations on the main page", async ({ page }) => {
    await page.addInitScript(() => {
      const cspWindow = window as CspWindow;
      cspWindow.__cspViolations = [];
      document.addEventListener("securitypolicyviolation", (event) => {
        cspWindow.__cspViolations.push({
          effectiveDirective: event.effectiveDirective,
          blockedURI: event.blockedURI,
          sourceFile: event.sourceFile,
          lineNumber: event.lineNumber,
        });
      });
      // Google's script sends telemetry in a random sample of page loads. Always be in the sample,
      // so that the result does not depend on chance.
      Math.random = () => 0.0001;
    });

    await page.goto("/", { waitUntil: "networkidle" });
    const popupPromise = page.waitForEvent("popup", { timeout: 5000 }).catch(() => null);
    await page.getByRole("button", { name: /sign in with google/i }).click();
    const popup = await popupPromise;
    await page.waitForTimeout(1500);

    const all = await page.evaluate(() => (window as CspWindow).__cspViolations);
    if (popup) await popup.close().catch(() => {});
    // The policy blocks that telemetry on purpose (see server/middleware/csp.ts); sign-in goes on without it.
    expect(popup).not.toBeNull();
    const violations = all.filter((v) => !v.blockedURI.startsWith("https://apis.google.com/js/gen_204?"));
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
  });

  test("public library meets WCAG 2.1 A/AA in both themes", async ({ page, baseURL }) => {
    // Live public library holds 220+ snippets, so dual-theme axe contrast analysis needs ~30s on live.
    if (!isLoopbackBaseUrl(baseURL)) {
      test.setTimeout(90_000);
    }
    await page.addInitScript(() => localStorage.setItem("theme", "light"));
    await page.goto("/", { waitUntil: "networkidle" });
    // Axe must sample settled theme colors, not intermediate colors during CSS transitions.
    await page.addStyleTag({
      content: "*, *::before, *::after { animation: none !important; transition: none !important; }",
    });
    const toggle = page.getByRole("button", { name: "Toggle theme" });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.mouse.move(0, 0);

    for (const theme of ["light", "dark"] as const) {
      const shouldBeDark = theme === "dark";
      const isDark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
      if (isDark !== shouldBeDark) await toggle.click();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
        .toBe(shouldBeDark);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
    }
  });

  test("shared snippet page injects OG meta and serves plain-text raw endpoint", async ({
    request,
    page,
  }) => {
    const pub = await request.get("/api/public/snippets");
    const snippets = (await pub.json()) as Array<{ shareId?: string | null; title: string; code: string }>;
    const shared = snippets.find((s) => Boolean(s.shareId));
    expect(shared, "at least one public snippet with a shareId must exist").toBeDefined();

    const shareId = shared!.shareId!;
    const raw = await request.get(`/api/shared/${shareId}/raw`);
    expect(raw.status()).toBe(200);
    expect(raw.headers()["content-type"]).toContain("text/plain");
    expect(await raw.text()).toBe(shared!.code);

    const htmlRes = await request.get(`/shared/${shareId}`);
    expect(htmlRes.status()).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain('property="og:title"');
    expect(html).toContain(shared!.title.slice(0, 20));

    await page.goto(`/shared/${shareId}`, { waitUntil: "networkidle" });
    await expect(page.getByText(shared!.title).first()).toBeVisible();
  });

  test("mobile viewport (390px) renders without horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(2);
  });
});
