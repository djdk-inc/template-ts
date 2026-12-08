import { defineConfig } from "@playwright/test";

export default defineConfig({
  globalSetup: "./scripts/test-global-setup.ts",
  globalTeardown: "./scripts/test-global-teardown.ts",
  testDir: "tests/e2e",
  testMatch: /.*\.spec\.ts$/,
  timeout: 45_000,
  fullyParallel: true,
  workers: "100%",
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [["list"]],
  use: { trace: "retain-on-failure" }
});
