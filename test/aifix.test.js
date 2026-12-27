const test = require("node:test");
const assert = require("node:assert");
const { guard, extractCode, buildPrompt, SYSTEM } = require("../dist/aifix");

const ORIG = `import { test, expect } from "@playwright/test";
test("shows orders", async ({ page }) => {
  await page.goto("/");
  await page.waitForTimeout(800);
  expect(await page.locator("#status").textContent()).toBe("Loaded");
});
test("second", async ({ page }) => {
  await expect(page.locator("h1")).toBeVisible();
});`;
const swap = (a, b) => ORIG.replace(a, b);

test("ai guard accepts a real fix", () => {
  const good = swap(`  await page.waitForTimeout(800);\n  expect(await page.locator("#status").textContent()).toBe("Loaded");`, `  await expect(page.locator("#status")).toHaveText("Loaded");`);
  assert.deepStrictEqual(guard(ORIG, good, "a.spec.ts"), []);
});

test("ai guard rejects cheats before running them", () => {
  const cases = {
    longer: swap("waitForTimeout(800)", "waitForTimeout(3000)"),
    skip: swap('test("second"', 'test.skip("second"'),
    removed: ORIG.split('test("second"')[0],
    retries: swap('test("shows orders"', 'test.describe.configure({ retries: 3 });\ntest("shows orders"'),
    timeout: swap('.toBe("Loaded")', '.toBe("Loaded");\n  await expect(page.locator("x")).toBeVisible({ timeout: 60000 })'),
    fewerAsserts: swap('  expect(await page.locator("#status").textContent()).toBe("Loaded");\n', ""),
    broken: swap("async ({ page }) => {", "async ({ page }) => {{"),
  };
  for (const [name, cand] of Object.entries(cases)) assert.ok(guard(ORIG, cand, "a.spec.ts").length > 0, name);
});

test("ai helpers: code block extraction and prompt contents", () => {
  assert.strictEqual(extractCode("here:\n```ts\nconst a = 1;\n```\nthanks"), "const a = 1;\n");
  assert.strictEqual(extractCode("no code"), null);
  const p = buildPrompt("a.spec.ts", ORIG, [{ rule: "hard-sleep", line: 4, message: "sleep", intentional: false }], null);
  assert.match(p, /line 4 \[hard-sleep\]/);
  assert.match(SYSTEM, /Never add waitForTimeout/);
});
