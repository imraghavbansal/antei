const test = require("node:test");
const assert = require("node:assert");
const s = require("../dist/stats");

test("verdicts: supported, inconclusive, rejected, never certainty", () => {
  assert.strictEqual(s.verdict({ passed: 1, runs: 10 }, { passed: 10, runs: 10 }).verdict, "SUPPORTED");
  const v = s.verdict({ passed: 8, runs: 10 }, { passed: 10, runs: 10 });
  assert.strictEqual(v.verdict, "INCONCLUSIVE");
  assert.ok(v.suggestRuns > 10);
  assert.strictEqual(s.verdict({ passed: 5, runs: 10 }, { passed: 9, runs: 10 }).verdict, "INCONCLUSIVE");
  assert.strictEqual(s.verdict({ passed: 6, runs: 10 }, { passed: 5, runs: 10 }).verdict, "REJECTED");
  assert.strictEqual(s.verdict({ passed: 10, runs: 10 }, { passed: 10, runs: 10 }).verdict, "INCONCLUSIVE");
  assert.match(s.verdict({ passed: 1, runs: 10 }, { passed: 10, runs: 10 }).reason, /not zero/);
});

test("mismatched conditions are never compared", () => {
  const v = s.verdict({ passed: 1, runs: 10 }, { passed: 10, runs: 10 }, { repeat: 10, stressMs: 0, retries: 0 }, { repeat: 10, stressMs: 1500, retries: 0 });
  assert.strictEqual(v.verdict, "INCONCLUSIVE");
  assert.match(v.reason, /same conditions/);
});

test("interval and rule-of-three bounds", () => {
  const [lo, hi] = s.wilson(10, 10);
  assert.ok(lo > 0.65 && lo < 0.75 && hi === 1);
  assert.ok(Math.abs(s.failureUpperBound(10) - 0.259) < 0.01);
  assert.ok(s.fisherBetter({ passed: 1, runs: 10 }, { passed: 10, runs: 10 }) < 0.001);
});
