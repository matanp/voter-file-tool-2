import { defineConfig } from "@playwright/test";

/**
 * Browser smoke suite: `pnpm test:e2e`, with the app already running on a database that
 * `pnpm db:synthetic` built. See docs/LOCAL_DEVELOPMENT.md, "Synthetic data".
 */
export default defineConfig({
  testDir: "./e2e",
  outputDir: "./.test-results/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    actionTimeout: 10_000,
    viewport: { width: 1280, height: 800 },
    trace: "retain-on-failure",
  },
});
