const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { quarantine: Q } = require("../dist");

test("add sets an expiry, replaces an existing entry, and expires on time", () => {
  const now = new Date("2026-12-27T10:00:00Z");
  let e = Q.add([], "cart › adds item", { days: 14, reason: "race on /api/cart", owner: "nancy", now });
  e = Q.add(e, "cart › adds item", { days: 7, reason: "re-parked", now });
  assert.equal(e.length, 1);
  assert.equal(e[0].expires, "2027-01-03");
  assert.equal(Q.isExpired(e[0], new Date("2027-01-03T23:00:00Z")), false);
  assert.equal(Q.isExpired(e[0], new Date("2027-01-04T00:30:00Z")), true);
});

test("activeQuarantine matches by title and ignores expired entries", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "antei-q-"));
  const file = path.join(dir, ".antei", "quarantine.json");
  Q.save(file, [
    { test: "adds item", reason: "r", added: "2026-12-01", expires: "2026-12-31" },
    { test: "old one", reason: "r", added: "2026-11-01", expires: "2026-11-15" },
  ]);
  const now = new Date("2026-12-27T10:00:00Z");
  assert.equal(Q.findQuarantineFile(path.join(dir, "tests", "deep")), file);
  assert.ok(Q.activeQuarantine(file, "cart.spec.ts › cart › adds item", now));
  assert.equal(Q.activeQuarantine(file, "old one", now), null);
  assert.equal(Q.activeQuarantine(file, "something else", now), null);
});
