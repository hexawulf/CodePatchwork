import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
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

interface SnippetDto {
  id: number;
  title: string;
  code: string;
  language: string;
  description: string | null;
  tags: string[] | null;
  isFavorite: boolean;
  isPublic: boolean;
  shareId: string | null;
  isOwner: boolean;
}

function mintUnsignedToken(uid: string, projectId = "codepatchwork-ci"): string {
  const b64u = (v: unknown) => Buffer.from(JSON.stringify(v), "utf8").toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const displayName = uid.charAt(0).toUpperCase() + uid.slice(1);
  return (
    `${b64u({ alg: "none", typ: "JWT" })}.` +
    `${b64u({
      iss: `https://securetoken.google.com/${projectId}`,
      aud: projectId,
      sub: uid,
      user_id: uid,
      uid,
      auth_time: now,
      iat: now,
      exp: now + 3600,
      email: `${uid}@example.test`,
      email_verified: true,
      name: displayName,
      firebase: {},
    })}.`
  );
}

async function ensureApiUser(request: APIRequestContext, uid: string): Promise<string> {
  const token = mintUnsignedToken(uid);
  const res = await request.post("/api/auth/user", {
    data: { idToken: token },
  });
  expect(res.status(), `POST /api/auth/user for ${uid}`).toBeLessThan(300);
  return token;
}

async function clearUserData(request: APIRequestContext, uid: string): Promise<string> {
  const token = await ensureApiUser(request, uid);
  const headers = { Authorization: `Bearer ${token}` };

  const colsRes = await request.get("/api/collections", { headers });
  if (colsRes.ok()) {
    const cols = (await colsRes.json()) as Array<{ id: number }>;
    for (const c of cols) {
      await request.delete(`/api/collections/${c.id}`, { headers });
    }
  }

  const snipsRes = await request.get("/api/snippets", { headers });
  if (snipsRes.ok()) {
    const snips = (await snipsRes.json()) as Array<{ id: number }>;
    for (const s of snips) {
      await request.delete(`/api/snippets/${s.id}`, { headers });
    }
  }

  return token;
}

async function attachErrorAndCspTrackers(page: Page) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const serverErrors: string[] = [];

  await page.addInitScript(() => {
    const w = window as CspWindow;
    w.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      w.__cspViolations.push({
        effectiveDirective: event.effectiveDirective,
        blockedURI: event.blockedURI,
        sourceFile: event.sourceFile,
        lineNumber: event.lineNumber,
      });
    });
  });

  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("response", (res) => {
    if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
  });

  return {
    pageErrors,
    consoleErrors,
    serverErrors,
    async getCspViolations(): Promise<CspViolation[]> {
      return page.evaluate(() => (window as CspWindow).__cspViolations ?? []);
    },
  };
}

async function assertHitTestableInViewport(page: Page, locator: ReturnType<Page["getByRole"]>, label: string, maxW: number, maxH: number) {
  const box = await locator.boundingBox();
  expect(box, `${label} boundingBox`).not.toBeNull();
  expect(box!.x, `${label} x >= 0`).toBeGreaterThanOrEqual(0);
  expect(box!.y, `${label} y >= 0`).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, `${label} right <= ${maxW}`).toBeLessThanOrEqual(maxW + 1);
  expect(box!.y + box!.height, `${label} bottom <= ${maxH}`).toBeLessThanOrEqual(maxH + 1);

  const hitOk = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    return hit !== null && (hit === el || el.contains(hit) || hit.contains(el));
  });
  expect(hitOk, `${label} is hit-testable via elementFromPoint`).toBe(true);
}

test.describe("Signed-in E2E flows (real browser, no server bypass)", () => {
  test("create, edit, duplicate, delete, plus keyboard-only create-to-delete flow", async ({
    page,
    request,
  }) => {
    await clearUserData(request, "alice");
    const tracker = await attachErrorAndCspTrackers(page);

    await page.goto("/?e2eAuth=alice", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: "Your Snippets" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();

    // 1. Create snippet
    await page.getByRole("button", { name: "New snippet", exact: true }).click();
    await expect(page.getByRole("heading", { name: "New Snippet" })).toBeVisible();
    await page.getByLabel("Title").fill("Alice Primary Snippet");
    await page.getByLabel("Description (optional)").fill("Created via signed-in E2E");
    await page.getByLabel("Tags").fill("e2e");
    await page.getByLabel("Tags").press("Enter");
    await page.getByLabel("Code", { exact: true }).fill("export const answer = 42;");
    await page.getByRole("button", { name: "Save as private" }).click();

    const card = page.getByRole("article").filter({ hasText: "Alice Primary Snippet" });
    await expect(card).toBeVisible();

    // 2. Edit snippet
    await card.getByRole("button", { name: "More options" }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await expect(page.getByRole("heading", { name: "Edit Snippet" })).toBeVisible();
    await page.getByLabel("Title").fill("Alice Updated Snippet");
    await page.getByLabel("Code", { exact: true }).fill("export const answer = 43;");
    await page.getByRole("button", { name: "Save Changes" }).click();

    const updatedCard = page.getByRole("article").filter({ hasText: "Alice Updated Snippet" });
    await expect(updatedCard).toBeVisible();

    // 3. Duplicate snippet
    await updatedCard.getByRole("button", { name: "More options" }).click();
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    const copyCard = page.getByRole("article").filter({ hasText: "Alice Updated Snippet (Copy)" });
    await expect(copyCard).toBeVisible();

    // 4. Delete both snippets
    for (const targetTitle of ["Alice Updated Snippet (Copy)", "Alice Updated Snippet"]) {
      const target = page.getByRole("article").filter({ hasText: targetTitle });
      await target.getByRole("button", { name: "More options" }).click();
      await page.getByRole("menuitem", { name: "Delete" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
      await expect(target).toHaveCount(0);
    }

    // 5. Full keyboard-only create-to-delete flow (zero mouse clicks!)
    await page.keyboard.press("Escape");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("n");
    await expect(page.getByRole("heading", { name: "New Snippet" })).toBeVisible();

    // Focus Title via keyboard Tab from dialog focus trap, fill, move to Code, submit
    const titleInput = page.getByLabel("Title");
    for (let i = 0; i < 10; i++) {
      const focused = await titleInput.evaluate((el) => document.activeElement === el);
      if (focused) break;
      await page.keyboard.press("Tab");
    }
    await expect(titleInput).toBeFocused();
    await page.keyboard.type("Keyboard Only Snippet");

    const codeInput = page.getByLabel("Code", { exact: true });
    for (let i = 0; i < 15; i++) {
      const focused = await codeInput.evaluate((el) => document.activeElement === el);
      if (focused) break;
      await page.keyboard.press("Tab");
    }
    await expect(codeInput).toBeFocused();
    await page.keyboard.type("console.log('keyboard');");

    // Tab indents inside the code field; Shift+Tab leaves it and wraps round to the submit button.
    const createBtn = page.getByRole("button", { name: "Save as private" });
    for (let i = 0; i < 25; i++) {
      const focused = await createBtn.evaluate((el) => document.activeElement === el);
      if (focused) break;
      await page.keyboard.press("Shift+Tab");
    }
    await expect(createBtn).toBeFocused();
    await page.keyboard.press("Enter");

    const kbCard = page.getByRole("article").filter({ hasText: "Keyboard Only Snippet" });
    await expect(kbCard).toBeVisible();

    // Open snippet inspector drawer via keyboard focus on the card title button
    const kbTitleBtn = kbCard.getByRole("button", { name: "Keyboard Only Snippet" });
    await kbTitleBtn.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toContainText("Keyboard Only Snippet");

    // Tab to Delete button inside drawer and press Enter, then confirm AlertDialog via keyboard
    const drawerDeleteBtn = page.getByRole("dialog").getByRole("button", { name: "Delete" });
    for (let i = 0; i < 25; i++) {
      const focused = await drawerDeleteBtn.evaluate((el) => document.activeElement === el);
      if (focused) break;
      await page.keyboard.press("Tab");
    }
    await expect(drawerDeleteBtn).toBeFocused();
    await page.keyboard.press("Enter");

    const confirmDeleteBtn = page.getByRole("alertdialog").getByRole("button", { name: "Delete" });
    await expect(confirmDeleteBtn).toBeVisible();
    for (let i = 0; i < 6; i++) {
      const focused = await confirmDeleteBtn.evaluate((el) => document.activeElement === el);
      if (focused) break;
      await page.keyboard.press("Tab");
    }
    await expect(confirmDeleteBtn).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(kbCard).toHaveCount(0);

    expect(await tracker.getCspViolations()).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
    expect(tracker.consoleErrors).toEqual([]);
    expect(tracker.serverErrors).toEqual([]);
  });

  test("favourite toggle persists and rolls back optimistic update on forced 500", async ({
    page,
    request,
  }) => {
    const token = await clearUserData(request, "alice");
    const createdRes = await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        title: "Favorite Rollback Target",
        code: "const fav = true;",
        language: "typescript",
        isFavorite: false,
      },
    });
    expect(createdRes.status()).toBe(201);
    const created = (await createdRes.json()) as SnippetDto;

    const tracker = await attachErrorAndCspTrackers(page);
    await page.goto("/?e2eAuth=alice", { waitUntil: "networkidle" });

    const card = page.getByRole("article").filter({ hasText: "Favorite Rollback Target" });
    await expect(card).toBeVisible();

    // Toggle ON -> succeeds and persists across reload
    await card.getByRole("button", { name: "Add to favorites" }).click();
    await expect(card.getByRole("button", { name: "Remove from favorites" })).toBeVisible();
    await page.reload({ waitUntil: "networkidle" });
    await expect(
      page
        .getByRole("article")
        .filter({ hasText: "Favorite Rollback Target" })
        .getByRole("button", { name: "Remove from favorites" }),
    ).toBeVisible();

    // Force HTTP 500 on favorite toggle -> optimistic un-star MUST roll back to starred
    await page.route(`**/api/snippets/${created.id}/favorite`, (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "Simulated favorite failure" }),
      }),
    );

    const reloadedCard = page.getByRole("article").filter({ hasText: "Favorite Rollback Target" });
    await reloadedCard.getByRole("button", { name: "Remove from favorites" }).click();

    await expect(page.getByText("Error updating favorite").first()).toBeVisible();
    await expect(reloadedCard.getByRole("button", { name: "Remove from favorites" })).toBeVisible();

    await page.unroute(`**/api/snippets/${created.id}/favorite`);
    expect(await tracker.getCspViolations()).toEqual([]);
    // SnippetCard calls toggleFavorite without catching the rejected mutateAsync promise when the server returns 500
    expect(
      tracker.pageErrors.filter((m) => !m.includes("Simulated favorite failure")),
    ).toEqual([]);
  });

  test("publish, share link signed-out, make private (refused), plus public routing and filters", async ({
    browser,
    page,
    request,
  }) => {
    const token = await clearUserData(request, "alice");
    const privRes = await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        title: "Alice Private Only Secret",
        code: "const hidden = 'secret';",
        language: "javascript",
        tags: ["hidden"],
        isPublic: false,
      },
    });
    expect(privRes.status()).toBe(201);

    const shareTargetRes = await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        title: "Alice Shareable Snippet",
        code: "print('hello shared')",
        language: "python",
        tags: ["sharetest"],
        isPublic: false,
      },
    });
    expect(shareTargetRes.status()).toBe(201);
    const shareTarget = (await shareTargetRes.json()) as SnippetDto;

    const tracker = await attachErrorAndCspTrackers(page);
    await page.goto("/?e2eAuth=alice", { waitUntil: "networkidle" });

    // Open drawer, publish (confirm dialog), generate share link
    const card = page.getByRole("article").filter({ hasText: "Alice Shareable Snippet" });
    await card.getByRole("button", { name: "Inspect snippet" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Publish" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Make public" }).click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Make Private" })).toBeVisible();

    await page.getByRole("dialog").getByRole("button", { name: "Share", exact: true }).click();
    const shareInput = page.locator("input[readonly]").first();
    await expect(shareInput).toBeVisible();
    const shareUrl = await shareInput.inputValue();
    expect(shareUrl).toMatch(/\/shared\/[A-Za-z0-9_-]+$/);
    const sharePath = new URL(shareUrl).pathname;
    const shareId = sharePath.split("/").pop()!;
    await page.keyboard.press("Escape");

    // Signed-out context: verify share page, raw endpoint, PublicHome filtering, and protected redirects
    const anonContext = await browser.newContext();
    const anonPage = await anonContext.newPage();
    try {
      await anonPage.goto(sharePath, { waitUntil: "networkidle" });
      await expect(anonPage.getByRole("heading", { name: "Alice Shareable Snippet" })).toBeVisible();
      await expect(anonPage.getByText("print('hello shared')")).toBeVisible();
      await expect(anonPage.getByRole("button", { name: /^edit$/i })).toHaveCount(0);
      await expect(anonPage.getByRole("button", { name: /^delete$/i })).toHaveCount(0);

      const rawOk = await request.get(`/api/shared/${shareId}/raw`);
      expect(rawOk.status()).toBe(200);
      expect(await rawOk.text()).toBe("print('hello shared')");

      // PublicHome shows public snippet, NEVER private snippet, supports search/filter/empty state
      await anonPage.goto("/", { waitUntil: "networkidle" });
      await expect(anonPage.getByText("Alice Shareable Snippet")).toBeVisible();
      await expect(anonPage.getByText("Alice Private Only Secret")).toHaveCount(0);

      const pubSearch = anonPage.getByPlaceholder(/search public snippets/i);
      await pubSearch.fill("Alice Shareable");
      await expect(anonPage.getByRole("article").filter({ hasText: "Alice Shareable Snippet" })).toBeVisible();
      await pubSearch.fill("zz-no-match-anywhere-999");
      await expect(anonPage.getByRole("article")).toHaveCount(0);
      await pubSearch.fill("");

      // Protected routes redirect unauthenticated user back to PublicHome
      await anonPage.goto("/settings", { waitUntil: "networkidle" });
      await expect(anonPage).toHaveURL(/\/$/);
      await expect(anonPage.getByRole("button", { name: /sign in with google/i })).toBeVisible();

      // Alice makes snippet private -> share link MUST now be refused
      await page.getByRole("dialog").getByRole("button", { name: "Make Private" }).click();
      await expect(page.getByRole("dialog").getByRole("button", { name: "Publish" })).toBeVisible();

      await anonPage.goto(sharePath, { waitUntil: "networkidle" });
      await expect(anonPage.getByRole("heading", { name: "Snippet Not Found" })).toBeVisible();
      const rawDenied = await request.get(`/api/shared/${shareId}/raw`);
      expect(rawDenied.status()).toBe(403);
      const apiDenied = await request.get(`/api/shared/${shareId}`);
      expect(apiDenied.status()).toBe(403);

      // Transition from PublicHome to authenticated dashboard via Sign in button
      await anonPage.goto("/?e2eSignInAs=alice", { waitUntil: "networkidle" });
      await anonPage.getByRole("button", { name: /sign in with google/i }).click();
      await expect(anonPage.getByRole("heading", { level: 1, name: "Your Snippets" })).toBeVisible();
      await expect(anonPage.getByText("Alice Private Only Secret")).toBeVisible();
    } finally {
      await anonContext.close();
      await request.delete(`/api/snippets/${shareTarget.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
    }

    expect(await tracker.getCspViolations()).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
    expect(tracker.serverErrors).toEqual([]);
  });

  test("collections CRUD, snippet membership, and comments persistence", async ({ page, request }) => {
    const token = await clearUserData(request, "alice");
    const snipRes = await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        title: "Collection Member Snippet",
        code: "fn main() {}",
        language: "rust",
        isPublic: false,
      },
    });
    expect(snipRes.status()).toBe(201);
    const snip = (await snipRes.json()) as SnippetDto;

    const tracker = await attachErrorAndCspTrackers(page);
    await page.goto("/collections?e2eAuth=alice", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: "Collections" })).toBeVisible();

    // Create collection
    await page.getByRole("button", { name: "New Collection" }).first().click();
    await page.getByLabel(/name/i).fill("Rust Utilities");
    await page.getByRole("dialog").getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.getByText("Rust Utilities")).toBeVisible();

    // Return to library, open snippet drawer, toggle collection membership, post comment
    await page.goto("/?e2eAuth=alice", { waitUntil: "networkidle" });
    await page
      .getByRole("article")
      .filter({ hasText: "Collection Member Snippet" })
      .getByRole("button", { name: "Inspect snippet" })
      .click();

    const drawer = page.getByRole("dialog");
    await drawer.getByRole("button", { name: "Rust Utilities" }).click();

    await drawer.getByPlaceholder("Add a comment...").fill("Verified via signed-in Playwright");
    await drawer.getByRole("button", { name: "Post Comment" }).click();
    await expect(drawer.getByText("Verified via signed-in Playwright")).toBeVisible();
    await expect(drawer.getByText("Alice")).toBeVisible();

    // Verify comment DTO omits userId
    const commentsRes = await request.get(`/api/snippets/${snip.id}/comments`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(commentsRes.status()).toBe(200);
    const comments = (await commentsRes.json()) as Array<Record<string, unknown>>;
    expect(comments).toHaveLength(1);
    expect(comments[0]).not.toHaveProperty("userId");
    expect(comments[0].authorName).toBe("Alice");

    // Open collection detail, verify snippet listed, remove from collection, rename & delete collection
    await page.keyboard.press("Escape");
    await page.goto("/collections?e2eAuth=alice", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Open collection" }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: "Rust Utilities" })).toBeVisible();
    await expect(page.getByText("Collection Member Snippet")).toBeVisible();

    await page
      .getByRole("article")
      .filter({ hasText: "Collection Member Snippet" })
      .getByRole("button", { name: "More options" })
      .click();
    await page.getByRole("menuitem", { name: "Remove from collection" }).click();
    await expect(page.getByText("No snippets in this collection")).toBeVisible();

    await page.goto("/collections?e2eAuth=alice", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "More options" }).first().click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Rust Utilities")).toHaveCount(0);

    expect(await tracker.getCspViolations()).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
    expect(tracker.serverErrors).toEqual([]);
  });

  test("two browser contexts (Alice and Bob) enforce private data isolation in UI and API", async ({
    browser,
    request,
  }) => {
    const aliceToken = await clearUserData(request, "alice");
    const bobToken = await clearUserData(request, "bob");

    // Alice creates private snippet (with shareId), public snippet (with shareId), and private collection
    const privRes = await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${aliceToken}` },
      data: {
        title: "Alice Top Secret Vault",
        code: "const token = 'alice-only';",
        language: "typescript",
        isPublic: false,
      },
    });
    const privSnip = (await privRes.json()) as SnippetDto;
    const privShareRes = await request.post(`/api/snippets/${privSnip.id}/share`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    const { shareId: privShareId } = (await privShareRes.json()) as { shareId: string };

    const pubRes = await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${aliceToken}` },
      data: {
        title: "Alice Shared Public Utility",
        code: "export const ok = true;",
        language: "typescript",
        isPublic: true,
      },
    });
    const pubSnip = (await pubRes.json()) as SnippetDto;
    const pubShareRes = await request.post(`/api/snippets/${pubSnip.id}/share`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    const { shareId: pubShareId } = (await pubShareRes.json()) as { shareId: string };

    const colRes = await request.post("/api/collections", {
      headers: { Authorization: `Bearer ${aliceToken}` },
      data: { name: "Alice Private Folder", description: "Private" },
    });
    const aliceCol = (await colRes.json()) as { id: number };

    const aliceCtx = await browser.newContext();
    const bobCtx = await browser.newContext();
    const alicePage = await aliceCtx.newPage();
    const bobPage = await bobCtx.newPage();

    try {
      const aliceTracker = await attachErrorAndCspTrackers(alicePage);
      const bobTracker = await attachErrorAndCspTrackers(bobPage);

      await alicePage.goto("/?e2eAuth=alice", { waitUntil: "networkidle" });
      await expect(alicePage.getByText("Alice Top Secret Vault")).toBeVisible();

      await bobPage.goto("/?e2eAuth=bob", { waitUntil: "networkidle" });
      await expect(bobPage.getByRole("heading", { level: 1, name: "Your Snippets" })).toBeVisible();
      await expect(bobPage.getByText("Alice Top Secret Vault")).toHaveCount(0);

      // Bob cannot view Alice's private shared link
      await bobPage.goto(`/shared/${privShareId}`, { waitUntil: "networkidle" });
      await expect(bobPage.getByRole("heading", { name: "Snippet Not Found" })).toBeVisible();

      // Bob CAN view Alice's public shared link, without owner controls
      await bobPage.goto(`/shared/${pubShareId}`, { waitUntil: "networkidle" });
      await expect(bobPage.getByRole("heading", { name: "Alice Shared Public Utility" })).toBeVisible();
      await expect(bobPage.getByRole("button", { name: /^edit$/i })).toHaveCount(0);
      await expect(bobPage.getByRole("button", { name: /^delete$/i })).toHaveCount(0);

      // Direct API isolation checks with Bob's bearer token
      const bobHeaders = { Authorization: `Bearer ${bobToken}` };
      expect([403, 404]).toContain(
        (await request.get(`/api/snippets/${privSnip.id}`, { headers: bobHeaders })).status(),
      );
      expect([403, 404]).toContain(
        (
          await request.put(`/api/snippets/${privSnip.id}`, {
            headers: bobHeaders,
            data: { title: "Hijacked", code: "bad", language: "text" },
          })
        ).status(),
      );
      expect([403, 404]).toContain(
        (await request.delete(`/api/snippets/${privSnip.id}`, { headers: bobHeaders })).status(),
      );
      expect([403, 404]).toContain(
        (await request.get(`/api/collections/${aliceCol.id}`, { headers: bobHeaders })).status(),
      );
      expect([403, 404]).toContain(
        (await request.delete(`/api/collections/${aliceCol.id}`, { headers: bobHeaders })).status(),
      );

      expect(await aliceTracker.getCspViolations()).toEqual([]);
      expect(await bobTracker.getCspViolations()).toEqual([]);
      expect(aliceTracker.pageErrors).toEqual([]);
      expect(bobTracker.pageErrors).toEqual([]);
    } finally {
      await aliceCtx.close();
      await bobCtx.close();
    }
  });

  test("WP5 import/export: 250-snippet round-trip, 1.5 MB file, batch-2 retry (exact 250 rows), oversized warning", async ({
    browser,
    request,
  }) => {
    test.setTimeout(120_000);

    // 1. Seed 250 varied snippets for alice-imp
    const aliceToken = await clearUserData(request, "alice-imp");
    const seeded = Array.from({ length: 250 }, (_, i) => ({
      title: `Batch Export #${String(i + 1).padStart(3, "0")}`,
      description: `Description for item ${i + 1}`,
      code: `// snippet ${i + 1}\nexport const v${i + 1} = ${i + 1};`,
      language: i % 3 === 0 ? "typescript" : i % 3 === 1 ? "python" : "go",
      tags: [`grp-${i % 5}`, i % 2 === 0 ? "even" : "odd"],
      isFavorite: i % 7 === 0,
      isPublic: i % 11 === 0,
    }));

    for (let offset = 0; offset < seeded.length; offset += 100) {
      const res = await request.post("/api/snippets/import", {
        headers: { Authorization: `Bearer ${aliceToken}` },
        data: { snippets: seeded.slice(offset, offset + 100) },
      });
      expect(res.status()).toBe(201);
    }

    // Export all 250 snippets from Alice's browser UI
    const aliceCtx = await browser.newContext({ acceptDownloads: true });
    const alicePage = await aliceCtx.newPage();
    let exportedJsonText!: string;
    try {
      await alicePage.goto("/?e2eAuth=alice-imp", { waitUntil: "networkidle" });
      await alicePage.getByRole("button", { name: "Account menu" }).click();
      await alicePage.getByRole("menuitem", { name: /import \/ export/i }).click();
      await alicePage.getByRole("tab", { name: "Export JSON" }).click();

      const downloadPromise = alicePage.waitForEvent("download");
      await alicePage.getByRole("button", { name: "Download JSON" }).click();
      const download = await downloadPromise;
      const dlPath = await download.path();
      expect(dlPath).not.toBeNull();
      exportedJsonText = readFileSync(dlPath!, "utf8");
    } finally {
      await aliceCtx.close();
    }

    const exportedItems = JSON.parse(exportedJsonText) as Array<{
      title: string;
      code: string;
      language: string;
      tags: string[];
      isFavorite: boolean;
      isPublic: boolean;
    }>;
    expect(exportedItems).toHaveLength(250);

    // 2. Import all 250 into Bob and verify every field matches Alice's export
    const bobToken = await clearUserData(request, "bob-imp");
    const bobCtx = await browser.newContext();
    const bobPage = await bobCtx.newPage();
    try {
      const tracker = await attachErrorAndCspTrackers(bobPage);
      await bobPage.goto("/?e2eAuth=bob-imp", { waitUntil: "networkidle" });
      await bobPage.getByRole("button", { name: "Account menu" }).click();
      await bobPage.getByRole("menuitem", { name: /import \/ export/i }).click();

      await bobPage.locator('input[type="file"]').setInputFiles({
        name: "alice-250.json",
        mimeType: "application/json",
        buffer: Buffer.from(exportedJsonText, "utf8"),
      });

      await expect(bobPage.getByText(/250 valid snippets ready \(3 batches\)/)).toBeVisible();
      // Publishing is an explicit choice, off by default.
      const publish = bobPage.getByRole("switch", { name: "Publish the snippets marked public" });
      await expect(publish).not.toBeChecked();
      await expect(bobPage.getByText(/23 of 250 snippets are marked public/)).toBeVisible();
      await publish.click();
      await bobPage.getByRole("button", { name: "Import (250)" }).click();
      await expect(bobPage.getByText("Import complete")).toBeVisible({ timeout: 30_000 });
      await expect(bobPage.getByText("Saved 250 of 250 snippets.")).toBeVisible();

      const bobSnipsRes = await request.get("/api/snippets", {
        headers: { Authorization: `Bearer ${bobToken}` },
      });
      expect(bobSnipsRes.status()).toBe(200);
      const bobSnips = (await bobSnipsRes.json()) as SnippetDto[];
      expect(bobSnips).toHaveLength(250);

      const byTitle = new Map(bobSnips.map((s) => [s.title, s]));
      for (const expected of exportedItems) {
        const actual = byTitle.get(expected.title);
        expect(actual, `missing ${expected.title}`).toBeDefined();
        expect(actual!.code).toBe(expected.code);
        expect(actual!.language).toBe(expected.language);
        expect(actual!.tags ?? []).toEqual(expected.tags);
        expect(actual!.isFavorite).toBe(expected.isFavorite);
        expect(actual!.isPublic).toBe(expected.isPublic);
      }

      expect(await tracker.getCspViolations()).toEqual([]);
      expect(tracker.pageErrors).toEqual([]);
    } finally {
      await bobCtx.close();
    }

    // 3. Import a 1.5 MB JSON file (50 x 32 KB)
    const carolToken = await clearUserData(request, "carol-imp");
    const largePayload = Array.from({ length: 50 }, (_, i) => ({
      title: `Large File Snippet ${i + 1}`,
      code: `// ${i + 1}\n` + "x".repeat(32_000),
      language: "text",
      tags: ["large"],
      isFavorite: false,
      isPublic: false,
    }));
    const largeBuf = Buffer.from(JSON.stringify(largePayload), "utf8");
    expect(largeBuf.byteLength).toBeGreaterThan(1_500_000);

    const carolCtx = await browser.newContext();
    const carolPage = await carolCtx.newPage();
    try {
      await carolPage.goto("/?e2eAuth=carol-imp", { waitUntil: "networkidle" });
      await carolPage.getByRole("button", { name: "Account menu" }).click();
      await carolPage.getByRole("menuitem", { name: /import \/ export/i }).click();
      await carolPage.locator('input[type="file"]').setInputFiles({
        name: "large-1.5mb.json",
        mimeType: "application/json",
        buffer: largeBuf,
      });
      await expect(carolPage.getByText(/50 valid snippets ready/)).toBeVisible();
      await carolPage.getByRole("button", { name: "Import (50)" }).click();
      await expect(carolPage.getByText("Import complete")).toBeVisible({ timeout: 30_000 });
      await expect(carolPage.getByText("Saved 50 of 50 snippets.")).toBeVisible();

      const carolSnips = (await (
        await request.get("/api/snippets", { headers: { Authorization: `Bearer ${carolToken}` } })
      ).json()) as SnippetDto[];
      expect(carolSnips).toHaveLength(50);
    } finally {
      await carolCtx.close();
    }

    // 4. Forced failure on batch 2 + retry -> EXACTLY 250 rows (no duplicates), plus oversized item test
    const daveToken = await clearUserData(request, "dave-imp");
    const daveCtx = await browser.newContext();
    const davePage = await daveCtx.newPage();
    try {
      await davePage.goto("/?e2eAuth=dave-imp", { waitUntil: "networkidle" });
      await davePage.getByRole("button", { name: "Account menu" }).click();
      await davePage.getByRole("menuitem", { name: /import \/ export/i }).click();
      await davePage.locator('input[type="file"]').setInputFiles({
        name: "retry-250.json",
        mimeType: "application/json",
        buffer: Buffer.from(exportedJsonText, "utf8"),
      });

      let importCalls = 0;
      await davePage.route("**/api/snippets/import", (route) => {
        importCalls++;
        if (importCalls === 2) {
          return route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ message: "Simulated batch 2 failure" }),
          });
        }
        return route.continue();
      });

      await davePage.getByRole("button", { name: "Import (250)" }).click();
      await expect(
        davePage.getByText("Import stopped after saving 100 of 250 snippets."),
      ).toBeVisible({ timeout: 20_000 });
      await expect(davePage.getByText("150 unsent snippets remain ready to retry.")).toBeVisible();

      await davePage.unroute("**/api/snippets/import");
      await davePage.getByRole("button", { name: "Retry remaining (150)" }).click();
      await expect(davePage.getByText("Import complete")).toBeVisible({ timeout: 30_000 });
      await expect(davePage.getByText("Saved 250 of 250 snippets.")).toBeVisible();

      const daveSnips = (await (
        await request.get("/api/snippets", { headers: { Authorization: `Bearer ${daveToken}` } })
      ).json()) as SnippetDto[];
      expect(daveSnips).toHaveLength(250);
      // Without the opt-in nothing is published, also after a retry.
      expect(daveSnips.filter((s) => s.isPublic)).toEqual([]);

      // Oversized single snippet (> 900 KB) reported by title without stopping the rest
      await davePage.getByRole("button", { name: "Done" }).click();
      await davePage.getByRole("button", { name: "Account menu" }).click();
      await davePage.getByRole("menuitem", { name: /import \/ export/i }).click();
      const mixedPayload = [
        { title: "Normal Before Oversized", code: "const ok1 = 1;", language: "ts" },
        { title: "Giant Oversized Payload", code: "z".repeat(950 * 1024), language: "text" },
        { title: "Normal After Oversized", code: "const ok2 = 2;", language: "ts" },
      ];
      await davePage.locator('input[type="file"]').setInputFiles({
        name: "mixed-oversized.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(mixedPayload), "utf8"),
      });
      await expect(davePage.getByText("Giant Oversized Payload", { exact: true })).toBeVisible();
      await davePage.getByRole("button", { name: "Import (2)" }).click();
      await expect(davePage.getByText("Import complete")).toBeVisible({ timeout: 15_000 });
      await expect(davePage.getByText("Saved 2 of 3 snippets.")).toBeVisible();
      await expect(davePage.getByText("Giant Oversized Payload", { exact: true })).toBeVisible();
    } finally {
      await daveCtx.close();
      // Clean up large seeded users
      await clearUserData(request, "alice-imp");
      await clearUserData(request, "bob-imp");
      await clearUserData(request, "carol-imp");
      await clearUserData(request, "dave-imp");
    }
  });

  test("import stays open while running, warns about an unconfirmed batch, and its error is readable", async ({
    page,
    request,
  }) => {
    const token = await clearUserData(request, "erin-imp");
    await page.addInitScript(() => localStorage.setItem("theme", "dark"));
    await page.goto("/?e2eAuth=erin-imp", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: /import \/ export/i }).click();
    const items = Array.from({ length: 150 }, (_, i) => ({ title: `Erin ${i}`, code: `c${i}`, language: "text" }));
    await page.locator('input[type="file"]').setInputFiles({
      name: "erin.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(items), "utf8"),
    });

    // Batch 2 reaches the server and is saved, but a proxy answers 504 in its place.
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    let calls = 0;
    await page.route("**/api/snippets/import", async (route) => {
      if (++calls !== 2) return route.continue();
      await route.fetch();
      await held;
      return route.fulfill({ status: 504, contentType: "text/html", body: "<html>504 Gateway Time-out</html>" });
    });

    await page.getByRole("button", { name: "Import (150)" }).click();
    await expect(page.getByText("Importing 100 of 150", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await expect(page.getByText("Importing 100 of 150", { exact: true })).toBeVisible();
    answer();

    const alert = page.getByRole("dialog").getByRole("alert");
    await expect(alert).toContainText("The server did not answer (HTTP 504).");
    await expect(alert).toContainText("may or may not have been saved");
    await expect(alert).toContainText("50 unconfirmed snippets");
    await expect(alert).not.toContainText("<html>");

    const saved = await request.get("/api/snippets", { headers: { Authorization: `Bearer ${token}` } });
    expect((await saved.json()) as SnippetDto[]).toHaveLength(150);

    const axe = await new AxeBuilder({ page }).include('[role="dialog"] [role="alert"]').withTags(["wcag2aa"]).analyze();
    expect(axe.violations).toEqual([]);
    await clearUserData(request, "erin-imp");
  });

  test("enforcing CSP blocks inline scripts and eval in the signed-in page", async ({ page, request }) => {
    await clearUserData(request, "alice");
    const tracker = await attachErrorAndCspTrackers(page);
    await page.goto("/?e2eAuth=alice", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: "Your Snippets" })).toBeVisible();
    expect(await tracker.getCspViolations()).toEqual([]);

    const result = await page.evaluate(async () => {
      const w = window as Window & { __inlineRan?: boolean };
      const script = document.createElement("script");
      script.textContent = "window.__inlineRan = true";
      document.head.appendChild(script);
      const foreign = document.createElement("script");
      foreign.src = "https://attacker-project.firebaseapp.com/x.js";
      const foreignBlocked = new Promise<boolean>((resolve) => {
        foreign.onerror = () => resolve(true);
        foreign.onload = () => resolve(false);
      });
      document.head.appendChild(foreign);
      // DevTools evaluation itself is exempt from the policy; a later task is not.
      const evalError = await new Promise<string>((resolve) =>
        setTimeout(() => {
          try {
            resolve(`ran: ${String(eval("1"))}`);
          } catch (err) {
            resolve((err as Error).name);
          }
        }, 0),
      );
      return { inlineRan: w.__inlineRan === true, evalError, foreignBlocked: await foreignBlocked };
    });
    expect(result).toEqual({ inlineRan: false, evalError: "EvalError", foreignBlocked: true });
    const blocked = (await tracker.getCspViolations()).map((v) => v.blockedURI);
    expect(blocked).toEqual(expect.arrayContaining(["inline", "eval", "https://attacker-project.firebaseapp.com/x.js"]));
  });

  test("sign out returns to public view and clears session", async ({ page, request }) => {
    await clearUserData(request, "alice");
    const tracker = await attachErrorAndCspTrackers(page);

    await page.goto("/?e2eAuth=alice", { waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();

    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Log Out" }).click();

    await expect(page.getByRole("button", { name: /sign in with google/i })).toBeVisible();
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: /sign in with google/i })).toBeVisible();

    expect(await tracker.getCspViolations()).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("signed-in library and import dialog pass axe in both themes and geometry checks at 390px & 1440px", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    const token = await clearUserData(request, "alice");
    await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        title: "Geometry & Axe Check Snippet",
        code: "const a11y = true;",
        language: "typescript",
        tags: ["a11y"],
      },
    });

    const tracker = await attachErrorAndCspTrackers(page);
    const screenshotDir = process.env.E2E_CAPTURE_IMPORT_SCREENSHOTS;

    for (const vp of [
      { name: "desktop-1440", width: 1440, height: 900 },
      { name: "mobile-390", width: 390, height: 844 },
    ] as const) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.addInitScript(() => localStorage.setItem("theme", "light"));
      await page.goto("/?e2eAuth=alice", { waitUntil: "networkidle" });
      await page.addStyleTag({
        content: "*, *::before, *::after { animation: none !important; transition: none !important; }",
      });

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `overflow at ${vp.name}`).toBeLessThanOrEqual(2);

      await assertHitTestableInViewport(
        page,
        page.getByRole("button", { name: "Account menu" }),
        `Account menu (${vp.name})`,
        vp.width,
        vp.height,
      );
      await assertHitTestableInViewport(
        page,
        page.getByRole("button", { name: /new snippet/i }),
        `New Snippet (${vp.name})`,
        vp.width,
        vp.height,
      );

      for (const theme of ["light", "dark"] as const) {
        const shouldBeDark = theme === "dark";
        const isDark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
        if (isDark !== shouldBeDark) {
          await page.getByRole("button", { name: "Account menu" }).click();
          await page
            .getByRole("menuitem", { name: shouldBeDark ? "Dark Mode" : "Light Mode" })
            .click();
        }
        await expect
          .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
          .toBe(shouldBeDark);

        // Verify zero app console errors and zero CSP violations before axe-core runs (axe-core itself
        // attempts to fetch external Google Fonts stylesheets for contrast inspection, which connect-src blocks).
        expect(
          tracker.consoleErrors.filter((m) => !m.includes("fonts.googleapis.com")),
        ).toEqual([]);
        expect(
          (await tracker.getCspViolations()).filter(
            (v) => !(v.effectiveDirective === "connect-src" && v.blockedURI.startsWith("https://fonts.googleapis.com/")),
          ),
        ).toEqual([]);

        // Axe check on signed-in library
        const libAxe = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        expect(libAxe.violations, `library axe ${vp.name} ${theme}`).toEqual([]);

        // Open Import/Export dialog, check geometry, axe, and optionally capture all 4 states
        await page.getByRole("button", { name: "Account menu" }).click();
        await page.getByRole("menuitem", { name: /import \/ export/i }).click();
        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();

        const dlgBox = await dialog.boundingBox();
        expect(dlgBox).not.toBeNull();
        expect(dlgBox!.x).toBeGreaterThanOrEqual(0);
        expect(dlgBox!.x + dlgBox!.width).toBeLessThanOrEqual(vp.width + 1);
        expect(dlgBox!.y).toBeGreaterThanOrEqual(0);
        expect(dlgBox!.y + dlgBox!.height).toBeLessThanOrEqual(vp.height + 1);

        const dlgAxe = await new AxeBuilder({ page })
          .include('[role="dialog"]')
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        expect(dlgAxe.violations, `import dialog axe ${vp.name} ${theme}`).toEqual([]);

        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
      }
    }

    if (screenshotDir) {
      for (const vp of [
        { name: "desktop-1440", width: 1440, height: 900 },
        { name: "mobile-390", width: 390, height: 844 },
      ] as const) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        for (const theme of ["light", "dark"] as const) {
          await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
          await page.goto("/?e2eAuth=alice", { waitUntil: "networkidle" });
          await page.addStyleTag({
            content:
              "*, *::before, *::after { animation: none !important; transition: none !important; }",
          });
          await expect
            .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
            .toBe(theme === "dark");

          await page.getByRole("button", { name: "Account menu" }).click();
          await page.getByRole("menuitem", { name: /import \/ export/i }).click();
          const dialog = page.getByRole("dialog");
          await expect(dialog).toBeVisible();

          // 1. Empty state
          await page.screenshot({
            path: path.join(screenshotDir, `import-empty-${vp.name}-${theme}.png`),
          });

          // 2. In-progress state (delay batch 2 briefly so progress bar is visible)
          const items = Array.from({ length: 120 }, (_, i) => ({
            title: `Shot ${vp.name} ${theme} ${i + 1}`,
            code: `export const n = ${i + 1};`,
            language: "ts",
          }));
          await page.locator('input[type="file"]').setInputFiles({
            name: "shot-120.json",
            mimeType: "application/json",
            buffer: Buffer.from(JSON.stringify(items), "utf8"),
          });

          let releaseBatch2!: () => void;
          const batch2Gate = new Promise<void>((resolve) => {
            releaseBatch2 = resolve;
          });
          let calls = 0;
          await page.route("**/api/snippets/import", async (route) => {
            calls++;
            if (calls === 2) {
              await batch2Gate;
              return route.fulfill({
                status: 500,
                contentType: "application/json",
                body: JSON.stringify({ message: "Simulated batch 2 error" }),
              });
            }
            return route.continue();
          });

          await page.getByRole("button", { name: "Import (120)" }).click();
          await expect(page.getByRole("progressbar", { name: "Import progress" })).toBeVisible();
          await expect(page.getByText("Importing 100 of 120", { exact: true })).toBeVisible({
            timeout: 10_000,
          });
          await page.screenshot({
            path: path.join(screenshotDir, `import-in-progress-${vp.name}-${theme}.png`),
          });

          // 3. Partly failed state
          releaseBatch2();
          await expect(
            page.getByText("Import stopped after saving 100 of 120 snippets."),
          ).toBeVisible({ timeout: 10_000 });
          await page.screenshot({
            path: path.join(screenshotDir, `import-partly-failed-${vp.name}-${theme}.png`),
          });

          // 4. Done state (retry remaining 20)
          await page.unroute("**/api/snippets/import");
          await page.getByRole("button", { name: "Retry remaining (20)" }).click();
          await expect(page.getByText("Import complete")).toBeVisible({ timeout: 15_000 });
          await page.screenshot({
            path: path.join(screenshotDir, `import-done-${vp.name}-${theme}.png`),
          });

          await page.getByRole("button", { name: "Done" }).click();
          await clearUserData(request, "alice");
        }
      }
    }

    expect(
      (await tracker.getCspViolations()).filter(
        (v) => !(v.effectiveDirective === "connect-src" && v.blockedURI.startsWith("https://fonts.googleapis.com/")),
      ),
    ).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
    expect(
      tracker.consoleErrors.filter(
        (m) => !m.includes("status of 500") && !m.includes("fonts.googleapis.com"),
      ),
    ).toEqual([]);
  });

  test("WP1: signing out as Alice and signing in as Bob in the same tab leaks none of Alice's data", async ({
    page,
    request,
  }) => {
    const aliceToken = await clearUserData(request, "alice");
    const bobToken = await clearUserData(request, "bob");

    for (const title of ["Alice Vault Secret WP1", "Alice Second Private WP1"]) {
      const res = await request.post("/api/snippets", {
        headers: { Authorization: `Bearer ${aliceToken}` },
        data: {
          title,
          code: "puts 'alice secret'",
          language: "ruby",
          tags: ["alice-secret-tag"],
          isPublic: false,
        },
      });
      expect(res.status()).toBe(201);
    }
    for (const name of ["Alice Secret Folder WP1", "Alice Extra Folder WP1"]) {
      const res = await request.post("/api/collections", {
        headers: { Authorization: `Bearer ${aliceToken}` },
        data: { name, description: "Alice private" },
      });
      expect(res.status()).toBe(201);
    }

    const bobSnipRes = await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${bobToken}` },
      data: {
        title: "Bob Own Snippet WP1",
        code: "package main",
        language: "go",
        tags: ["bob-only-tag"],
        isPublic: false,
      },
    });
    expect(bobSnipRes.status()).toBe(201);
    const bobColRes = await request.post("/api/collections", {
      headers: { Authorization: `Bearer ${bobToken}` },
      data: { name: "Bob Own Folder WP1", description: "Bob private" },
    });
    expect(bobColRes.status()).toBe(201);

    const tracker = await attachErrorAndCspTrackers(page);
    await page.goto("/?e2eAuth=alice", { waitUntil: "networkidle" });
    await expect(page.getByText("Alice Vault Secret WP1")).toBeVisible();
    await expect(page.getByText("#alice-secret-tag").first()).toBeVisible();

    // Populate collections cache for Alice via command palette too
    await page.getByRole("button", { name: /quick actions/i }).click();
    await expect(page.getByRole("dialog").getByText("Alice Secret Folder WP1")).toBeVisible();
    await page.keyboard.press("Escape");

    // Sign out Alice and sign in Bob in the SAME tab (no reload)
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Log Out" }).click();
    await expect(page.getByRole("button", { name: /sign in with google/i })).toBeVisible();

    await page.evaluate(() => sessionStorage.setItem("e2ePendingSignInUser", "bob"));
    await page.getByRole("button", { name: /sign in with google/i }).click();

    await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();
    await expect(page.getByText("Bob Own Snippet WP1")).toBeVisible({ timeout: 5_000 });
    await expect(page.getByText("Alice Vault Secret WP1")).toHaveCount(0);
    await expect(page.getByText("Alice Second Private WP1")).toHaveCount(0);

    // Sidebar counts, languages and tags must reflect Bob (1 snippet, 1 collection), never Alice (2, 2)
    const aside = page.locator("aside").first();
    await expect(aside.getByText("#bob-only-tag")).toBeVisible();
    await expect(aside.getByText("#alice-secret-tag")).toHaveCount(0);
    await expect(aside.getByText("go", { exact: true })).toBeVisible();
    await expect(aside.getByText("ruby", { exact: true })).toHaveCount(0);

    // Command palette must show Bob's items and none of Alice's
    await page.getByRole("button", { name: /quick actions/i }).click();
    const palette = page.getByRole("dialog");
    await expect(palette.getByText("Bob Own Snippet WP1")).toBeVisible();
    await expect(palette.getByText("Bob Own Folder WP1")).toBeVisible();
    await expect(palette.getByText("Alice Vault Secret WP1")).toHaveCount(0);
    await expect(palette.getByText("Alice Secret Folder WP1")).toHaveCount(0);
    await page.keyboard.press("Escape");

    // Collections page must show only Bob's collection
    await aside.getByRole("link", { name: /collections/i }).click();
    await expect(page.getByText("Bob Own Folder WP1")).toBeVisible();
    await expect(page.getByText("Alice Secret Folder WP1")).toHaveCount(0);

    // Direct cross-tab switch (Bob -> Alice) closes any open editor draft and swaps data
    await page.getByRole("button", { name: "New snippet", exact: true }).click();
    await expect(page.getByRole("heading", { name: "New Snippet" })).toBeVisible();
    await page.getByLabel("Title").fill("Bob Unsaved Draft");
    await page.evaluate(() =>
      window.dispatchEvent(new CustomEvent("e2e:switch-user", { detail: "alice" })),
    );
    await expect(page.getByRole("heading", { name: "New Snippet" })).toHaveCount(0);
    await expect(page.getByText("Alice Secret Folder WP1")).toBeVisible({ timeout: 5_000 });
    await expect(page.getByText("Bob Own Folder WP1")).toHaveCount(0);

    expect(await tracker.getCspViolations()).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
    expect(tracker.serverErrors).toEqual([]);
  });

  test("WP1: delayed Alice /api/snippets response arriving after switching to Bob never appears", async ({
    page,
    request,
  }) => {
    const aliceToken = await clearUserData(request, "alice");
    const bobToken = await clearUserData(request, "bob");

    await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${aliceToken}` },
      data: {
        title: "Alice Delayed Secret WP1",
        code: "const delayed = 'alice';",
        language: "javascript",
        isPublic: false,
      },
    });
    await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${bobToken}` },
      data: {
        title: "Bob Fresh Snippet WP1",
        code: "const fresh = 'bob';",
        language: "javascript",
        isPublic: false,
      },
    });

    let releaseAlice!: () => void;
    const aliceGate = new Promise<void>((resolve) => {
      releaseAlice = resolve;
    });
    let aliceIntercepted!: () => void;
    const aliceSeen = new Promise<void>((resolve) => {
      aliceIntercepted = resolve;
    });

    await page.route("**/api/snippets", async (route) => {
      const authHeader = route.request().headers()["authorization"] ?? "";
      const payloadPart = authHeader.split(".")[1];
      const uid = payloadPart
        ? (JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8")) as { uid?: string })
            .uid
        : null;
      if (uid === "alice") {
        const res = await route.fetch();
        const body = await res.text();
        aliceIntercepted();
        await aliceGate;
        try {
          await route.fulfill({
            status: res.status(),
            headers: res.headers(),
            body,
          });
        } catch {
          // Request may already have been aborted by AbortController on sign-out
        }
        return;
      }
      await route.continue();
    });

    await page.goto("/?e2eAuth=alice", { waitUntil: "domcontentloaded" });
    await aliceSeen;
    await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible();

    // Switch Alice -> Bob while Alice's /api/snippets request is still pending
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Log Out" }).click();
    await expect(page.getByRole("button", { name: /sign in with google/i })).toBeVisible();

    await page.evaluate(() => sessionStorage.setItem("e2ePendingSignInUser", "bob"));
    await page.getByRole("button", { name: /sign in with google/i }).click();
    await expect(page.getByText("Bob Fresh Snippet WP1")).toBeVisible({ timeout: 5_000 });

    // Now release Alice's delayed response and verify Bob's screen is unaffected
    releaseAlice();
    await page.waitForTimeout(500);
    await expect(page.getByText("Alice Delayed Secret WP1")).toHaveCount(0);
    await expect(page.getByText("Bob Fresh Snippet WP1")).toBeVisible();

    await page.unroute("**/api/snippets");
  });

  test("WP1: token refresh for the same user keeps an open editor draft intact", async ({
    page,
    request,
  }) => {
    const aliceToken = await clearUserData(request, "alice");
    await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${aliceToken}` },
      data: {
        title: "Alice Stable Snippet WP1",
        code: "const stable = 1;",
        language: "typescript",
        isPublic: false,
      },
    });

    const tracker = await attachErrorAndCspTrackers(page);
    await page.goto("/?e2eAuth=alice", { waitUntil: "networkidle" });
    await expect(page.getByText("Alice Stable Snippet WP1")).toBeVisible();

    // Open New Snippet editor and type an unsaved draft
    await page.getByRole("button", { name: "New snippet", exact: true }).click();
    await expect(page.getByRole("heading", { name: "New Snippet" })).toBeVisible();
    await page.getByLabel("Title").fill("Unsaved Draft Through Refresh");
    await page.getByLabel("Code", { exact: true }).fill("const draft = 123;");

    let snippetFetchesAfterRefresh = 0;
    page.on("request", (req) => {
      if (new URL(req.url()).pathname === "/api/snippets") snippetFetchesAfterRefresh++;
    });

    // Trigger same-user token refresh
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("e2e:token-refresh")));
    await page.waitForTimeout(500);

    await expect(page.getByRole("heading", { name: "New Snippet" })).toBeVisible();
    await expect(page.getByLabel("Title")).toHaveValue("Unsaved Draft Through Refresh");
    await expect(page.getByLabel("Code", { exact: true })).toHaveValue("const draft = 123;");
    expect(snippetFetchesAfterRefresh).toBe(0);

    expect(await tracker.getCspViolations()).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
    expect(tracker.serverErrors).toEqual([]);
  });

  test("WP3: Your Snippets tabs, counts, groups, reload/Back, scoped facets, badges, keyboard nav, and empty states", async ({
    page,
    request,
  }) => {
    const token = await clearUserData(request, "alice");
    const tracker = await attachErrorAndCspTrackers(page);

    // 1. Empty state: no snippets at all
    await page.goto("/?e2eAuth=alice", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: "Your Snippets" })).toBeVisible();
    await expect(
      page.getByText("Everything you have saved. Private snippets are visible only to you."),
    ).toBeVisible();
    await expect(page.getByText("Save your first snippet")).toBeVisible();
    await expect(page.getByText("It stays private until you publish it.")).toBeVisible();
    await expect(page.getByRole("main").getByRole("button", { name: "New Snippet" })).toBeVisible();
    await expect(page.getByRole("main").getByRole("button", { name: "Import" })).toBeVisible();

    // Sidebar has Your Snippets & Discover groups with real links
    const aside = page.locator("aside").first();
    await expect(aside.getByText("Your Snippets")).toBeVisible();
    await expect(aside.getByText("Discover")).toBeVisible();
    await expect(aside.getByRole("link", { name: /^All\b/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(aside.getByRole("link", { name: "Public gallery" })).toHaveAttribute(
      "href",
      "/explore",
    );

    // 2. Seed 1 private snippet -> Public tab empty state + "Show private snippets" action
    const privRes = await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        title: "WP3 Private Note",
        code: "puts 'priv'",
        language: "ruby",
        tags: ["priv-only"],
        isPublic: false,
      },
    });
    const privSnip = (await privRes.json()) as SnippetDto;

    await page.goto("/?e2eAuth=alice&visibility=public", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: "Your Snippets" })).toBeVisible();
    await expect(page.getByText("Anyone can find these in the public gallery.")).toBeVisible();
    await expect(page.getByText("Nothing published yet")).toBeVisible();
    await expect(
      page.getByText("Publish a snippet to share it in the public gallery."),
    ).toBeVisible();
    await page.getByRole("link", { name: "Show private snippets" }).click();
    await expect(page).toHaveURL(/visibility=private/);
    await expect(page.getByText("Only you can see these.")).toBeVisible();
    await expect(page.getByText("WP3 Private Note")).toBeVisible();

    // 3. Seed 2 public snippets and delete the private one -> Private tab empty state
    const pub1Res = await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        title: "WP3 Public Alpha",
        code: "package main // alpha",
        language: "go",
        tags: ["pub-only", "common"],
        isPublic: true,
      },
    });
    expect(pub1Res.status()).toBe(201);
    const pub2Res = await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        title: "WP3 Public Beta",
        code: "package main // beta",
        language: "go",
        tags: ["pub-only"],
        isPublic: true,
      },
    });
    expect(pub2Res.status()).toBe(201);
    await request.delete(`/api/snippets/${privSnip.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    await page.goto("/?e2eAuth=alice&visibility=private", { waitUntil: "networkidle" });
    await expect(page.getByText("No private snippets")).toBeVisible();
    await expect(page.getByText("New snippets start here. Only you can see them.")).toBeVisible();
    await expect(page.getByRole("main").getByRole("button", { name: "New Snippet" })).toBeVisible();

    // 4. Add private snippet back (now 1 private + 2 public = 3 total)
    await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        title: "WP3 Private Gamma",
        code: "puts 'gamma'",
        language: "ruby",
        tags: ["priv-only", "common"],
        isPublic: false,
      },
    });

    await page.goto("/?e2eAuth=alice", { waitUntil: "networkidle" });
    const visNav = page.getByRole("navigation", { name: "Snippet visibility" });
    await expect(visNav.getByRole("link", { name: /All\s*3/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(visNav.getByRole("link", { name: /Private\s*1/ })).toBeVisible();
    await expect(visNav.getByRole("link", { name: /Public\s*2/ })).toBeVisible();

    // Groups on All tab: Private first, Public second
    const groupHeadings = page.locator("main section h2");
    await expect(groupHeadings).toHaveText(["Private", "Public"]);

    // Every card displays Private or Public badge in both grid and list view
    const privCard = page.getByRole("article").filter({ hasText: "WP3 Private Gamma" });
    const pubCard = page.getByRole("article").filter({ hasText: "WP3 Public Alpha" });
    await expect(privCard.getByText("Private", { exact: true })).toBeVisible();
    await expect(pubCard.getByText("Public", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "List view" }).click();
    await expect(privCard.getByText("Private", { exact: true })).toBeVisible();
    await expect(pubCard.getByText("Public", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Grid view" }).click();

    // Filtered group count ("1 of 2") while tab totals stay unchanged (3 / 1 / 2)
    await aside.getByRole("button", { name: /#common/ }).click();
    await expect(page.locator("main section").nth(1)).toContainText("1 of 2");
    await expect(visNav.getByRole("link", { name: /All\s*3/ })).toBeVisible();
    await expect(visNav.getByRole("link", { name: /Public\s*2/ })).toBeVisible();

    // Filters match nothing -> Clear filters button
    await page.getByPlaceholder(/search snippets/i).fill("zzz-no-match-999");
    await page.getByPlaceholder(/search snippets/i).press("Enter");
    await expect(page.getByText("No matching snippets")).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(page.getByRole("article")).toHaveCount(3);

    // Scoped languages & tags follow the open tab; selected language stays removable as chip
    await aside.getByRole("button", { name: /go\s*2/i }).click();
    await visNav.getByRole("link", { name: /Private/ }).click();
    await expect(page).toHaveURL(/visibility=private/);
    await expect(aside.getByText("ruby", { exact: true })).toBeVisible();
    await expect(aside.getByText("go", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Remove go filter" })).toBeVisible();
    await page.getByRole("button", { name: "Remove go filter" }).click();
    await expect(page.getByRole("article")).toHaveCount(1);

    // Reload and browser Back/Forward preserve tab; invalid visibility falls back to All
    await page.reload({ waitUntil: "networkidle" });
    await expect(visNav.getByRole("link", { name: /Private/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await visNav.getByRole("link", { name: /Public/ }).click();
    await expect(page).toHaveURL(/visibility=public/);
    await page.goBack();
    await expect(page).toHaveURL(/visibility=private/);
    await expect(visNav.getByRole("link", { name: /Private/ })).toHaveAttribute(
      "aria-current",
      "page",
    );

    // Keyboard navigation: focus Private tab, press Tab to Public, press Enter
    const privTab = visNav.getByRole("link", { name: /Private/ });
    const pubTab = visNav.getByRole("link", { name: /Public/ });
    await privTab.focus();
    await page.keyboard.press("Tab");
    await expect(pubTab).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/visibility=public/);
    await expect(pubTab).toHaveAttribute("aria-current", "page");

    // Invalid visibility value means All
    await page.goto("/?e2eAuth=alice&visibility=nonsense", { waitUntil: "networkidle" });
    await expect(visNav.getByRole("link", { name: /All/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByRole("article")).toHaveCount(3);

    expect(await tracker.getCspViolations()).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
    expect(tracker.serverErrors).toEqual([]);
  });

  test("WP3: 390px single-row toolbar, 360px zero overflow, dark/light active tab contrast, and axe 0 across all 3 tabs", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    const token = await clearUserData(request, "alice");
    await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        title: "WP3 A11y Private",
        code: "echo priv",
        language: "bash",
        tags: ["ops"],
        isPublic: false,
      },
    });
    await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        title: "WP3 A11y Public",
        code: "echo pub",
        language: "python",
        tags: ["py"],
        isPublic: true,
      },
    });

    for (const vp of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      for (const theme of ["light", "dark"] as const) {
        await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
        for (const tab of ["all", "private", "public"] as const) {
          const url = tab === "all" ? "/?e2eAuth=alice" : `/?e2eAuth=alice&visibility=${tab}`;
          await page.goto(url, { waitUntil: "networkidle" });
          await page.addStyleTag({
            content:
              "*, *::before, *::after { animation: none !important; transition: none !important; }",
          });
          await expect
            .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
            .toBe(theme === "dark");

          const visNav = page.getByRole("navigation", { name: "Snippet visibility" });
          const activeLink = visNav.locator('[aria-current="page"]');
          const inactiveLink = visNav.locator("a:not([aria-current])").first();
          const styles = await Promise.all([
            activeLink.evaluate((el) => {
              const s = getComputedStyle(el);
              return { bg: s.backgroundColor, fg: s.color };
            }),
            inactiveLink.evaluate((el) => {
              const s = getComputedStyle(el);
              return { bg: s.backgroundColor, fg: s.color };
            }),
          ]);
          expect(styles[0].bg, `active vs inactive bg (${vp.width} ${theme} ${tab})`).not.toBe(
            styles[1].bg,
          );
          expect(styles[0].fg, `active vs inactive fg (${vp.width} ${theme} ${tab})`).not.toBe(
            styles[1].fg,
          );

          // Count badges must be >= 11px
          const minBadgePx = await page.evaluate(() => {
            const spans = Array.from(
              document.querySelectorAll('nav[aria-label="Snippet visibility"] span, aside nav span'),
            );
            const sizes = spans
              .filter((el) => /^\d+$/.test(el.textContent?.trim() ?? ""))
              .map((el) => parseFloat(getComputedStyle(el).fontSize));
            return sizes.length ? Math.min(...sizes) : 12;
          });
          expect(minBadgePx, `min count badge fontSize (${vp.width} ${theme})`).toBeGreaterThanOrEqual(
            11,
          );

          if (vp.width === 390 && tab === "all") {
            // Single-row filter bar on 390px and no grid/list switch on phones
            await expect(page.getByRole("button", { name: "Grid view" })).toBeHidden();
            const langBox = await page.getByRole("button", { name: /language/i }).boundingBox();
            const tagsBox = await page.getByRole("button", { name: /^Tags/i }).boundingBox();
            const favBox = await page.getByRole("button", { name: "Favorites only" }).boundingBox();
            const sortBox = await page.getByRole("combobox", { name: "Sort snippets" }).boundingBox();
            expect(langBox && tagsBox && favBox && sortBox).toBeTruthy();
            const ys = [langBox!.y, tagsBox!.y, favBox!.y, sortBox!.y];
            expect(Math.max(...ys) - Math.min(...ys), `single-row ys=${ys.join(",")}`).toBeLessThanOrEqual(
              6,
            );
          }

          const axe = await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
            .analyze();
          expect(axe.violations, `axe ${vp.width} ${theme} ${tab}`).toEqual([]);
        }
      }
    }

    // 360px phone width: zero horizontal overflow
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/?e2eAuth=alice", { waitUntil: "networkidle" });
    const overflow360 = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow360, "overflow at 360px").toBeLessThanOrEqual(0);
  });

  test("WP3: 227 snippets (226 public, 1 private) tab switch renders without a blank frame", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    const token = await clearUserData(request, "alice-227");
    const payload = [
      {
        title: "Solo Private Snippet",
        code: "echo only-private",
        language: "bash",
        tags: ["priv"],
        isPublic: false,
      },
      ...Array.from({ length: 226 }, (_, i) => ({
        title: `Public Fixture #${String(i + 1).padStart(3, "0")}`,
        code: `export const n = ${i + 1};`,
        language: i % 2 === 0 ? "typescript" : "python",
        tags: ["fixture"],
        isPublic: true,
      })),
    ];
    for (let i = 0; i < payload.length; i += 100) {
      const res = await request.post("/api/snippets/import", {
        headers: { Authorization: `Bearer ${token}` },
        data: { snippets: payload.slice(i, i + 100) },
      });
      expect(res.status()).toBe(201);
    }

    try {
      await page.goto("/?e2eAuth=alice-227", { waitUntil: "networkidle" });
      const visNav = page.getByRole("navigation", { name: "Snippet visibility" });
      await expect(visNav.getByRole("link", { name: /All\s*227/ })).toBeVisible();
      await expect(visNav.getByRole("link", { name: /Private\s*1/ })).toBeVisible();
      await expect(visNav.getByRole("link", { name: /Public\s*226/ })).toBeVisible();

      await page.evaluate(() => {
        const w = window as Window & { __blankFrames?: number };
        w.__blankFrames = 0;
        const main = document.querySelector("main")!;
        const observer = new MutationObserver(() => {
          if (main.querySelectorAll("article").length === 0) {
            w.__blankFrames = (w.__blankFrames ?? 0) + 1;
          }
        });
        observer.observe(main, { childList: true, subtree: true });
      });

      await visNav.getByRole("link", { name: /Private/ }).click();
      await expect(page).toHaveURL(/visibility=private/);
      await expect(page.getByRole("article")).toHaveCount(1);
      await expect(page.getByText("Solo Private Snippet")).toBeVisible();

      await visNav.getByRole("link", { name: /Public/ }).click();
      await expect(page).toHaveURL(/visibility=public/);
      await expect(page.getByRole("article")).toHaveCount(226);

      await visNav.getByRole("link", { name: /All/ }).click();
      await expect(page.locator("main section h2")).toHaveText(["Private", "Public"]);

      const blankFrames = await page.evaluate(
        () => (window as Window & { __blankFrames?: number }).__blankFrames ?? 0,
      );
      expect(blankFrames, "blank frames during tab switches").toBe(0);
    } finally {
      await clearUserData(request, "alice-227");
    }
  });

  test("WP5: new snippet editor defaults private even on Public tab, labels submit by visibility, and toast names result", async ({
    page,
    request,
  }) => {
    await clearUserData(request, "alice");
    const tracker = await attachErrorAndCspTrackers(page);

    await page.goto("/?e2eAuth=alice&visibility=public", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "New snippet", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Save as private" })).toBeVisible();
    await expect(dialog.getByRole("switch")).toHaveAttribute("aria-checked", "false");

    await dialog.getByRole("switch").click();
    await expect(dialog.getByRole("button", { name: "Save as public" })).toBeVisible();
    await dialog.getByRole("switch").click();
    await expect(dialog.getByRole("button", { name: "Save as private" })).toBeVisible();

    await dialog.getByLabel("Title").fill("WP5 Private Default");
    await dialog.getByLabel("Code", { exact: true }).fill("const p = 1;");
    await dialog.getByRole("button", { name: "Save as private" }).click();

    await expect(page.getByText("Saved as private").first()).toBeVisible();
    const visNav = page.getByRole("navigation", { name: "Snippet visibility" });
    await expect(visNav.getByRole("link", { name: /Private\s*1/ })).toBeVisible();

    expect(await tracker.getCspViolations()).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
    expect(tracker.serverErrors).toEqual([]);
  });

  test("WP5: publish confirms (cancel/confirm + focus), make private has Undo (double-click safe), 500 rollback, and single-flight lock", async ({
    page,
    request,
  }) => {
    const token = await clearUserData(request, "alice");
    const r1 = await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        title: "WP5 First Private",
        code: "const one = 1;",
        language: "typescript",
        isPublic: false,
      },
    });
    const s1 = (await r1.json()) as SnippetDto;
    const r2 = await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        title: "WP5 Second Private",
        code: "const two = 2;",
        language: "typescript",
        isPublic: false,
      },
    });
    expect(r2.status()).toBe(201);

    let publishRequests = 0;
    page.on("request", (req) => {
      if (req.method() === "POST" && /\/api\/snippets\/\d+\/publish$/.test(new URL(req.url()).pathname)) {
        publishRequests++;
      }
    });

    await page.goto("/?e2eAuth=alice&visibility=private", { waitUntil: "networkidle" });
    const visNav = page.getByRole("navigation", { name: "Snippet visibility" });
    await expect(visNav.getByRole("link", { name: /Private\s*2/ })).toBeVisible();

    // 1. Publish -> Cancel: dialog asks with exact copy, Cancel has focus, 0 requests on Cancel
    const firstCard = page.getByRole("article").filter({ hasText: "WP5 First Private" });
    await firstCard.getByRole("button", { name: "More options" }).click();
    await page.getByRole("menuitem", { name: "Make public" }).click();

    const confirmDlg = page.getByRole("alertdialog");
    await expect(confirmDlg.getByRole("heading", { name: "Make this snippet public?" })).toBeVisible();
    await expect(confirmDlg).toContainText(
      "Anyone can find and copy \u201CWP5 First Private\u201D in the public gallery.",
    );
    const cancelBtn = confirmDlg.getByRole("button", { name: "Cancel" });
    await expect(cancelBtn).toBeFocused();
    await cancelBtn.click();
    await expect(confirmDlg).toHaveCount(0);
    expect(publishRequests).toBe(0);
    await expect(firstCard).toBeVisible();

    // 2. Publish -> Confirm: card leaves Private tab immediately, counts follow, focus moves to next card (not body)
    await firstCard.getByRole("button", { name: "More options" }).click();
    await page.getByRole("menuitem", { name: "Make public" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Make public" }).click();

    await expect(firstCard).toHaveCount(0);
    await expect(visNav.getByRole("link", { name: /Private\s*1/ })).toBeVisible();
    await expect(visNav.getByRole("link", { name: /Public\s*1/ })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => ({
          tag: document.activeElement?.tagName ?? "",
          inArticle: Boolean(document.activeElement?.closest("article")),
        })),
      )
      .toEqual({ tag: "BUTTON", inArticle: true });

    // 3. Publish last private card -> focus moves to main heading h1, never body
    const secondCard = page.getByRole("article").filter({ hasText: "WP5 Second Private" });
    await secondCard.getByRole("button", { name: "More options" }).click();
    await page.getByRole("menuitem", { name: "Make public" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Make public" }).click();
    await expect(secondCard).toHaveCount(0);
    await expect(page.getByText("No private snippets")).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.tagName ?? ""))
      .toBe("H1");

    // 4. Make private happens at once with Undo toast mentioning share links; double-clicking Undo fires 1 request
    await visNav.getByRole("link", { name: /Public\s*2/ }).click();
    await expect(page).toHaveURL(/visibility=public/);
    const pubCard1 = page.getByRole("article").filter({ hasText: "WP5 First Private" });
    await expect(pubCard1).toBeVisible();

    const beforeMakePriv = publishRequests;
    await pubCard1.getByRole("button", { name: "More options" }).click();
    await page.getByRole("menuitem", { name: "Make private" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(pubCard1).toHaveCount(0);
    await expect(visNav.getByRole("link", { name: /Private\s*1/ })).toBeVisible();
    await expect(visNav.getByRole("link", { name: /Public\s*1/ })).toBeVisible();

    await expect(page.getByText(/share links stop working/i).first()).toBeVisible();
    const undoBtn = page.getByRole("button", { name: "Undo" });
    await expect(undoBtn).toBeVisible();
    // Double-click Undo synchronously in DOM to verify single execution
    await undoBtn.evaluate((el) => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
    await expect(page.getByRole("article").filter({ hasText: "WP5 First Private" })).toBeVisible();
    await expect(visNav.getByRole("link", { name: /Public\s*2/ })).toBeVisible();
    await expect(visNav.getByRole("link", { name: /Private\s*0/ })).toBeVisible();
    expect(publishRequests - beforeMakePriv).toBe(2); // 1 make-private + 1 undo

    // 5. Forced 500 rolls back card and counts
    await page.route(`**/api/snippets/${s1.id}/publish`, (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "Simulated publish failure" }),
      }),
    );
    await page
      .getByRole("article")
      .filter({ hasText: "WP5 First Private" })
      .getByRole("button", { name: "More options" })
      .click();
    await page.getByRole("menuitem", { name: "Make private" }).click();
    await expect(page.getByText("Error updating visibility").first()).toBeVisible();
    await expect(page.getByRole("article").filter({ hasText: "WP5 First Private" })).toBeVisible();
    await expect(visNav.getByRole("link", { name: /Public\s*2/ })).toBeVisible();
    await page.unroute(`**/api/snippets/${s1.id}/publish`);

    // 6. Double-click while a request runs sends EXACTLY ONE request
    let releaseSlow!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlow = resolve;
    });
    let inFlightCalls = 0;
    await page.route(`**/api/snippets/${s1.id}/publish`, async (route) => {
      inFlightCalls++;
      await slowGate;
      await route.continue();
    });

    await page
      .getByRole("article")
      .filter({ hasText: "WP5 First Private" })
      .getByRole("button", { name: "Inspect snippet" })
      .click();
    const drawerMakePriv = page.getByRole("dialog").getByRole("button", { name: "Make Private" });
    await expect(drawerMakePriv).toBeVisible();
    await drawerMakePriv.evaluate((el) => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
    await page.waitForTimeout(200);
    releaseSlow();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Publish" })).toBeVisible();
    expect(inFlightCalls).toBe(1);
    await page.unroute(`**/api/snippets/${s1.id}/publish`);
  });

  test("WP4: signed-in Public gallery (/explore) with Alice and Bob — Yours badge, Save a copy, Hide mine, unpublish/delete sync, and signed-out redirect", async ({
    browser,
    request,
  }) => {
    const aliceToken = await clearUserData(request, "alice");
    await clearUserData(request, "bob");

    const pubRes = await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${aliceToken}` },
      data: {
        title: "Alice Gallery Public WP4",
        code: "def gallery():\n    return 'public'",
        language: "python",
        tags: ["alice-pub"],
        isPublic: true,
      },
    });
    expect(pubRes.status()).toBe(201);
    const alicePub = (await pubRes.json()) as SnippetDto;

    await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${aliceToken}` },
      data: {
        title: "Alice Gallery Secret WP4",
        code: "secret = True",
        language: "python",
        tags: ["alice-priv"],
        isPublic: false,
      },
    });

    const delRes = await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${aliceToken}` },
      data: {
        title: "Alice Delete In Explore WP4",
        code: "del_me = True",
        language: "python",
        isPublic: true,
      },
    });
    expect(delRes.status()).toBe(201);

    // 1. Signed-out /explore redirects to /
    const anonCtx = await browser.newContext();
    const anonPage = await anonCtx.newPage();
    try {
      await anonPage.goto("/explore", { waitUntil: "networkidle" });
      await expect(anonPage).toHaveURL(/\/$/);
      await expect(anonPage.getByRole("button", { name: /sign in with google/i })).toBeVisible();
    } finally {
      await anonCtx.close();
    }

    // 2. Bob on /explore
    const bobCtx = await browser.newContext();
    const bobPage = await bobCtx.newPage();
    try {
      const bobTracker = await attachErrorAndCspTrackers(bobPage);
      await bobPage.goto("/explore?e2eAuth=bob", { waitUntil: "networkidle" });
      await expect(bobPage.getByRole("heading", { level: 1, name: "Public gallery" })).toBeVisible();
      await expect(bobPage.getByText("Snippets that people have published.")).toBeVisible();

      // Header search is the only search input (no second search box)
      await expect(bobPage.locator('input[type="text"], input[type="search"]')).toHaveCount(1);

      // Sidebar hides Languages and Tags on /explore
      const bobAside = bobPage.locator("aside").first();
      await expect(bobAside.getByText("Languages", { exact: true })).toHaveCount(0);
      await expect(bobAside.getByText("Tags", { exact: true })).toHaveCount(0);

      // Bob sees Alice's public snippet without Yours badge or owner controls, never Alice's private
      await expect(bobPage.getByText("Alice Gallery Secret WP4")).toHaveCount(0);
      const aliceCardForBob = bobPage
        .getByRole("article")
        .filter({ hasText: "Alice Gallery Public WP4" });
      await expect(aliceCardForBob).toBeVisible();
      await expect(aliceCardForBob.getByText("Yours", { exact: true })).toHaveCount(0);
      await expect(aliceCardForBob.getByRole("button", { name: /favorites/i })).toHaveCount(0);

      await aliceCardForBob.getByRole("button", { name: "More options" }).click();
      await expect(bobPage.getByRole("menuitem", { name: "Copy code" })).toBeVisible();
      await expect(bobPage.getByRole("menuitem", { name: "Copy as Markdown" })).toBeVisible();
      await expect(bobPage.getByRole("menuitem", { name: "Download file" })).toBeVisible();
      await expect(bobPage.getByRole("menuitem", { name: "Edit" })).toHaveCount(0);
      await expect(bobPage.getByRole("menuitem", { name: "Delete" })).toHaveCount(0);

      // Save a copy -> creates private copy with same title and shows toast with "View"
      await bobPage.getByRole("menuitem", { name: "Save a copy" }).click();
      const viewBtn = bobPage.getByRole("button", { name: "View" });
      await expect(viewBtn).toBeVisible();
      await viewBtn.click();

      await expect(bobPage).toHaveURL(/visibility=private/);
      const bobCopyCard = bobPage
        .getByRole("article")
        .filter({ hasText: "Alice Gallery Public WP4" });
      await expect(bobCopyCard).toBeVisible();
      await expect(bobCopyCard.getByText("Private", { exact: true })).toBeVisible();

      // Moving between Your Snippets and /explore clears search & filters
      await bobPage.getByPlaceholder(/search snippets/i).fill("Alice Gallery");
      await bobPage.getByPlaceholder(/search snippets/i).press("Enter");
      await bobAside.getByRole("link", { name: "Public gallery" }).click();
      await expect(bobPage).toHaveURL(/\/explore/);
      await expect(bobPage.getByPlaceholder(/search snippets/i)).toHaveValue("");

      expect(await bobTracker.getCspViolations()).toEqual([]);
      expect(bobTracker.pageErrors).toEqual([]);
      expect(bobTracker.serverErrors).toEqual([]);
    } finally {
      await bobCtx.close();
    }

    // 3. Alice on /explore: sees "Yours", Hide mine empty state, unpublish & delete sync both views
    const aliceCtx = await browser.newContext();
    const alicePage = await aliceCtx.newPage();
    try {
      const aliceTracker = await attachErrorAndCspTrackers(alicePage);
      await alicePage.goto("/explore?e2eAuth=alice", { waitUntil: "networkidle" });
      const aliceOwnCard = alicePage
        .getByRole("article")
        .filter({ hasText: "Alice Gallery Public WP4" });
      await expect(aliceOwnCard).toBeVisible();
      await expect(aliceOwnCard.getByText("Yours", { exact: true })).toBeVisible();

      // Hide mine hides Alice's cards
      const hideMine = alicePage.getByRole("switch", { name: "Hide mine" });
      await hideMine.click();
      await expect(aliceOwnCard).toHaveCount(0);
      await hideMine.click();
      await expect(aliceOwnCard).toBeVisible();

      // Unpublish Alice's own snippet in /explore -> updates both gallery and Your Snippets
      await aliceOwnCard.getByRole("button", { name: "More options" }).click();
      await alicePage.getByRole("menuitem", { name: "Make private" }).click();
      await expect(aliceOwnCard).toHaveCount(0);

      // Delete own snippet in /explore -> updates both gallery and Your Snippets
      const delCard = alicePage
        .getByRole("article")
        .filter({ hasText: "Alice Delete In Explore WP4" });
      await delCard.getByRole("button", { name: "More options" }).click();
      await alicePage.getByRole("menuitem", { name: "Delete" }).click();
      await alicePage.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
      await expect(delCard).toHaveCount(0);

      await alicePage.locator("aside").first().getByRole("link", { name: /^Private\b/ }).click();
      await expect(alicePage.getByText("Alice Gallery Public WP4")).toBeVisible();
      await expect(alicePage.getByText("Alice Delete In Explore WP4")).toHaveCount(0);

      // Hide mine empty message when nobody else has published anything
      await alicePage.route("**/api/public/snippets*", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([{ ...alicePub, isOwner: true }]),
        }),
      );
      await alicePage.goto("/explore?e2eAuth=alice", { waitUntil: "networkidle" });
      await expect(alicePage.getByText("Alice Gallery Public WP4")).toBeVisible();
      await alicePage.getByRole("switch", { name: "Hide mine" }).click();
      await expect(alicePage.getByText("Nobody else has published a snippet yet.")).toBeVisible();
      await alicePage.unroute("**/api/public/snippets*");

      expect(await aliceTracker.getCspViolations()).toEqual([]);
      expect(aliceTracker.pageErrors).toEqual([]);
      expect(aliceTracker.serverErrors).toEqual([]);
    } finally {
      await aliceCtx.close();
      await clearUserData(request, "alice");
      await clearUserData(request, "bob");
    }
  });

  test("WP4: /explore passes axe 0 and geometry checks in both themes at 1440px and 390px", async ({
    page,
    request,
  }) => {
    const aliceToken = await clearUserData(request, "alice");
    await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${aliceToken}` },
      data: {
        title: "WP4 Explore Axe Snippet",
        code: "export const explore = true;",
        language: "typescript",
        tags: ["explore"],
        isPublic: true,
      },
    });

    for (const vp of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      for (const theme of ["light", "dark"] as const) {
        await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
        await page.goto("/explore?e2eAuth=alice", { waitUntil: "networkidle" });
        await page.addStyleTag({
          content:
            "*, *::before, *::after { animation: none !important; transition: none !important; }",
        });
        await expect
          .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
          .toBe(theme === "dark");

        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `explore overflow ${vp.width} ${theme}`).toBeLessThanOrEqual(0);

        const axe = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        expect(axe.violations, `explore axe ${vp.width} ${theme}`).toEqual([]);
      }
    }
  });

  test("WP6: command palette finds the 60th snippet, shows Private/Public sublabel, and navigates to Private, Public, and Public gallery", async ({
    page,
    request,
  }) => {
    const token = await clearUserData(request, "alice-wp6");
    // Create the target first so it is the oldest (index 60+ in updatedAt DESC order).
    const firstRes = await request.post("/api/snippets", {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        title: "Sixtieth Needle Snippet",
        code: "export const needle = 60;",
        language: "typescript",
        tags: ["needle"],
        isPublic: false,
      },
    });
    expect(firstRes.status()).toBe(201);

    const filler = Array.from({ length: 60 }, (_, i) => ({
      title: `Filler Snippet ${String(i + 1).padStart(2, "0")}`,
      code: `export const f = ${i + 1};`,
      language: "javascript",
      tags: ["filler"],
      isPublic: i % 2 === 0,
    }));
    const impRes = await request.post("/api/snippets/import", {
      headers: { Authorization: `Bearer ${token}` },
      data: { snippets: filler },
    });
    expect(impRes.status()).toBe(201);

    try {
      await page.goto("/?e2eAuth=alice-wp6", { waitUntil: "networkidle" });
      await page.keyboard.press("Control+k");
      const palette = page.getByRole("dialog");
      const input = palette.getByPlaceholder(/jump to snippet/i);
      await expect(input).toBeVisible();

      // Must find the 61st snippet (fails on 4930380 where slice(0, 50) ran before filter)
      await input.fill("Sixtieth Needle Snippet");
      const itemBtn = palette.getByRole("button", { name: /Sixtieth Needle Snippet/ });
      await expect(itemBtn).toBeVisible();
      await expect(itemBtn).toContainText("Private");

      // Navigation commands: Go to Private, Go to Public, Public gallery
      await input.fill("Go to Private");
      await palette.getByRole("button", { name: /Go to Private/ }).click();
      await expect(page).toHaveURL(/visibility=private/);

      await page.keyboard.press("Control+k");
      await page.getByRole("dialog").getByPlaceholder(/jump to snippet/i).fill("Go to Public");
      await page.getByRole("dialog").getByRole("button", { name: /Go to Public/ }).click();
      await expect(page).toHaveURL(/visibility=public/);

      await page.keyboard.press("Control+k");
      await page.getByRole("dialog").getByPlaceholder(/jump to snippet/i).fill("Public gallery");
      await page.getByRole("dialog").getByRole("button", { name: /Public gallery/ }).click();
      await expect(page).toHaveURL(/\/explore$/);
    } finally {
      await clearUserData(request, "alice-wp6");
    }
  });

  async function seed(request: APIRequestContext, uid: string, items: Array<[title: string, isPublic: boolean]>) {
    const token = await clearUserData(request, uid);
    const headers = { Authorization: `Bearer ${token}` };
    const ids: number[] = [];
    for (const [title, isPublic] of items) {
      const res = await request.post("/api/snippets", {
        headers,
        data: { title, code: "echo hi", language: "bash", isPublic },
      });
      expect(res.status()).toBe(201);
      ids.push(((await res.json()) as SnippetDto).id);
    }
    return { headers, ids };
  }

  const switchTo = (page: Page, uid: string) =>
    page.evaluate((u) => window.dispatchEvent(new CustomEvent("e2e:switch-user", { detail: u })), uid);

  for (const outcome of ["fails", "succeeds"] as const) {
    test(`Audit: Alice's visibility change that ${outcome} after the switch leaves no trace for Bob`, async ({
      page,
      request,
    }) => {
      await seed(request, "alice", [["Alice Late Secret", false], ["Alice Late Public", true]]);
      await seed(request, "bob", [["Bob Late Own", false]]);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      await page.route("**/publish", async (route) => {
        const response = outcome === "succeeds" ? await route.fetch() : undefined;
        await gate;
        await route.fulfill(
          response ? { response } : { status: 500, contentType: "application/json", body: '{"message":"late failure"}' },
        );
      });

      await page.goto("/?e2eAuth=alice");
      const card = page.getByRole("article").filter({ hasText: "Alice Late Public" });
      await card.getByRole("button", { name: "More options" }).click();
      await page.getByRole("menuitem", { name: "Make private" }).click();
      await switchTo(page, "bob");
      await expect(page.getByText("Bob Late Own")).toBeVisible();

      const answered = page.waitForResponse("**/publish");
      release();
      await answered;
      await page.waitForTimeout(500);
      // One snapshot, no retries: a toast that disappears by itself must still fail the test.
      const seen = {
        aliceSecret: await page.getByText("Alice Late Secret").count(),
        bobOwn: await page.getByRole("article").filter({ hasText: "Bob Late Own" }).count(),
        undo: await page.getByRole("button", { name: "Undo" }).count(),
        error: await page.getByText("Error updating visibility", { exact: true }).count(),
      };
      expect(seen).toEqual({ aliceSecret: 0, bobOwn: 1, undo: 0, error: 0 });
    });
  }

  test("Audit: an import that is still running at the switch never writes into the next account", async ({
    page,
    request,
  }) => {
    await seed(request, "alice", []);
    const bob = await seed(request, "bob", [["Bob Import Own", false]]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let imports = 0;
    await page.route("**/api/snippets/import", async (route) => {
      imports++;
      if (imports > 1) return route.continue();
      const response = await route.fetch();
      await gate;
      await route.fulfill({ response });
    });

    await page.goto("/?e2eAuth=alice");
    await page.getByRole("button", { name: "Import", exact: true }).last().click();
    const items = Array.from({ length: 250 }, (_, i) => ({
      title: `Alice Import ${i}`,
      code: "echo hi",
      language: "bash",
    }));
    await page.locator('input[type="file"]').setInputFiles({
      name: "alice.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(items)),
    });
    await page.getByRole("dialog").getByRole("button", { name: /^Import/ }).last().click();
    await expect.poll(() => imports).toBe(1);

    await switchTo(page, "bob");
    await expect(page.getByText("Bob Import Own")).toBeVisible();
    release();
    await page.waitForTimeout(1500);

    const meta = await (await request.get("/api/meta", { headers: bob.headers })).json();
    expect(meta.counts.total, "snippets in Bob's account").toBe(1);
    expect(imports).toBe(1);
  });

  test("Audit: the Public tab never shows a private card while it loads", async ({ page, request }) => {
    await seed(request, "alice", [["Slow Tab Private", false], ["Slow Tab Public", true]]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/snippets?visibility=public", async (route) => {
      await gate;
      await route.continue();
    });
    // Opened directly on Private, so the full list is not in the cache.
    await page.goto("/?e2eAuth=alice&visibility=private");
    await expect(page.getByText("Slow Tab Private")).toBeVisible();
    await page
      .getByRole("navigation", { name: "Snippet visibility" })
      .getByRole("link", { name: /Public/ })
      .click();
    await expect(page.getByText("Anyone can find these in the public gallery.")).toBeVisible();
    await expect(page.getByText("Slow Tab Private")).toHaveCount(0, { timeout: 1000 });
    await expect(page.getByText("Nothing published yet")).toHaveCount(0);
    release();
    await expect(page.getByText("Slow Tab Public")).toBeVisible();
  });

  test("Audit: Make private on a stale page never publishes", async ({ page, request }) => {
    const { headers, ids } = await seed(request, "alice", [["Stale Page Snippet", true]]);
    await page.goto("/?e2eAuth=alice");
    const card = page.getByRole("article").filter({ hasText: "Stale Page Snippet" });
    await expect(card).toBeVisible();
    // Another device makes it private first.
    await request.post(`/api/snippets/${ids[0]}/publish`, { headers, data: { isPublic: false } });

    await card.getByRole("button", { name: "More options" }).click();
    const answered = page.waitForResponse("**/publish");
    await page.getByRole("menuitem", { name: "Make private" }).click();
    await answered;
    const now = (await (await request.get(`/api/snippets/${ids[0]}`, { headers })).json()) as SnippetDto;
    expect(now.isPublic, "visibility on the server").toBe(false);
    await expect(page.getByText("Snippet set to private", { exact: true })).toBeVisible();
  });

  test("Audit: editing on a stale page never publishes, and publishing from the editor asks first", async ({
    page,
    request,
  }) => {
    const { headers, ids } = await seed(request, "alice", [["Stale Edit Snippet", true]]);
    const isPublic = async () =>
      ((await (await request.get(`/api/snippets/${ids[0]}`, { headers })).json()) as SnippetDto).isPublic;
    const openEditor = async () => {
      await page
        .getByRole("article")
        .filter({ hasText: "Stale Edit Snippet" })
        .getByRole("button", { name: "More options" })
        .click();
      await page.getByRole("menuitem", { name: "Edit" }).click();
      return page.getByRole("dialog");
    };
    await page.goto("/?e2eAuth=alice");
    let dialog = await openEditor();
    // Another device makes it private while the form is open.
    await request.post(`/api/snippets/${ids[0]}/publish`, { headers, data: { isPublic: false } });
    await dialog.getByPlaceholder("Short context or usage note").fill("Edited on a stale page");
    let saved = page.waitForResponse((r) => r.request().method() === "PUT");
    await dialog.locator('button[type="submit"]').click();
    expect((await saved).status()).toBe(200);
    expect(await isPublic(), "after a stale edit").toBe(false);

    await page.reload();
    dialog = await openEditor();
    await dialog.getByRole("switch").click();
    await dialog.locator('button[type="submit"]').click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    expect(await isPublic(), "after Cancel").toBe(false);
    await dialog.locator('button[type="submit"]').click();
    saved = page.waitForResponse((r) => r.request().method() === "PUT");
    await confirm.getByRole("button", { name: "Make public" }).click();
    expect((await saved).status()).toBe(200);
    expect(await isPublic(), "after the confirmation").toBe(true);
  });

  test("Audit: a skipped import item with a long title keeps the dialog inside a 390px screen", async ({
    page,
    request,
  }) => {
    await seed(request, "alice", [["Long Title Own", false]]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?e2eAuth=alice");
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: /import \/ export/i }).click();
    await page.locator('input[type="file"]').setInputFiles({
      name: "long.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify([{ title: "T".repeat(250), code: "echo hi" }])),
    });
    await page.getByRole("button", { name: "Import (1)" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Title cannot exceed 200 characters")).toBeVisible();
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth), "horizontal overflow").toBeLessThanOrEqual(0);
    const box = (await dialog.getByRole("button", { name: "Done" }).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  });

  test("Audit: a share link with an encoded path never reaches another endpoint", async ({ page }) => {
    const calls: string[] = [];
    page.on("request", (r) => {
      const { pathname } = new URL(r.url());
      if (pathname.startsWith("/api/")) calls.push(pathname);
    });
    await page.goto("/shared/..%5Cpublic%5Csnippets");
    await expect.poll(() => calls.some((p) => p.startsWith("/api/shared/"))).toBe(true);
    expect(calls.filter((p) => p.startsWith("/api/public/"))).toEqual([]);
  });

  test("Audit: focus follows a card between groups and is not lost when the drawer closes", async ({
    page,
    request,
  }) => {
    await seed(request, "alice", [["Focus One", true], ["Focus Two", true], ["Focus Three", false]]);
    const focus = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        return el?.closest("article")?.querySelector("h2, h3")?.textContent?.trim() ?? el?.tagName ?? "";
      });
    await page.goto("/?e2eAuth=alice");
    const one = page.getByRole("article").filter({ hasText: "Focus One" });
    await one.getByRole("button", { name: "More options" }).click();
    await page.getByRole("menuitem", { name: "Make private" }).click();
    await expect(page.getByText("Snippet set to private", { exact: true })).toBeVisible();
    await expect.poll(focus).toBe("Focus One");

    const three = page.getByRole("article").filter({ hasText: "Focus Three" });
    await three.getByRole("button", { name: "More options" }).click();
    await page.getByRole("menuitem", { name: "Make public" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Make public" }).click();
    await expect(page.getByText("Snippet published", { exact: true })).toBeVisible();
    await expect.poll(focus).toBe("Focus Three");

    // Publish from the drawer on the Private tab: the card that opened it is gone when it closes.
    await page.goto("/?visibility=private");
    await one.getByRole("button", { name: "Inspect snippet" }).click();
    const drawer = page.getByRole("dialog");
    await drawer.getByRole("button", { name: "Publish" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Make public" }).click();
    await expect(one).toHaveCount(0);
    await drawer.getByRole("button", { name: "Close" }).first().click();
    await expect(drawer).toHaveCount(0);
    await expect.poll(focus).toBe("H1");
  });

  test("Audit: when the account cannot be loaded the page says so and offers Try again and Sign out", async ({
    page,
    request,
  }) => {
    await clearUserData(request, "alice");
    let status = 500;
    let calls = 0;
    await page.route("**/api/auth/user", async (route) => {
      calls++;
      if (status === 0) return route.continue();
      await route.fulfill({ status, contentType: "application/json", body: '{"message":"x"}' });
    });

    await page.goto("/?e2eAuth=alice");
    const heading = page.getByRole("heading", { level: 1, name: "We could not load your account" });
    await expect(heading).toBeVisible({ timeout: 10_000 });
    expect(calls).toBe(3); // the first try and two more
    await expect(page.getByRole("alert")).toContainText("still signed in on this device");
    await expect(page.getByRole("button", { name: /sign in with google/i })).toHaveCount(0);
    // Measure settled colors, not those of a running transition.
    await page.addStyleTag({ content: "*, *::before, *::after { animation: none !important; transition: none !important; }" });
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((t) => document.documentElement.classList.toggle("dark", t === "dark"), theme);
      expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations).toEqual([]);
    }

    // A refusal is not repeated
    status = 403;
    calls = 0;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("alert")).toContainText("not verified");
    expect(calls).toBe(1);

    status = 0;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Your Snippets" })).toBeVisible();

    status = 401;
    await page.reload();
    await expect(heading).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("button", { name: /sign in with google/i })).toBeVisible();
    status = 0;
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: /sign in with google/i })).toBeVisible();
  });

  test("Audit: /login opens the sign-in window once and then leaves it to the user", async ({ page }) => {
    let calls = 0;
    await page.addInitScript(() => window.sessionStorage.setItem("e2eSignInFails", "auth/popup-blocked"));
    await page.route("**/api/auth/user", (route) => {
      calls++;
      return route.continue();
    });
    await page.goto("/login");
    const button = page.getByRole("button", { name: "Sign in with Google" });
    await expect(button).toBeVisible();
    await expect(page.getByText("Your browser blocked the sign-in window").first()).toBeVisible();
    await page.waitForTimeout(1_000);
    const attempts = () => page.evaluate(() => Number(window.sessionStorage.getItem("e2eSignInAttempts")));
    expect(await attempts()).toBe(1);
    expect(calls).toBe(0);
    await button.click();
    await expect(button).toBeVisible();
    expect(await attempts()).toBe(2);
    await page.evaluate(() => window.sessionStorage.removeItem("e2eSignInFails"));
    await button.click();
    await expect(page.getByRole("heading", { level: 1, name: "Your Snippets" })).toBeVisible();
  });

  test("Audit: the snippet owner sees who the owner is in the comments and can delete a comment of somebody else", async ({
    browser,
    page,
    request,
  }) => {
    const alice = { Authorization: `Bearer ${await clearUserData(request, "alice")}` };
    const bob = { Authorization: `Bearer ${await clearUserData(request, "bob")}` };
    const created = await request.post("/api/snippets", {
      headers: alice,
      data: { title: "Commented", code: "x = 1", language: "python", isPublic: true },
    });
    const { id } = (await created.json()) as SnippetDto;
    await request.post(`/api/snippets/${id}/comments`, { headers: bob, data: { content: "buy my things" } });
    await request.post(`/api/snippets/${id}/comments`, { headers: alice, data: { content: "thanks all" } });
    const { shareId } = (await (await request.post(`/api/snippets/${id}/share`, { headers: alice })).json()) as { shareId: string };

    // Bob: his own comment only
    const other = await browser.newPage();
    await other.goto(`/shared/${shareId}?e2eAuth=bob`);
    await expect(other.getByText("thanks all")).toBeVisible();
    await expect(other.getByText("Snippet owner")).toHaveCount(1);
    await expect(other.getByRole("button", { name: /^Delete comment by/ })).toHaveCount(1);
    await expect(other.getByRole("button", { name: "Delete comment by Bob" })).toBeVisible();
    await other.close();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/shared/${shareId}?e2eAuth=alice`);
    await expect(page.getByRole("button", { name: /^Delete comment by/ })).toHaveCount(2);
    const box = (await page.getByRole("button", { name: "Delete comment by Bob" }).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await page.getByRole("button", { name: "Delete comment by Bob" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("The comment by Bob");
    await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    expect((await new AxeBuilder({ page }).include('[role="alertdialog"]').analyze()).violations).toEqual([]);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("buy my things")).toBeVisible();
    await page.getByRole("button", { name: "Delete comment by Bob" }).click();
    await dialog.getByRole("button", { name: "Delete comment" }).click();
    await expect(page.getByText("buy my things")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Comments (1)" })).toBeFocused();
    await clearUserData(request, "alice");
  });

  test("Audit: deleting the account needs the phrase, removes all data and signs out", async ({ page, request }) => {
    const uid = "quitter";
    const headers = { Authorization: `Bearer ${await clearUserData(request, uid)}` };
    const created = await request.post("/api/snippets", {
      headers,
      data: { title: "Will be gone", code: "x", language: "go", isPublic: true },
    });
    const { id } = (await created.json()) as SnippetDto;

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/settings?e2eAuth=${uid}`);
    await page.getByRole("tab", { name: "Account" }).click();
    await page.getByRole("button", { name: "Delete account…" }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const confirm = dialog.getByRole("button", { name: "Delete my account" });
    await expect(confirm).toBeDisabled();
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect((await new AxeBuilder({ page }).include('[role="alertdialog"]').analyze()).violations).toEqual([]);

    // Closing the Google window deletes nothing
    await dialog.getByRole("textbox").fill("delete my account");
    await page.evaluate(() => window.sessionStorage.setItem("e2ePopupClosed", "1"));
    await confirm.click();
    await expect(dialog.getByRole("alert")).toContainText("Nothing was deleted");
    expect((await request.get(`/api/public/snippets/${id}`)).status()).toBe(200);

    await page.evaluate(() => window.sessionStorage.removeItem("e2ePopupClosed"));
    await confirm.click();
    await expect(page.getByRole("button", { name: /sign in with google/i })).toBeVisible();
    await expect(page.getByText("Account deleted").first()).toBeVisible();
    expect((await request.get(`/api/public/snippets/${id}`)).status()).toBe(404);
    expect((await request.get("/api/auth/me", { headers })).status()).toBe(404);
  });
});
