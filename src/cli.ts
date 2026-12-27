#!/usr/bin/env node
import * as fs from "fs";
import * as path from "path";
import { findConfig, findConfigsWithin, findSpecs } from "./files";
import { ciMarkdown, failsAt, runCi } from "./ci";
import { fixSource, unifiedDiff } from "./fix";
import * as Q from "./quarantine";
import { renderReport } from "./report";
import { RULES, scanFiles } from "./scan";
import { loadRun, runVerify, saveRun, totals } from "./verify";
import { hunt, type HuntReport } from "./race/hunt";
import { writeRepro } from "./race/repro";
import { playwrightCli } from "./race/runner";
import { shortKey } from "./race/key";
import { spawnSync } from "child_process";

const HELP = `antei: find, fix and prove flaky Playwright tests

  antei init [dir]                   detect your Playwright setup, scan, print a scorecard
  antei scan [dir] [--json]          sub-second static scan, no browser
  antei fix [dir] [--apply]          show safe fixes as a diff; --apply writes only provably safe ones
  antei verify <spec...> [--repeat 10] [--label before|after] [--project name] [--shadow] [--stress [ms]]
                                     run just these specs N times with retries off and save the result
                                     --shadow: fake risky requests (checkout, payment, delete, send...)
                                     so tests can hit real staging with nothing real happening
                                     --stress: hold every API call a random 0-1500 ms (or [ms]) so
                                     timing races fail in a few runs instead of hiding
                                     (--shadow and --stress need tests to import { test } from "@nancys6549/antei/test")
  antei race <spec> [-g "test title"] [--budget 60] [--workers 4] [--seed 1]
                                     hold every API response and release them in chosen orders to find
                                     the exact order that breaks the test ("fails when /api/cart arrives
                                     before /api/user"), then write a repro test that fails every time
  antei ci [--base origin/main] [--fail-on high|medium|low|none]
                                     PR check: only issues on lines this branch added; writes a
                                     markdown summary (to the GitHub step summary on Actions)
  antei quarantine add "<test title>" --reason "..." [--owner name] [--days 14]
  antei quarantine list | remove "<test title>" | check
                                     park a flaky test with an owner and an end date; tests imported
                                     from "@nancys6549/antei/test" are skipped until then; \`check\` fails CI once
                                     an entry has expired, so parked tests can't be forgotten
  antei report [--out flake-proof.html]
                                     self-contained before/after report from your verify runs
`;

const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (name: string) => argv.includes(`--${name}`);
const opt = (name: string, def?: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : def;
};
const positional = (() => {
  const out: string[] = [];
  for (let i = 1; i < argv.length; i++) {
    if (argv[i].startsWith("--")) { if (["repeat", "label", "out", "project", "base", "fail-on", "reason", "owner", "days", "budget", "workers", "seed"].includes(argv[i].slice(2))) i++; continue; }
    if (argv[i] === "-g") { i++; continue; }
    out.push(argv[i]);
  }
  return out;
})();

const c = { red: "\x1b[31m", yel: "\x1b[33m", grn: "\x1b[32m", dim: "\x1b[2m", b: "\x1b[1m", r: "\x1b[0m" };
const sevColor = { high: c.red, medium: c.yel, low: c.dim };

function doScan(dir: string, json: boolean) {
  if (!fs.existsSync(dir)) { console.error(`antei: not found: ${dir}`); process.exit(2); }
  const specs = findSpecs(dir);
  const config = findConfig(fs.statSync(dir).isFile() ? path.dirname(dir) : dir);
  const configs = [...new Set([...(config ? [config] : []), ...findConfigsWithin(fs.statSync(dir).isFile() ? path.dirname(dir) : dir)].map((p) => path.resolve(p)))];
  const res = scanFiles(specs, configs);
  if (json) { console.log(JSON.stringify({ ...res, config: res.config, configFile: config }, null, 2)); return res; }
  const all = [...res.files.flatMap((f) => f.findings), ...res.config];
  for (const f of all.filter((x) => !x.intentional)) {
    console.log(`${sevColor[f.severity]}${f.severity.padEnd(6)}${c.r} ${path.relative(process.cwd(), f.file)}:${f.line}  ${c.b}${RULES[f.rule].title}${c.r}  ${c.dim}${f.message}${c.r}`);
  }
  const counted = all.filter((x) => !x.intentional);
  const intentional = all.length - counted.length;
  const risky = res.files.filter((f) => f.score > 0).sort((a, b) => b.score - a.score);
  console.log(`\n${c.b}${specs.length} spec file(s) scanned in ${res.ms} ms${c.r}, no browser launched`);
  console.log(`${counted.length} issue(s): ${counted.filter((f) => f.severity === "high").length} high, ${counted.filter((f) => f.severity === "medium").length} medium, ${counted.filter((f) => f.severity === "low").length} low` +
    (intentional ? `  ${c.dim}(${intentional} sleep(s) guarding a "should NOT happen" check left alone)${c.r}` : ""));
  if (risky.length) {
    console.log(`\nMost flake-prone files (risk 0-100):`);
    for (const f of risky.slice(0, 5)) console.log(`  ${String(f.score).padStart(3)}  ${path.relative(process.cwd(), f.file)}`);
  }
  const fixable = counted.filter((f) => f.fixable).length;
  if (fixable) console.log(`\n${c.grn}${fixable} safe auto-fix(es) available:${c.r} antei fix ${dir} --apply`);
  return res;
}

