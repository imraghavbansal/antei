import { test, expect } from "@playwright/test";

// The page shows "Loading..." and switches to "Ready" after 0-600 ms, like an API call would.
const page_html = `
  <p id="status">Loading...</p>
  <script>setTimeout(() => { document.getElementById("status").textContent = "Ready"; }, Math.random() * 600);</script>`;

test("status becomes ready", async ({ page }) => {
  await page.setContent(page_html);
  await page.waitForTimeout(300); // "should be enough"
  expect(await page.locator("#status").textContent()).toBe("Ready");
});
