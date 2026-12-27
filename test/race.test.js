const test = require("node:test");
const assert = require("node:assert");
const { reproSource } = require("../dist/race/repro");
const { pairSwaps, inversions, applyRules } = require("../dist/race/order");

test("repro points antei/test back at plain Playwright and forces the order", () => {
  const src = 'import { test, expect } from "antei/test";\n\ntest("t", async ({ page }) => {});\n';
  const out = reproSource(src, [{ title: "t", rules: [["GET /api/cart#1", "GET /api/user#1"]] }]);
  assert.match(out, /from "@playwright\/test"/);
  assert.doesNotMatch(out, /antei\/test/);
  assert.match(out, /GET \/api\/cart#1/);
});

test("order helpers: swap, find flipped pairs, re-apply", () => {
  const base = ["a", "b", "c"];
  assert.ok(pairSwaps(base).some((o) => o.join() === "b,a,c"));
  const flipped = inversions(base, ["b", "a", "c"]);
  assert.deepStrictEqual(flipped, [["b", "a"]]);
  assert.deepStrictEqual(applyRules(base, flipped), ["b", "a", "c"]);
});