function doFix(dir: string, apply: boolean) {
  const specs = findSpecs(dir);
  let changedFiles = 0, appliedCount = 0, suggestionCount = 0;
  for (const file of specs) {
    const code = fs.readFileSync(file, "utf8");
    const fx = fixSource(code, file);
    const rel = path.relative(process.cwd(), file).replace(/\\/g, "/");
    if (fx.applied.length) {
      changedFiles++; appliedCount += fx.applied.length;
      console.log(unifiedDiff(fx.original, fx.fixed, rel) + "\n");
      if (apply) fs.writeFileSync(file, fx.fixed);
    }
    for (const s of fx.suggestions) {
      suggestionCount++;
      console.log(`${c.yel}suggestion${c.r} ${rel}:${s.finding.line}  ${RULES[s.finding.rule].title}\n  ${c.dim}${s.finding.snippet}${c.r}\n  ${s.suggestion.replace(/\n/g, "\n  ")}\n`);
    }
  }
  console.log(`${appliedCount} safe fix(es) in ${changedFiles} file(s)` + (apply ? ` ${c.grn}written${c.r}` : ` ${c.dim}(dry run: add --apply to write them)${c.r}`) +
    `, ${suggestionCount} suggestion(s) to do by hand`);
}

function doVerify() {
  const specs = positional;
  if (!specs.length) { console.error("antei verify: give at least one spec file"); process.exit(2); }
  const config = findConfig(path.dirname(path.resolve(specs[0])));
  const cwd = config ? path.dirname(config) : process.cwd();
  const repeat = Number(opt("repeat", "10"));
  const label = opt("label", loadRun(cwd, "before") ? "after" : "before")!;
  const rel = specs.map((s) => path.relative(cwd, path.resolve(s)).replace(/\\/g, "/"));
  console.log(`running ${rel.filter((r) => !/^\d+$/.test(r)).join(", ")} ${repeat}x with retries 0 (label: ${label})${flag("stress") ? ", stress on" : ""}${flag("shadow") ? ", shadow on" : ""}...`);
  const stressArg = opt("stress");
  const stress = flag("stress") ? (stressArg && /^\d+$/.test(stressArg) ? Number(stressArg) : 1500) : 0;
  const run = runVerify({ cwd, specs: rel.filter((r) => !/^\d+$/.test(r)), repeat, label, project: opt("project"), shadow: flag("shadow"), stress });
  const file = saveRun(cwd, run);
  const t = totals(run);
  const color = t.failed === 0 ? c.grn : c.red;
  console.log(`\n${color}${c.b}${t.passed}/${t.runs} runs passed${c.r}  ${t.flaky} flaky, ${t.broken} always failing, ${(run.durationMs / 1000).toFixed(1)}s`);
  for (const ts of run.tests.filter((x) => x.failed)) {
    console.log(`  ${ts.passed}/${ts.runs}  ${ts.title}  ${c.dim}${ts.errors[0]?.bucket}: ${ts.errors[0]?.evidence}${c.r}`);
  }
  if (run.shadow) {
    console.log(`\n${c.b}shadow mode:${c.r} ${run.shadow.faked} risky request(s) faked in ${run.shadow.testsWithFakes} run(s); none reached your server`);
    for (const [ep, n] of Object.entries(run.shadow.byEndpoint).sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`  ${String(n).padStart(4)}x  ${ep}`);
    if (run.shadow.faked === 0) console.log(`  ${c.dim}nothing faked: do your specs import { test } from "@nancys6549/antei/shadow"?${c.r}`);
  }
  console.log(`${c.dim}saved ${path.relative(process.cwd(), file)}${c.r}`);
  console.log(label === "before" ? `\nnext: fix the test, then \`antei verify ${specs.join(" ")}\` again (saved as "after"), then \`antei report\`` : `\nnext: antei report`);
}

