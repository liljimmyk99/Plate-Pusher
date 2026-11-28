import { defineConfig, devices } from "@playwright/test";
import { BASE_URL } from "./support/stack";

/**
 * The milestone testing gate (e2e/AGENTS.md). global-setup builds and starts
 * compose.yml; global-teardown removes it unless E2E_KEEP_STACK=1.
 */

/**
 * A time zone whose calendar date differs from UTC's right now, to catch
 * dates taken from toISOString() (e2e/AGENTS.md): UTC+14 once UTC has passed
 * 10:00, else UTC−12.
 */
const timezoneId = new Date().getUTCHours() >= 10 ? "Pacific/Kiritimati" : "Etc/GMT+12";

export default defineConfig({
  testDir: "./tests",
  globalSetup: "./support/global-setup.ts",
  globalTeardown: "./support/global-teardown.ts",
  // One shared stack: run one test at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"], ["html", { open: "on-failure" }]],
  use: {
    baseURL: BASE_URL,
    // Caddy's internal CA signs the local names.
    ignoreHTTPSErrors: true,
    timezoneId,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    // Planning, history, analytics, import, export and settings.
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } }, grepInvert: /@phone/ },
    // The workout screen and phone flows: an iPhone-sized viewport with touch, in Chromium.
    {
      name: "phone",
      use: { ...devices["iPhone 15"], browserName: "chromium", defaultBrowserType: "chromium" },
      grep: /@phone/,
    },
  ],
});
