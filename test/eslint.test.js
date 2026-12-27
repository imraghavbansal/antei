const test = require("node:test");
const assert = require("node:assert");
const plugin = require("../dist/eslint");

function lint(ruleName, code) {
  const reports = [];
  const lines = code.split("\n");
  const sourceCode = { text: code, getLocFromIndex(i) { let n = 0; for (let l = 0; l < lines.length; l++) { if (i <= n + lines[l].length) return { line: l + 1, column: i - n }; n += lines[l].length + 1; } return { line: lines.length, column: 0 }; } };
  const visitor = plugin.rules[ruleName].create({ sourceCode, filename: "a.spec.ts", report: (d) => reports.push(d) });
  visitor.Program();
  return reports;
}

test("eslint plugin: rules report with locations, missing-await is fixable", () => {
  const code = `test("x", async ({ page }) => {\n  page.locator("a").click();\n  await page.waitForTimeout(500);\n});`;
  const ma = lint("missing-await", code);
  assert.strictEqual(ma.length, 1);
  assert.strictEqual(ma[0].loc.start.line, 2);
  const edits = []; ma[0].fix({ insertTextBeforeRange: (r, t) => edits.push([r, t]) });
  assert.deepStrictEqual(edits[0][1], "await ");
  assert.strictEqual(lint("hard-sleep", code).length, 1);
  assert.strictEqual(plugin.configs.recommended.rules["antei/missing-await"], "error");
});
