const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { compareRuns, compareMarkdown, checkBrowserLaunch, CompareError } = require("../dist/compare");
const cli = path.join(__dirname, "..", "dist", "cli.js");

const stat = (id, passed, runs, msg = "Error: expect(received).toBe(expected)\nReceived: \"Loading...\"") => ({
  id: "s.spec.ts::" + id, file: "s.spec.ts", title: id, runs, passed, failed: runs - passed, totalMs: runs * 400, outcomes: [],
  errors: Array.from({ length: runs - passed }, () => ({ message: msg, bucket: "api_race", evidence: "" })),
});
const side = (label, tests, workers = 1) => ({ label, rev: label, commit: "abcdef1234567", dirty: false,
  run: { label, when: "2027-01-01T00:00:00Z", command: "", repeat: 20, workers, durationMs: 1000, tests } });

test("compare rejects browser launch failures rather than treating them as test results", () => {
  const failed = stat("launch", 0, 2, "browserType.launch: spawn EPERM");
  assert.throws(() => checkBrowserLaunch(side("base", [failed]).run), CompareError);
  assert.doesNotThrow(() => checkBrowserLaunch(side("base", [stat("assertion", 0, 2)]).run));
});

test("compare: improved, worse, no clear change and missing tests, each with its own verdict", () => {
  const r = compareRuns(
    side("main", [stat("fixed", 10, 20), stat("broke", 20, 20), stat("same", 18, 20), stat("deleted", 20, 20)]),
    side("working tree", [stat("fixed", 20, 20), stat("broke", 9, 20), stat("same", 17, 20), stat("added", 20, 20)]),
  );
  const by = Object.fromEntries(r.tests.map((t) => [t.title, t]));
  assert.strictEqual(by.fixed.status, "improved");
  assert.strictEqual(by.fixed.improvement.verdict, "SUPPORTED");
  assert.strictEqual(by.broke.status, "worse");
  assert.strictEqual(by.broke.regression.verdict, "SUPPORTED");
  assert.strictEqual(by.same.status, "no clear change");
  assert.strictEqual(by.deleted.status, "missing on one side");
  assert.strictEqual(by.added.status, "missing on one side");
  const md = compareMarkdown(r);
  assert.match(md, /\| fixed · `s\.spec\.ts` \| 10\/20 \| 20\/20 \| \*\*improved\*\* \| 8s \/ 8s \|/);
  assert.match(md, /head is worse: 20\/20 on base → 9\/20 on head/);
  assert.match(md, /gone on head \(10× on base\)/);
  assert.match(md, /new on head \(11×\)/);
  assert.match(md, /"no clear change" means the runs can't tell the two apart/);
  assert.match(md, /\*\*same\*\*: No clear difference: base 18\/20 \(90%\), head 17\/20 \(85%\)/);
  assert.doesNotMatch(md, /\*\*same\*\*: (REJECTED|INCONCLUSIVE)/);
});

test("compare: different worker counts on the two sides are never called improved", () => {
  const r = compareRuns(side("main", [stat("x", 10, 20)], 1), side("head", [stat("x", 20, 20)], 4));
  assert.strictEqual(r.tests[0].status, "no clear change");
  assert.match(r.tests[0].improvement.reason, /workers differ/);
});

function repo() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "antei-cmp-"));
  const g = (...a) => spawnSync("git", a, { cwd: d, encoding: "utf8" });
  g("init", "-q", "-b", "main");
  fs.mkdirSync(path.join(d, "tests"));
  fs.writeFileSync(path.join(d, "tests", "a.spec.ts"), 'import { test } from "@playwright/test";\ntest("a", async () => {});\n');
  fs.writeFileSync(path.join(d, "playwright.config.ts"), "export default {};\n");
  fs.mkdirSync(path.join(d, "node_modules", "@playwright", "test"), { recursive: true });
  fs.writeFileSync(path.join(d, "node_modules", "@playwright", "test", "package.json"), '{"name":"@playwright/test","version":"0.0.0"}');
  fs.writeFileSync(path.join(d, ".gitignore"), "node_modules/\n");
  g("add", "-A"); g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  return d;
}
const run = (args, cwd) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });

test("compare CLI: missing arguments, unknown revision and a spec that's new on head stop with a reason, exit 2", () => {
  const d = repo();
  let r = run(["compare", "HEAD"], d);
  assert.strictEqual(r.status, 2); assert.match(r.stderr, /give a base revision and at least one spec/);
  r = run(["compare", "nosuch", "tests/a.spec.ts"], d);
  assert.strictEqual(r.status, 2); assert.match(r.stderr, /revision nosuch not found/);
  fs.writeFileSync(path.join(d, "tests", "b.spec.ts"), 'import { test } from "@playwright/test";\ntest("b", async () => {});\n');
  r = run(["compare", "HEAD", "tests/b.spec.ts"], d);
  assert.strictEqual(r.status, 2); assert.match(r.stderr, /tests\/b\.spec\.ts doesn't exist at HEAD/);
  r = run(["compare", "HEAD", "tests/a.spec.ts", "--repet", "3"], d);
  assert.strictEqual(r.status, 2); assert.match(r.stderr, /Did you mean --repeat\?/);
  // nothing left behind
  assert.strictEqual(spawnSync("git", ["worktree", "list"], { cwd: d, encoding: "utf8" }).stdout.trim().split("\n").length, 1);
});

test("compare CLI: outside a git repository says so", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "antei-cmp-norepo-"));
  fs.mkdirSync(path.join(d, "tests"));
  fs.writeFileSync(path.join(d, "tests", "a.spec.ts"), "x\n");
  fs.writeFileSync(path.join(d, "playwright.config.ts"), "export default {};\n");
  fs.mkdirSync(path.join(d, "node_modules", "@playwright", "test"), { recursive: true });
  fs.writeFileSync(path.join(d, "node_modules", "@playwright", "test", "package.json"), '{"name":"@playwright/test","version":"0.0.0"}');
  const r = run(["compare", "HEAD", "tests/a.spec.ts"], d);
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /not inside a git repository/);
});
