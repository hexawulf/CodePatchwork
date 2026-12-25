import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: process.env.CODEPATCHWORK_BASE_URL ?? "http://127.0.0.1:3099",
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      testIgnore: /signed-in\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "signed-in",
      testMatch: /signed-in\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
