const test = require("node:test");
const assert = require("node:assert");
const { signatureOf, signatures } = require("../dist/verify");
const { verdict } = require("../dist/stats");

test("same failure with different ids and timings gets one signature", () => {
  const a = signatureOf("Error: expect(locator).toHaveCount(expected) failed\n\nLocator: locator('.pin')\nExpected: 1\nReceived: 0\nTimeout: 2000ms");
  const b = signatureOf("Error: expect(locator).toHaveCount(expected) failed\n\nLocator: locator('.pin')\nExpected: 1\nReceived: 0\nTimeout: 5000ms");
  assert.strictEqual(a, b);
});

test("different locators or received text stay separate", () => {
  const pin = signatureOf("Error: expect(locator).toHaveCount(expected) failed\nLocator: locator('.pin')\nReceived: 0");
  const badge = signatureOf("Error: expect(locator).toHaveCount(expected) failed\nLocator: locator('.badge')\nReceived: 0");
  const gone = signatureOf("Error: expect(locator).toHaveText(expected) failed\nLocator: getByTestId('t')\nError: element(s) not found");
  const short = signatureOf("Error: expect(locator).toHaveText(expected) failed\nLocator: getByTestId('t')\nReceived: \"d like\"");
  assert.notStrictEqual(pin, badge);
  assert.notStrictEqual(gone, short);
});

test("object diffs keep the first changed value", () => {
  const s1 = signatureOf('Error: expect(received).toMatchObject(expected)\n- Expected\n+ Received\n  Object {\n-   "path": "select.brushing",\n+   "path": "select.pointing_canvas",');
  const s2 = signatureOf('Error: expect(received).toMatchObject(expected)\n- Expected\n+ Received\n  Object {\n-   "path": "draw.idle",\n+   "path": "draw.drawing",');
  assert.notStrictEqual(s1, s2);
  assert.match(s1, /pointing_canvas/);
});

test("signatures() counts and sorts", () => {
  const e = (m) => ({ message: m, bucket: "unknown", evidence: "", signature: signatureOf(m) });
  const g = signatures([{ title: "a", errors: [e("Error: x"), e("Error: x"), e("Error: y")] }, { title: "b", errors: [e("Error: x")] }]);
  assert.strictEqual(g[0].count, 3);
  assert.deepStrictEqual(g[0].tests, ["a", "b"]);
});

test("different worker counts make a verdict INCONCLUSIVE", () => {
  const v = verdict({ passed: 2, runs: 10 }, { passed: 10, runs: 10 }, { repeat: 10, workers: 1, retries: 0 }, { repeat: 10, workers: 4, retries: 0 });
  assert.strictEqual(v.verdict, "INCONCLUSIVE");
});
