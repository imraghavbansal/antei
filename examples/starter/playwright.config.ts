import { defineConfig } from "@playwright/test";

// No web server and no network: every test builds its page with page.setContent().
export default defineConfig({
  testDir: "./tests",
  retries: 2, // the setting that hides flaky tests: antei's verify turns it off
});
