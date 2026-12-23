/**
 * End-to-end runs: the built extension in Chromium against a local article and a stubbed OpenRouter.
 * Specs are named *.e2e.ts so `bun test` (which also picks up *.spec.ts) never runs them.
 */
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.e2e.ts",
  globalSetup: "./tests/e2e/global-setup.ts",
  // One persistent Chromium profile per test; extensions don't share well across parallel workers.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: { trace: "retain-on-failure", screenshot: "only-on-failure" },
});
