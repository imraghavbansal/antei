const { test } = require("node:test");
const assert = require("node:assert/strict");
const { addedLines, ciMarkdown, failsAt } = require("../dist");

test("addedLines reads added line numbers from a -U0 diff", () => {
  const diff = `diff --git a/tests/a.spec.ts b/tests/a.spec.ts
--- a/tests/a.spec.ts
+++ b/tests/a.spec.ts
@@ -5,0 +6,2 @@ test("x", async ({ page }) => {
+  page.click('#a');
+  await page.waitForTimeout(100);
@@ -10 +12 @@
-old
+new
--- /dev/null
+++ b/tests/new.spec.ts
@@ -0,0 +1,3 @@
+a
+b
+c`;
  const m = addedLines(diff);
  assert.deepEqual([...m.get("tests/a.spec.ts")], [6, 7, 12]);
  assert.deepEqual([...m.get("tests/new.spec.ts")], [1, 2, 3]);
});

test("markdown and fail threshold", () => {
  const f = { rule: "hard-sleep", severity: "high", file: "a.spec.ts", line: 7, message: "waitForTimeout(100)" };
  const r = { base: "main", files: ["a.spec.ts"], added: [f], existing: 2 };
  assert.match(ciMarkdown(r), /adds \*\*1\*\* flake-prone/);
  assert.match(ciMarkdown(r), /2 older issue/);
  assert.equal(failsAt(r, "high"), true);
  assert.equal(failsAt({ ...r, added: [{ ...f, severity: "medium" }] }, "high"), false);
  assert.match(ciMarkdown({ ...r, added: [] }), /adds no flake-prone/);
  assert.match(ciMarkdown({ ...r, files: [] }), /No Playwright tests changed/);
});

test("ciAnnotations puts each new finding on its file and line, escaped for GitHub", () => {
  const { ciAnnotations } = require("../dist/ci");
  const out = ciAnnotations({ base: "origin/main", files: ["tests/a.spec.ts"], existing: 0, added: [
    { rule: "hard-sleep", file: "tests/a.spec.ts", line: 10, column: 3, message: "waitForTimeout(500): wait, then 100%", snippet: "", fixable: false, severity: "high", start: 0, end: 0 },
    { rule: "networkidle", file: "tests/b,c.spec.ts", line: 4, column: 1, message: "networkidle", snippet: "", fixable: false, severity: "medium", start: 0, end: 0 },
  ] });
  assert.match(out[0], /^::warning file=tests\/a\.spec\.ts,line=10,title=antei%3A Hard-coded sleep::/);
  assert.match(out[0], /100%25/);
  assert.match(out[1], /^::notice file=tests\/b%2Cc\.spec\.ts,line=4,/);
});
