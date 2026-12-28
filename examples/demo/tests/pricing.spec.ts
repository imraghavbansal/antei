import { test, expect } from "@nancys6549/antei/test";

test("pricing converts USD to INR", async ({ page }) => {
  await page.goto("/pricing");
  await expect(page.locator("#price")).toHaveText("USD 30 = INR 2505");
});
