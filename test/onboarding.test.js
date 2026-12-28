const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { verdict } = require("../dist/stats");
const { verifyJson } = require("../dist/summary");

const cli = path.join(__dirname, "..", "dist", "cli.js");
const run = (args, cwd) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "antei-onb-"));

test("verify: a spec path that doesn't exist fails fast, exit 2, nothing saved", () => {
  const d = tmp();
  const r = run(["verify", "tests/missing.spec.ts"], d);
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /not found: tests\/missing\.spec\.ts/);
  assert.ok(!fs.existsSync(path.join(d, ".antei")));
});

test("verify: no @playwright/test installed gives the install command", () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, "tests"));
  fs.writeFileSync(path.join(d, "tests", "a.spec.ts"), 'import { test } from "@playwright/test";\ntest("a", async () => {});\n');
  const r = run(["verify", "tests/a.spec.ts"], d);
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /npm i -D @playwright\/test/);
});

test("audit and init in a folder without specs say what to do; audit writes nothing", () => {
  const d = tmp();
  const a = run(["audit", ".", "--out", "x.md"], d);
  assert.strictEqual(a.status, 2);
  assert.match(a.stderr, /no Playwright spec files found/);
  assert.ok(!fs.existsSync(path.join(d, "x.md")));
  const i = run(["init", "."], d);
  assert.strictEqual(i.status, 0);
  assert.match(i.stdout, /no Playwright spec files found/);
  assert.doesNotMatch(i.stdout, /antei fix/);
});

test("verdict: too few runs to tell is INCONCLUSIVE with a run count, not REJECTED", () => {
  const v = verdict({ passed: 3, runs: 6 }, { passed: 3, runs: 6 });
  assert.strictEqual(v.verdict, "INCONCLUSIVE");
  assert.ok(v.suggestRuns > 6);
  assert.strictEqual(verdict({ passed: 5, runs: 10 }, { passed: 5, runs: 10 }).verdict, "REJECTED");
  assert.strictEqual(verdict({ passed: 15, runs: 20 }, { passed: 2, runs: 20 }).verdict, "REJECTED");
});

test("verifyJson: totals, intervals, signatures and a comparison with the before run", () => {
  const mk = (label, passed, runs, msg) => ({
    label, when: "2027-01-01T00:00:00Z", command: "", repeat: runs, workers: 1, durationMs: 1000,
    tests: [{ id: "a", file: "t.spec.ts", title: "a", runs, passed, failed: runs - passed, outcomes: [],
      errors: Array.from({ length: runs - passed }, () => ({ message: msg, bucket: "unknown", evidence: "", signature: msg })) }],
  });
  const before = mk("before", 2, 10, "Error: boom");
  const after = mk("after", 10, 10, "");
  const j = verifyJson(after, before);
  assert.strictEqual(j.schemaVersion, 1);
  assert.strictEqual(j.totals.passRate, 1);
  assert.strictEqual(j.conditions.workers, 1);
  assert.strictEqual(j.comparison.verdict, "SUPPORTED");
  assert.deepStrictEqual(j.comparison.signaturesGone, ["Error: boom"]);
  assert.ok(j.failureRateBelow95 > 0 && j.failureRateBelow95 < 1);
  assert.strictEqual(verifyJson(before).failureSignatures[0].count, 8);
});

test("ci outside a git checkout explains itself, exit 2, no stack trace", () => {
  // a broken .git in a parent folder (as on a Windows home folder) must give the same message
  const parent = tmp();
  fs.writeFileSync(path.join(parent, ".git"), "not a gitfile\n");
  const d = path.join(parent, "work");
  fs.mkdirSync(d);
  const r = run(["ci", "--base", "origin/main"], d);
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /run it inside a git checkout/);
  assert.doesNotMatch(r.stderr, /at .*node:/);
});

test("package.json is exported so tools can read the version", () => {
  const pkg = require("../package.json");
  assert.strictEqual(pkg.exports["./package.json"], "./package.json");
});

test("ci without git on PATH says git is missing, exit 2", () => {
  const r = spawnSync(process.execPath, [cli, "ci", "--base", "origin/main"], { cwd: tmp(), encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /git isn't installed/);
});

test("ci inside a valid checkout still works: new pattern found, old one ignored, --fail-on high exits 1", () => {
  const d = tmp();
  const g = (...a) => { const x = spawnSync("git", a, { cwd: d, encoding: "utf8" }); assert.strictEqual(x.status, 0, x.stderr); };
  g("init", "-q", "-b", "main");
  fs.mkdirSync(path.join(d, "tests"));
  const spec = path.join(d, "tests", "a.spec.ts");
  fs.writeFileSync(spec, 'import { test } from "@playwright/test";\ntest("a", async ({ page }) => {\n  await page.waitForTimeout(100);\n});\n');
  g("add", "-A"); g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base");
  g("checkout", "-qb", "feature");
  fs.appendFileSync(spec, 'test("b", async ({ page }) => {\n  page.click("#x");\n});\n');
  g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "feature");
  const clean = spawnSync(process.execPath, [cli, "ci", "--base", "main"], { cwd: d, encoding: "utf8" });
  assert.strictEqual(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /adds \*\*1\*\* flake-prone pattern/);
  assert.match(clean.stdout, /1 older issue/);
  const strict = spawnSync(process.execPath, [cli, "ci", "--base", "main", "--fail-on", "high"], { cwd: d, encoding: "utf8" });
  assert.strictEqual(strict.status, 1);
});

test("report states the worker count the runs actually used", () => {
  const { renderReport } = require("../dist/report");
  const mk = (label, passed, workers) => ({ label, when: "2027-01-01T00:00:00Z", command: "npx playwright test", repeat: 20, workers, durationMs: 1000,
    tests: [{ id: "a", file: "t.spec.ts", title: "a", runs: 20, passed, failed: 20 - passed, outcomes: [], errors: [] }] });
  const four = renderReport({ project: "p", before: mk("before", 8, 4), after: mk("after", 20, 4) });
  assert.match(four, /4 workers in parallel/);
  assert.doesNotMatch(four, /one worker/);
  assert.match(renderReport({ project: "p", before: mk("before", 8, 1), after: mk("after", 20, 1) }), /one worker/);
});

test("ci with a base branch that doesn't exist names it, exit 2", () => {
  const d = tmp();
  const g = (...a) => spawnSync("git", a, { cwd: d, encoding: "utf8" });
  g("init", "-q", "-b", "main"); fs.writeFileSync(path.join(d, "x.txt"), "x"); g("add", "-A"); g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "x");
  const r = run(["ci", "--base", "origin/main"], d);
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /base branch origin\/main not found/);
  assert.match(r.stderr, /--base main/);
});

test("audit ends with next steps that use the scoped name when antei isn't installed locally", () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, "tests"));
  fs.writeFileSync(path.join(d, "tests", "a.spec.ts"), 'import { test } from "@playwright/test";\ntest("a", async ({ page }) => {\n  await page.waitForTimeout(100);\n});\n');
  const r = run(["audit"], d);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /next:/);
  assert.match(r.stdout, /npx @nancys6549\/antei verify tests\/a\.spec\.ts --repeat 20/);
  assert.ok(fs.existsSync(path.join(d, "antei-first-look.md")));
});
