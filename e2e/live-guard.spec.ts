import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

// Proves the live guard with a local server under a non-loopback name: 127.0.0.2 stays on this
// machine but is not in the guard's loopback list. Every write test must FAIL (`test.fail()`),
// because the guard fails a test that tries to write; the last test checks how each one failed.
const PORT = Number(process.env.LIVE_GUARD_PORT ?? 13212);
const received: string[] = [];
const outcomes: Record<string, string> = {};
let server: http.Server;

test.describe.configure({ mode: "default" });
test.use({ baseURL: `http://127.0.0.2:${PORT}` });

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    received.push(req.method ?? "?");
    res.setHeader("content-type", "text/html");
    res.end("<!doctype html><title>guard</title>");
  });
  await new Promise<void>((resolve) => server.listen(PORT, "127.0.0.2", resolve));
  expect((server.address() as AddressInfo).port).toBe(PORT);
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const settle = (attempt: Promise<unknown>) =>
  attempt.then(
    () => "sent",
    (err: Error) => (err.message.includes("Live read-only guard blocked") ? "blocked" : err.message),
  );
const pageWrite = (page: Page) =>
  page.evaluate(() =>
    fetch("/write", { method: "POST", body: "x" }).then(
      () => "sent",
      () => "blocked",
    ),
  );

test("lets reads through", async ({ page, request }) => {
  expect((await page.goto("/"))?.status()).toBe(200);
  expect((await page.request.get("/")).status()).toBe(200);
  expect((await request.get("/")).status()).toBe(200);
});

test("write from a page", async ({ page }) => {
  test.fail();
  await page.goto("/");
  outcomes.page = await pageWrite(page);
});

test("write from a second tab", async ({ context }) => {
  test.fail();
  const tab = await context.newPage();
  await tab.goto("/");
  outcomes.tab = await pageWrite(tab);
});

test("write from a context the test opens itself", async ({ browser, baseURL }) => {
  test.fail();
  const own = await browser.newContext({ baseURL });
  const page = await own.newPage();
  await page.goto("/");
  outcomes.ownContext = await pageWrite(page);
  await own.close();
});

test("write through page.request", async ({ page }) => {
  test.fail();
  outcomes.pageRequest = await settle(page.request.post("/write"));
});

test("write through the request fixture", async ({ request }) => {
  test.fail();
  outcomes.request = await settle(request.delete("/write"));
  outcomes.requestFetch = await settle(request.fetch("/write", { method: "put" }));
});

test("every write was stopped by the guard and none reached the server", () => {
  expect(outcomes).toEqual({
    page: "blocked",
    tab: "blocked",
    ownContext: "blocked",
    pageRequest: "blocked",
    request: "blocked",
    requestFetch: "blocked",
  });
  expect(received.length).toBeGreaterThan(0);
  expect(received.filter((method) => method !== "GET")).toEqual([]);
});
