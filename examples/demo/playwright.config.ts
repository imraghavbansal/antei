import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  retries: 2, // the kind of setting that hides flaky tests
  use: {
    baseURL: "http://127.0.0.1:4173",
    launchOptions: { executablePath: process.env.ANTEI_DEMO_CHROME || undefined },
  },
  webServer: { command: "node server.js", url: "http://127.0.0.1:4173", reuseExistingServer: true },
});