export function loadRaces(cwd: string): HuntReport[] {
  const f = path.join(cwd, ".antei", "race.json");
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : [];
}

async function doRace() {
  const spec = positional[0];
  if (!spec || !fs.existsSync(spec)) {
    console.error('usage: antei race <spec> [-g "test title"] [--budget 60] [--workers 4] [--seed 1]');
    process.exit(2);
  }
  const config = findConfig(path.dirname(path.resolve(spec)));
  const cwd = config ? path.dirname(config) : process.cwd();
  const file = path.relative(cwd, path.resolve(spec)).replace(/\\/g, "/");
  const gi = argv.indexOf("-g");
  let titles: string[];
  if (gi >= 0 && argv[gi + 1]) titles = [argv[gi + 1]];
  else {
    const r = spawnSync(process.execPath, [playwrightCli(cwd), "test", file, "--list", "--reporter", "json"], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const found: string[] = [];
    const walk = (s: any) => { for (const sp of s.specs ?? []) found.push(sp.title); for (const sub of s.suites ?? []) walk(sub); };
    try { for (const s of JSON.parse(r.stdout.slice(r.stdout.indexOf("{"))).suites ?? []) walk(s); } catch {}
    titles = [...new Set(found)];
  }
  if (!titles.length) { console.error("antei race: no tests found in " + spec); process.exit(2); }
  const reports = loadRaces(cwd);
  for (const title of titles) {
    console.log(`\n${c.b}● ${title}${c.r}`);
    const r = await hunt({
      file, title, cwd,
      budget: Number(opt("budget", "60")), workers: Number(opt("workers", "4")), seed: Number(opt("seed", "1")),
      log: (m) => console.log(`${c.dim}  ${m}${c.r}`),
    });
    if (r.verdict === "race-found") {
      const rule = r.rules.map(([a, b]) => `${shortKey(a)} arrives before ${shortKey(b)}`).join(" AND ");
      console.log(`  ${c.red}${c.b}RACE FOUND${c.r} fails when ${rule}`);
      console.log(`  first failure on run ${r.runsToFailure}; minimal order fails ${r.confirm!.failed}/${r.confirm!.runs}; ${(r.ms / 1000).toFixed(1)}s`);
    } else if (r.verdict === "fails-without-reordering") console.log(`  fails even in normal order: not a response-order race (try antei verify)`);
    else console.log(`  ${c.grn}no response-order race${c.r} in ${r.explored} orders`);
    const at = reports.findIndex((x) => x.file === file && x.test === title);
    if (at >= 0) reports[at] = r; else reports.push(r);
    fs.mkdirSync(path.join(cwd, ".antei"), { recursive: true });
    fs.writeFileSync(path.join(cwd, ".antei", "race.json"), JSON.stringify(reports, null, 2));
  }
  const races = reports.filter((r) => r.file === file && r.verdict === "race-found").map((r) => ({ title: r.test, rules: r.rules }));
  if (races.length) {
    const repro = writeRepro(path.join(cwd, file), races);
    console.log(`\nrepro test that fails every time (needs only @playwright/test): ${path.relative(process.cwd(), repro)}`);
  }
  console.log(`next: antei report   (adds the race to flake-proof.html)`);
}

function doReport() {
  const config = findConfig(process.cwd());
  const cwd = config ? path.dirname(config) : process.cwd();
  const before = loadRun(cwd, "before"), after = loadRun(cwd, "after");
  const races = loadRaces(cwd);
  if (!before && !after && !races.length) { console.error("antei report: no runs yet. Run `antei verify <spec>` or `antei race <spec>` first."); process.exit(2); }
  const raw = scanFiles(findSpecs(cwd), config);
  const rel = <T extends { file: string }>(x: T): T => ({ ...x, file: path.relative(cwd, x.file).replace(/\\/g, "/") });
  const scan = { ...raw, files: raw.files.map((f) => ({ ...rel(f), findings: f.findings.map(rel) })), config: raw.config.map(rel) };
  const out = opt("out", path.join(cwd, "flake-proof.html"))!;
  fs.writeFileSync(out, renderReport({ project: path.basename(cwd), scan, before, after, races }));
  console.log(`wrote ${path.relative(process.cwd(), out) || out}`);
}

function doInit(dir: string) {
  const config = findConfig(dir);
  console.log(config ? `found ${path.relative(process.cwd(), config)}` : `${c.yel}no playwright.config.* found${c.r}; scanning anyway`);
  const res = doScan(dir, false);
  const worst = res.files.filter((f) => f.score > 0).sort((a, b) => b.score - a.score)[0];
  console.log(`\nnext:`);
  if (worst) console.log(`  antei verify ${path.relative(process.cwd(), worst.file)}    measure your most flake-prone spec`);
  console.log(`  antei fix ${dir}    see the fixes`);
}

function doQuarantine() {
  const sub = positional[0];
  const config = findConfig(process.cwd());
  const root = config ? path.dirname(config) : process.cwd();
  const file = Q.findQuarantineFile(root) || path.join(root, ".antei", "quarantine.json");
  let entries = Q.load(file);
  const now = new Date();
  if (sub === "add") {
    const name = positional[1];
    const reason = opt("reason");
    if (!name || !reason) { console.error('antei quarantine add "<test title>" --reason "why" [--owner name] [--days 14]'); process.exit(2); }
    const days = Number(opt("days", "14"));
    if (!(days > 0 && days <= 30)) { console.error("antei: --days must be between 1 and 30"); process.exit(2); }
    entries = Q.add(entries, name, { days, reason, owner: opt("owner") });
    Q.save(file, entries);
    const e = entries.find((x) => x.test === name)!;
    console.log(`quarantined "${name}" until ${e.expires}${e.owner ? ` (owner: ${e.owner})` : ""}\nsaved ${path.relative(process.cwd(), file)}; commit it so CI sees it`);
  } else if (sub === "remove") {
    const name = positional[1];
    const before = entries.length;
    entries = entries.filter((e) => e.test !== name);
    Q.save(file, entries);
    console.log(before === entries.length ? `not in quarantine: "${name}"` : `released "${name}"`);
  } else if (sub === "list" || sub === undefined) {
    if (!entries.length) return console.log("quarantine is empty");
    for (const e of entries) {
      const state = Q.isExpired(e, now) ? `${c.red}EXPIRED${c.r}` : `until ${e.expires}`;
      console.log(`${state.padEnd(18)} ${e.test}  ${c.dim}${e.owner || "no owner"}: ${e.reason}${c.r}`);
    }
  } else if (sub === "check") {
    const expired = entries.filter((e) => Q.isExpired(e, now));
    if (!expired.length) { console.log(`quarantine ok: ${entries.length} parked test(s), none expired`); return; }
    for (const e of expired) console.error(`${c.red}expired ${e.expires}${c.r}  ${e.test}  ${c.dim}${e.owner || "no owner"}: ${e.reason}${c.r}`);
    console.error(`\n${expired.length} quarantined test(s) expired: fix them, or re-park with a new reason (antei quarantine add ... --days N)`);
    process.exit(1);
  } else {
    console.error(`antei quarantine: unknown subcommand "${sub}"`); process.exit(2);
  }
}

function doCi() {
  const base = opt("base", process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : "origin/main")!;
  const failOn = (opt("fail-on", "none") as "high" | "medium" | "low" | "none");
  const res = runCi(process.cwd(), base);
  const md = ciMarkdown(res);
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
  const out = opt("out");
  if (out) fs.writeFileSync(out, md + "\n");
  if (failOn !== "none" && failsAt(res, failOn)) {
    console.error(`\nantei: failing because this PR adds ${failOn}-severity issues (--fail-on ${failOn})`);
    process.exit(1);
  }
}

switch (cmd) {
  case "ci": doCi(); break;
  case "quarantine": doQuarantine(); break;
  case "scan": doScan(positional[0] || ".", flag("json")); break;
  case "fix": doFix(positional[0] || ".", flag("apply")); break;
  case "verify": doVerify(); break;
  case "race": doRace().catch((e) => { console.error(e.message || e); process.exit(1); }); break;
  case "report": doReport(); break;
  case "init": doInit(positional[0] || "."); break;
  case undefined: case "-h": case "--help": case "help": console.log(HELP); break;
  default: console.error(`antei: unknown command "${cmd}"\n\n${HELP}`); process.exit(2);
}
