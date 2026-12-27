// For each real flaky-fix commit: scan the spec BEFORE the fix with antei and check
// whether a finding sits on the lines the maintainers changed; classify what the fix did.
const fs = require("fs"), path = require("path");
const { scanSource } = require(path.resolve(process.argv[2] || path.join(__dirname, "..")) + "/dist/scan");
const { fixSource } = require(path.resolve(process.argv[2] || path.join(__dirname, "..")) + "/dist/fix");
const dir = path.join(__dirname, process.env.BENCH_DIR || "data");
function fixKind(diff) {
  const rem = diff.split("\n").filter((l) => l.startsWith("-") && !l.startsWith("---")).join("\n");
  const add = diff.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).join("\n");
  const k = [];
  const isSleep = (t) => /waitForTimeout|(?<![.\w])setTimeout\s*\(|\bsleep\s*\(/.test(t.replace(/test\.setTimeout|page\.setDefaultTimeout|setDefaultNavigationTimeout/g, ""));
  if (isSleep(rem) && !isSleep(add)) k.push("removed hard sleep");
  if (/waitForTimeout|sleep\(/.test(add)) k.push("ADDED a hard sleep");
  if (/\bawait\b/.test(add) && rem.split("\n").some((l) => add.includes("await " + l.slice(1).trim()))) k.push("added await");
  if (/waitForResponse|waitForRequest|waitForLoadState|waitForURL|waitForSelector|toBeVisible|toHaveText|toHaveURL|toHaveCount|expect\.poll|toPass/.test(add)) k.push("added a wait/assertion");
  if (/getByRole|getByTestId|getByLabel|getByText|data-testid/.test(add) && /locator\(|\$\(|nth-child|>>|xpath/.test(rem)) k.push("better locator");
  if (/networkidle/.test(rem)) k.push("removed networkidle");
  if (/force:\s*true/.test(rem)) k.push("removed force");
  if (/test\.(skip|fixme)|\.skip\(|describe\.skip/.test(add)) k.push("skipped the test");
  if (/retries|timeout:\s*\d/.test(add)) k.push("retries/timeout");
  if (/route\(|mock|fulfill/.test(add)) k.push("mocked network");
  return k.length ? k : ["other (logic/data)"];
}
const rows = [];
for (const f of fs.readdirSync(dir)) for (const c of JSON.parse(fs.readFileSync(path.join(dir, f)))) for (const s of c.specs) {
  const findings = scanSource(s.before, s.file).filter((x) => !x.intentional);
  const changed = new Set();
  for (const [st, n] of s.hunks) for (let i = Math.max(1, st - 1); i <= st + Math.max(n, 1); i++) changed.add(i);
  const hit = findings.filter((x) => changed.has(x.line));
  const auto = (() => { try { const r = fixSource(s.before, s.file); return r.applied.map((x) => x.line); } catch { return []; } })();
  rows.push({ repo: c.repo, sha: c.sha.slice(0, 9), msg: c.msg.slice(0, 90), file: s.file, kinds: fixKind(s.diff), findings: findings.length, hit: hit.map((x) => `${x.rule}@${x.line}`), hunks: s.hunks.length, autoFixLines: auto });
}
fs.writeFileSync(path.join(__dirname, process.env.BENCH_OUT || "rows.json"), JSON.stringify(rows, null, 1));
const n = rows.length, hits = rows.filter((r) => r.hit.length).length;
console.log(`spec changes: ${n} in ${new Set(rows.map((r) => r.repo + r.sha)).size} commits; antei flagged a changed line in ${hits} (${(100 * hits / n).toFixed(0)}%)`);
const byKind = {};
for (const r of rows) for (const k of r.kinds) { byKind[k] = byKind[k] || [0, 0]; byKind[k][0]++; if (r.hit.length) byKind[k][1]++; }
for (const [k, [t, h]] of Object.entries(byKind).sort((a, b) => b[1][0] - a[1][0])) console.log(`  ${k.padEnd(24)} ${String(t).padStart(4)} fixes, antei flagged ${h}`);
const byRepo = {};
for (const r of rows) { byRepo[r.repo] = byRepo[r.repo] || [0, 0]; byRepo[r.repo][0]++; if (r.hit.length) byRepo[r.repo][1]++; }
console.log(byRepo);
