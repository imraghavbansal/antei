const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { entryFromRun, appendHistory, loadHistory, analyzeHistory, historyMarkdown, historyFile } = require("../dist/history");

const cli = path.join(__dirname, "..", "dist", "cli.js");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "antei-hist-"));
const run = (label, passed, runs, workers = 1, msg = "Error: expect(received).toBe(expected)\nReceived: \"Loading...\"", when) => ({
  label, when: when || new Date().toISOString(), command: "", repeat: runs, workers, durationMs: 1000,
  tests: [{ id: "status.spec.ts::ready", file: "status.spec.ts", title: "ready", runs, passed, failed: runs - passed, totalMs: 500,
    errors: Array.from({ length: runs - passed }, () => ({ message: msg, bucket: "unknown", evidence: "" })) }],
});

test("entries record the commit and notice an uncommitted edit to the spec, matched by path suffix", () => {
  const d = tmp();
  const g = (...a) => spawnSync("git", a, { cwd: d, encoding: "utf8" });
  g("init", "-q", "-b", "main");
  fs.mkdirSync(path.join(d, "tests"));
  fs.writeFileSync(path.join(d, "tests", "status.spec.ts"), "// v1\n");
  g("add", "-A"); g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "v1");
  const clean = entryFromRun(run("before", 5, 10), d);
  assert.match(clean.revision.commit, /^[0-9a-f]{12}$/);
  assert.strictEqual(clean.revision.specsEdited, false);
  fs.appendFileSync(path.join(d, "tests", "status.spec.ts"), "// edit\n");
  assert.strictEqual(entryFromRun(run("after", 10, 10), d).revision.specsEdited, true);
  assert.strictEqual(entryFromRun(run("x", 1, 1), tmp()).revision.commit, null); // no git: still recorded
});

test("history compares only runs under the same conditions and explains the rest", () => {
  const d = tmp();
  appendHistory(d, entryFromRun(run("before", 5, 20, 1, undefined, "2027-01-01T10:00:00Z"), d));
  appendHistory(d, entryFromRun(run("w4", 10, 20, 4, undefined, "2027-01-01T10:01:00Z"), d));
  let h = analyzeHistory(loadHistory(d).entries);
  assert.match(h[0].latest.notCompared, /workers differ \(1 vs 4\)/);
  appendHistory(d, entryFromRun(run("after", 20, 20, 1, undefined, "2027-01-01T10:02:00Z"), d));
  h = analyzeHistory(loadHistory(d).entries);
  assert.strictEqual(h[0].latest.verdict, "SUPPORTED");       // vs the workers=1 run, not the workers=4 one
  assert.strictEqual(h[0].latest.comparedWith, "2027-01-01T10:00:00Z");
  assert.strictEqual(h[0].runs.length, 3);
  assert.strictEqual(h[0].recurring[0].runsSeenIn, 2);         // the "Loading..." failure in both earlier runs
  assert.strictEqual(h[0].recurring[0].failures, 25);
  const md = historyMarkdown(h);
  assert.match(md, /\*\*SUPPORTED\*\*/);
  assert.match(md, /Recurring failures/);
  assert.match(md, /0 failures doesn't mean never fails/);
});

test("small samples stay INCONCLUSIVE in history, and unreadable lines are skipped", () => {
  const d = tmp();
  appendHistory(d, entryFromRun(run("a", 3, 6, 1, undefined, "2027-01-01T10:00:00Z"), d));
  fs.appendFileSync(historyFile(d), "{not json\n");
  appendHistory(d, entryFromRun(run("b", 3, 6, 1, undefined, "2027-01-01T10:01:00Z"), d));
  const { entries, skipped } = loadHistory(d);
  assert.strictEqual(skipped, 1);
  const h = analyzeHistory(entries);
  assert.strictEqual(h[0].latest.verdict, "INCONCLUSIVE");
  assert.ok(h[0].latest.suggestRuns > 6);
});

test("CLI: history with nothing recorded says how to record, exit 2; --json and --md work", () => {
  const d = tmp();
  const none = spawnSync(process.execPath, [cli, "history"], { cwd: d, encoding: "utf8" });
  assert.strictEqual(none.status, 2);
  assert.match(none.stderr, /--record/);
  appendHistory(d, entryFromRun(run("before", 5, 20), d));
  const j = spawnSync(process.execPath, [cli, "history", "--json"], { cwd: d, encoding: "utf8" });
  assert.strictEqual(j.status, 0, j.stderr);
  assert.strictEqual(JSON.parse(j.stdout).recordedRuns, 1);
  const m = spawnSync(process.execPath, [cli, "history", "status", "--md", "pr.md"], { cwd: d, encoding: "utf8" });
  assert.strictEqual(m.status, 0, m.stderr);
  assert.match(fs.readFileSync(path.join(d, "pr.md"), "utf8"), /antei reliability history/);
  const miss = spawnSync(process.execPath, [cli, "history", "nomatch"], { cwd: d, encoding: "utf8" });
  assert.strictEqual(miss.status, 2);
});

test("after a fix holds, history says both latest runs were clean and still compares with the last failing run", () => {
  const d = tmp();
  appendHistory(d, entryFromRun(run("before", 10, 20, 1, undefined, "2027-01-01T10:00:00Z"), d));
  appendHistory(d, entryFromRun(run("after", 20, 20, 1, undefined, "2027-01-01T10:01:00Z"), d));
  appendHistory(d, entryFromRun(run("again", 20, 20, 1, undefined, "2027-01-01T10:02:00Z"), d));
  const [h] = analyzeHistory(loadHistory(d).entries);
  assert.match(h.latest.reason, /no failures in either run/);
  assert.strictEqual(h.latest.suggestRuns, undefined);
  assert.strictEqual(h.sinceLastFailing.verdict, "SUPPORTED");
  assert.strictEqual(h.sinceLastFailing.comparedWith, "2027-01-01T10:00:00Z");
  assert.match(historyMarkdown([h]), /last matching run with failures/);
});

test("a recurring failure says whether the latest run still saw it", () => {
  const d = tmp();
  appendHistory(d, entryFromRun(run("a", 10, 20, 1, undefined, "2027-01-01T10:00:00Z"), d));
  appendHistory(d, entryFromRun(run("b", 12, 20, 1, undefined, "2027-01-01T10:01:00Z"), d));
  let [h] = analyzeHistory(loadHistory(d).entries);
  assert.strictEqual(h.recurring[0].inLatest, true);
  assert.match(historyMarkdown([h]), /still seen in the latest run/);
  appendHistory(d, entryFromRun(run("c", 20, 20, 1, undefined, "2027-01-01T10:02:00Z"), d));
  [h] = analyzeHistory(loadHistory(d).entries);
  assert.strictEqual(h.recurring[0].inLatest, false);
  assert.match(historyMarkdown([h]), /not seen in the latest run \(20 runs, which doesn't prove it's gone\)/);
});
