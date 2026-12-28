import { test, expect } from "@nancys6549/antei/test";

test("shows the orders", async ({ page }) => {
  await page.goto("/");
  await page.waitForTimeout(800); // "should be enough"
  expect(await page.locator("#status").textContent()).toBe("Loaded");
  expect(await page.locator("body > ul#list > li:nth-child(3)").textContent()).toBe("Order #3");
});
