// The user journey's dead ends: each one stops early with a fix-it message and changes nothing.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const cli = path.join(__dirname, "..", "dist", "cli.js");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "antei-journey-"));
const run = (args, cwd) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });

test("a mistyped option stops before anything runs and suggests the real one", () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, ".antei"));
  fs.writeFileSync(path.join(d, ".antei", "after.json"), "{}");
  const r = run(["verify", "tests/x.spec.ts", "--repat", "5"], d);
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /unknown option --repat\. Did you mean --repeat\?/);
  assert.strictEqual(fs.readFileSync(path.join(d, ".antei", "after.json"), "utf8"), "{}"); // not overwritten
});

test("bad numbers are rejected up front: --repeat 0, --repeat abc, --workers 0, -g with no title", () => {
  const d = tmp();
  for (const [args, re] of [
    [["verify", "a.spec.ts", "--repeat", "0"], /--repeat needs a whole number of at least 1, got "0"/],
    [["verify", "a.spec.ts", "--repeat", "abc"], /--repeat needs a whole number of at least 1, got "abc"/],
    [["verify", "a.spec.ts", "--workers", "0"], /--workers needs a whole number of at least 1/],
    [["verify", "a.spec.ts", "--repeat"], /--repeat needs a whole number of at least 1, got nothing/],
    [["verify", "a.spec.ts", "-g"], /-g needs a test title/],
    [["history", "--md"], /--md needs a value/],
  ]) {
    const r = run(args, d);
    assert.strictEqual(r.status, 2, args.join(" "));
    assert.match(r.stderr, re, args.join(" "));
  }
});

test("an output path that can't be written gives a plain reason, exit 2, no stack trace", () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, "a.spec.ts"), 'import { test, expect } from "@playwright/test";\ntest("x", async ({ page }) => { await page.waitForTimeout(500); });\n');
  const r = run(["audit", ".", "--out", path.join(d, "no-such-folder", "x.md")], d);
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /can't write .*x\.md: the folder .* doesn't exist/);
  assert.doesNotMatch(r.stderr, /\bat .*\.js:\d+/);
});

test("history skips lines with missing fields and names lines from a newer antei, instead of crashing", () => {
  const { entryFromRun, appendHistory } = require("../dist/history");
  const d = tmp();
  appendHistory(d, entryFromRun({ label: "a", when: "2027-01-01T10:00:00Z", command: "", repeat: 4, workers: 1, durationMs: 100,
    tests: [{ id: "t.spec.ts::x", file: "t.spec.ts", title: "x", runs: 4, passed: 2, failed: 2, totalMs: 4000,
      errors: [{ message: "Error: boom", bucket: "unknown", evidence: "" }, { message: "Error: boom", bucket: "unknown", evidence: "" }] }] }, d));
  fs.appendFileSync(path.join(d, ".antei", "history.jsonl"), '{"v":1,"when":"2027-01-01T11:00:00Z","label":"x","conditions":{"workers":1},"tests":[{"id":"a"}]}\n{"v":2,"when":"x"}\ngarbage\n');
  const r = run(["history"], d);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /3 line\(s\) in \.antei\/history\.jsonl were skipped, 1 of them written by a newer antei/);
  assert.match(r.stdout, /\| Test time \|/);
  assert.match(r.stdout, /1 recorded run\(s\), 4 test run\(s\), 4s of test time/);
  const j = JSON.parse(run(["history", "--json"], d).stdout);
  assert.strictEqual(j.skippedLines, 3);
  assert.strictEqual(j.newerFormatLines, 1);
});
