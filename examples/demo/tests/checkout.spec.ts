import { test, expect } from "@nancys6549/antei/test";

// Every run of this test creates a real order on staging, unless it runs with
// `antei verify --shadow`, which fakes the POST /api/orders and records it.
test("places an order", async ({ page }) => {
  await page.goto("/checkout");
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page.locator("#msg")).toHaveText("Order placed");
});
