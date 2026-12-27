const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fixSource, unifiedDiff } = require("../dist");

const code = `import { test, expect } from '@playwright/test';
test('a', async ({ page }) => {
  page.click('#save');
  await page.waitForTimeout(1500);
  await page.locator('//div[2]/button').click();
});`;

test("only adds await; never touches sleeps or locators", () => {
  const fx = fixSource(code);
  assert.equal(fx.applied.length, 1);
  assert.match(fx.fixed, /await page\.click\('#save'\)/);
  assert.match(fx.fixed, /waitForTimeout\(1500\)/);      // untouched
  assert.match(fx.fixed, /locator\('\/\/div\[2\]\/button'\)/); // untouched
  assert.equal(fx.fixed.split("\n").length, code.split("\n").length);
  const rules = fx.suggestions.map((s) => s.finding.rule).sort();
  assert.deepEqual(rules, ["brittle-locator", "hard-sleep"]);
});

test("is idempotent: fixing fixed code changes nothing", () => {
  const once = fixSource(code).fixed;
  assert.equal(fixSource(once).fixed, once);
});

test("does not add await outside an async function", () => {
  const fx = fixSource(`function helper(page) {\n  page.click('#x');\n}`);
  assert.equal(fx.applied.length, 0);
});

test("unified diff shows the changed line", () => {
  const fx = fixSource(code);
  const d = unifiedDiff(fx.original, fx.fixed, "a.spec.ts");
  assert.match(d, /^--- a\/a\.spec\.ts/m);
  assert.match(d, /^-  page\.click\('#save'\);$/m);
  assert.match(d, /^\+  await page\.click\('#save'\);$/m);
});
