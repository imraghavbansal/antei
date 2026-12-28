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

test("read-once findings get the exact web-first assertion for their line, as a suggestion only", () => {
  const { webFirstRewrite, fixSource } = require("../dist/fix");
  assert.strictEqual(webFirstRewrite('expect(await page.locator("#status").textContent()).toBe("Loaded")'), 'await expect(page.locator("#status")).toHaveText("Loaded");');
  assert.strictEqual(webFirstRewrite("expect(await rows.count()).toBe(3)"), "await expect(rows).toHaveCount(3);");
  assert.strictEqual(webFirstRewrite("expect(await btn.isVisible()).toBe(false)"), "await expect(btn).toBeHidden();");
  assert.strictEqual(webFirstRewrite('expect(await a.getAttribute("href")).toEqual(url)'), 'await expect(a).toHaveAttribute("href", url);');
  assert.strictEqual(webFirstRewrite('expect(await x.textContent()).toContain("a")'), null); // no exact equivalent: keep the generic hint
  const code = 'import { test, expect } from "@playwright/test";\ntest("t", async ({ page }) => {\n  expect(await page.locator("#s").textContent()).toBe("ok");\n});\n';
  const r = fixSource(code, "t.spec.ts");
  assert.strictEqual(r.fixed, code); // never applied
  assert.match(r.suggestions[0].suggestion, /await expect\(page\.locator\("#s"\)\)\.toHaveText\("ok"\);/);
});
