const { test } = require("node:test");
const assert = require("node:assert/strict");
const { classify, parseReport, totals, renderReport, prBadgeMarkdown } = require("../dist");

test("classifies common failure messages", () => {
  assert.equal(classify("Timeout 5000ms exceeded.\nwaiting for locator('#save')").bucket, "timing");
  assert.equal(classify("page.goto: net::ERR_CONNECTION_RESET").bucket, "external_network");
  assert.equal(classify("element <div class=modal> intercepts pointer events").bucket, "visual_env");
  assert.equal(classify("strict mode violation: locator('button') resolved to 3 elements").bucket, "locator");
  assert.equal(classify('expect(received).toHaveText(expected)\nExpected: "3 items"\nReceived: "0 items"').bucket, "api_race");
  assert.equal(classify("something odd").bucket, "unknown");
});

const report = {
  suites: [{ title: "cart.spec.ts", file: "tests/cart.spec.ts", specs: [
    { title: "adds item", file: "tests/cart.spec.ts", tests: [
      { results: [{ status: "passed" }] }, { results: [{ status: "failed", error: { message: "Timeout 5000ms exceeded" } }] },
      { results: [{ status: "passed" }] },
    ] },
    { title: "stable", file: "tests/cart.spec.ts", tests: [{ results: [{ status: "passed" }] }, { results: [{ status: "passed" }] }] },
  ], suites: [] }],
};

test("parses Playwright JSON: counts runs per test across repeats", () => {
  const stats = parseReport(report, "/proj");
  const flaky = stats.find((s) => s.title === "adds item");
  assert.equal(flaky.runs, 3);
  assert.equal(flaky.passed, 2);
  assert.equal(flaky.errors[0].bucket, "timing");
  const t = totals({ tests: stats, repeat: 3 });
  assert.deepEqual([t.runs, t.passed, t.flaky, t.broken], [5, 4, 1, 0]);
});

test("report is self-contained and shows before → after", () => {
  const before = { label: "before", when: "", command: "", repeat: 3, durationMs: 1, tests: parseReport(report, "/proj") };
  const after = { ...before, label: "after", tests: before.tests.map((t) => ({ ...t, passed: t.runs, failed: 0, errors: [] })) };
  const html = renderReport({ project: "demo", before, after });
  assert.match(html, /4\/5/);
  assert.match(html, /5\/5/);
  assert.doesNotMatch(html, /<script src=|<link [^>]*href="http/);
  assert.match(prBadgeMarkdown(before, after), /4\/5 passed → 5\/5 passed/);
});
