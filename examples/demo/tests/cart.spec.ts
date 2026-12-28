import { test, expect } from "@nancys6549/antei/test";

test("cart shows the total in the user's currency", async ({ page }) => {
  await page.goto("/cart");
  await expect(page.locator("#total")).toHaveText("Total: INR 2499");
});
