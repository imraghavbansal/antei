#!/usr/bin/env node
import * as fs from "fs";
import * as path from "path";
import { findConfig, findConfigsWithin, findSpecs } from "./files";
import { fixSource, unifiedDiff } from "./fix";
import { renderReport } from "./report";
import { RULES, scanFiles } from "./scan";
import { loadRun, runVerify, saveRun, totals } from "./verify";

const HELP = `antei: find, fix and prove flaky Playwright tests

  antei init [dir]                   detect your Playwright setup, scan, print a scorecard
  antei scan [dir] [--json]          sub-second static scan, no browser
  antei fix [dir] [--apply]          show safe fixes as a diff; --apply writes only provably safe ones
  antei verify <spec...> [--repeat 10] [--label before|after] [--project name] [--shadow]
                                     run just these specs N times with retries off and save the result
                                     --shadow: fake risky requests (checkout, payment, delete, send...)
                                     so tests can hit real staging with nothing real happening
                                     (tests must import { test } from "antei/shadow")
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
    if (argv[i].startsWith("--")) { if (["repeat", "label", "out", "project"].includes(argv[i].slice(2))) i++; continue; }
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
  console.log(`running ${rel.join(", ")} ${repeat}x with retries 0 (label: ${label})...`);
  const run = runVerify({ cwd, specs: rel, repeat, label, project: opt("project"), shadow: flag("shadow") });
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
    if (run.shadow.faked === 0) console.log(`  ${c.dim}nothing faked: do your specs import { test } from "antei/shadow"?${c.r}`);
  }
  console.log(`${c.dim}saved ${path.relative(process.cwd(), file)}${c.r}`);
  console.log(label === "before" ? `\nnext: fix the test, then \`antei verify ${specs.join(" ")}\` again (saved as "after"), then \`antei report\`` : `\nnext: antei report`);
}

function doReport() {
  const config = findConfig(process.cwd());
  const cwd = config ? path.dirname(config) : process.cwd();
  const before = loadRun(cwd, "before"), after = loadRun(cwd, "after");
  if (!before && !after) { console.error("antei report: no verify runs yet. Run `antei verify <spec>` first."); process.exit(2); }
  const raw = scanFiles(findSpecs(cwd), config);
  const rel = <T extends { file: string }>(x: T): T => ({ ...x, file: path.relative(cwd, x.file).replace(/\\/g, "/") });
  const scan = { ...raw, files: raw.files.map((f) => ({ ...rel(f), findings: f.findings.map(rel) })), config: raw.config.map(rel) };
  const out = opt("out", path.join(cwd, "flake-proof.html"))!;
  fs.writeFileSync(out, renderReport({ project: path.basename(cwd), scan, before, after }));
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

switch (cmd) {
  case "scan": doScan(positional[0] || ".", flag("json")); break;
  case "fix": doFix(positional[0] || ".", flag("apply")); break;
  case "verify": doVerify(); break;
  case "report": doReport(); break;
  case "init": doInit(positional[0] || "."); break;
  case undefined: case "-h": case "--help": case "help": console.log(HELP); break;
  default: console.error(`antei: unknown command "${cmd}"\n\n${HELP}`); process.exit(2);
}
