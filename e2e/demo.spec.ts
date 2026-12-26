import { type Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import AxeBuilder from "@axe-core/playwright";

/**
 * The signed-out /demo workspace. Everything here is read-only against the app: the demo is an
 * in-browser fixture API, so these tests also prove it makes no API request of its own.
 */

function trackApiRequests(page: Page): string[] {
  const calls: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.pathname.startsWith("/api/")) calls.push(`${req.method()} ${url.pathname}`);
  });
  return calls;
}

test.describe("No-login demo (/demo)", () => {
  test("shows the real library on sample data and never calls the API", async ({ page }) => {
    const apiCalls = trackApiRequests(page);
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/demo", { waitUntil: "networkidle" });

    await expect(page.getByRole("region", { name: "Demo notice" })).toContainText("Read-only");
    await expect(page.getByRole("heading", { level: 1, name: "Your Snippets" })).toBeVisible();
    await expect.poll(() => page.getByRole("article").count()).toBeGreaterThanOrEqual(10);
    // The real signed-in workspace: sidebar facets, account menu, New Snippet.
    await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
    await expect(page.getByRole("button", { name: /new snippet/i })).toBeVisible();

    expect(apiCalls).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("search, drawer and comments work, without any write control", async ({ page }) => {
    const apiCalls = trackApiRequests(page);
    await page.goto("/demo", { waitUntil: "networkidle" });

    await page.getByPlaceholder(/search snippets/i).fill("debounce");
    await page.getByPlaceholder(/search snippets/i).press("Enter");
    await expect(page.getByRole("article")).toHaveCount(1);

    await page.getByRole("article").first().getByRole("button", { name: "Inspect snippet" }).click();
    await expect(page.getByRole("button", { name: /markdown/i })).toBeVisible();
    await expect(page.getByText("Works well with a 250 ms delay")).toBeVisible();
    for (const name of [/delete/i, /make private|publish/i, /^share$/i, /duplicate/i, /^edit$/i]) {
      await expect(page.getByRole("button", { name })).toHaveCount(0);
    }
    // Commenting asks for a real sign-in instead of showing a form that cannot work.
    await expect(page.getByRole("button", { name: "Post Comment" })).toHaveCount(0);
    await expect(page.getByText("Sign in to join the discussion.")).toBeVisible();

    expect(apiCalls).toEqual([]);
  });

  test("writes are refused with a clear message and nothing opens", async ({ page }) => {
    await page.goto("/demo", { waitUntil: "networkidle" });

    await page.getByRole("button", { name: /new snippet/i }).click();
    await expect(page.getByText("Demo is read-only").first()).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("navigates collections under /demo and survives a reload", async ({ page }) => {
    const apiCalls = trackApiRequests(page);
    await page.goto("/demo", { waitUntil: "networkidle" });

    await page.getByRole("link", { name: /collections/i }).first().click();
    await expect(page).toHaveURL(/\/demo\/collections$/);
    await expect(page.getByRole("heading", { level: 1, name: "Collections" })).toBeVisible();
    await expect(page.getByText("Frontend patterns")).toBeVisible();

    await page.reload({ waitUntil: "networkidle" });
    await expect(page).toHaveURL(/\/demo\/collections$/);
    await expect(page.getByText("Frontend patterns")).toBeVisible();

    await page.getByText("Frontend patterns").click();
    await expect(page).toHaveURL(/\/demo\/collections\/1$/);
    await expect(page.getByRole("article").first()).toBeVisible();

    expect(apiCalls).toEqual([]);
  });

  test("is reachable from the public home and leads back to it", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByRole("link", { name: /try the demo/i }).click();
    await expect(page).toHaveURL(/\/demo$/);
    await expect(page.getByRole("region", { name: "Demo notice" })).toBeVisible();

    await page.getByRole("button", { name: "Exit demo" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("button", { name: /sign in with google/i })).toBeVisible();
    // Sample data must not leak into the real signed-out library.
    await expect(page.getByText("Frontend patterns")).toHaveCount(0);
  });

  test("meets WCAG 2.1 A/AA in both themes", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("theme", "light"));
    await page.goto("/demo", { waitUntil: "networkidle" });
    await page.addStyleTag({
      content: "*, *::before, *::after { animation: none !important; transition: none !important; }",
    });
    await expect.poll(() => page.getByRole("article").count()).toBeGreaterThanOrEqual(10);
    await page.mouse.move(0, 0);

    for (const theme of ["light", "dark"] as const) {
      const shouldBeDark = theme === "dark";
      const isDark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
      if (isDark !== shouldBeDark) {
        await page.getByRole("button", { name: "Toggle theme" }).first().click();
      }
      await expect
        .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
        .toBe(shouldBeDark);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
    }
  });

  test("renders at 390px without horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/demo", { waitUntil: "networkidle" });
    await expect(page.getByRole("region", { name: "Demo notice" })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(2);
  });

  test("keeps the header actions on screen at 390px", async ({ page }) => {
    // The layout clips with overflow-hidden, so scrollWidth cannot see a pushed-out control.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/demo", { waitUntil: "networkidle" });
    for (const name of ["Account menu", "New Snippet", "Toggle menu"]) {
      const box = await page.getByRole("button", { name }).first().boundingBox();
      expect(box, `${name} is rendered`).not.toBeNull();
      expect(box!.x, `${name} left edge`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${name} right edge`).toBeLessThanOrEqual(390);
      expect(box!.width, `${name} width`).toBeGreaterThanOrEqual(24);
    }
    // The icon-only buttons of this layout need accessible names too.
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  });

  test("WP6: supports Private/Public tabs and /demo/explore with community snippets and zero API calls", async ({
    page,
  }) => {
    const apiCalls = trackApiRequests(page);
    await page.goto("/demo", { waitUntil: "networkidle" });

    const visNav = page.getByRole("navigation", { name: "Snippet visibility" });
    await visNav.getByRole("link", { name: /Private/ }).click();
    await expect(page).toHaveURL(/\/demo\/?\?visibility=private/);
    await expect(page.getByRole("article").first()).toBeVisible();
    await expect(page.getByText("Only you can see these.")).toBeVisible();

    await visNav.getByRole("link", { name: /Public/ }).click();
    await expect(page).toHaveURL(/\/demo\/?\?visibility=public/);
    await expect(page.getByRole("article").first()).toBeVisible();

    await page.locator("aside").first().getByRole("link", { name: "Public gallery" }).click();
    await expect(page).toHaveURL(/\/demo\/explore$/);
    await expect(page.getByRole("heading", { level: 1, name: "Public gallery" })).toBeVisible();
    // Community snippet that only exists in the gallery
    await expect(page.getByText("Rate-limit token bucket")).toBeVisible();

    // "Hide mine" leaves only what other people published
    await expect(page.getByText("Yours", { exact: true }).first()).toBeVisible();
    await page.getByRole("switch", { name: "Hide mine" }).click();
    await expect(page.getByRole("article")).toHaveCount(3);
    await expect(page.getByText("Yours", { exact: true })).toHaveCount(0);

    expect(apiCalls).toEqual([]);
  });
});
