import { defineConfig, devices } from "@playwright/test";

const resultsFile = process.env.E2E_RESULTS_FILE ?? "playwright-report/e2e-results.json";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: resultsFile }]],
  use: {
    baseURL: process.env.CODEPATCHWORK_BASE_URL ?? "http://127.0.0.1:3099",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      testIgnore: /(signed-in|live-guard)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "live-guard",
      testMatch: /live-guard\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "signed-in",
      testMatch: /signed-in\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
