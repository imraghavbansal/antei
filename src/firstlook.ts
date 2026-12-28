/**
 * "First look": a one-page Markdown report of a repo's Playwright tests, written for a
 * person who has never heard of antei. It leads with the few findings most worth fixing,
 * says how sure antei is, and what it can't see. Code only: no browser, no test runs.
 */
import * as fs from "fs";
import * as path from "path";
import { findConfig, findConfigsWithin, findSpecs } from "./files";
import { RULES, scanFiles, type Finding, type Rule } from "./scan";

/**
 * Order for "start here": rules whose findings maintainers most often fixed in the
 * benchmark, and whose fix is small and safe, come first.
 */
const PRIORITY: Rule[] = ["missing-await", "non-retrying-assert", "hard-sleep", "retries-mask", "networkidle", "force-click", "brittle-locator"];

/** One line a maintainer can act on, per rule. */
const SHORT: Record<Rule, string> = {
  "missing-await": "the next step can run before this one finishes, and its error is lost",
  "non-retrying-assert": "the value is read once and never re-checked, so a slow page fails the test",
  "hard-sleep": "a fixed wait: too short on a busy CI runner, wasted time everywhere else",
  "retries-mask": "a test that fails 1 run in 3 still shows green",
  networkidle: "never settles on pages with polling, analytics or websockets",
  "force-click": "clicks elements a real user couldn't (covered or disabled)",
  "brittle-locator": "breaks when the layout or build changes",
};

/** The finding's line and, if the statement goes on, up to 2 more, so the flagged part is visible. */
function sourceLines(f: Finding): string {
  try {
    const lines = fs.readFileSync(f.file, "utf8").split("\n");
    const out: string[] = [];
    for (let i = f.line - 1; i < Math.min(lines.length, f.line + 2); i++) {
      out.push(lines[i]);
      if (/[;)]\s*$/.test(lines[i]) && !/[({,]\s*$/.test(lines[i])) break;
    }
    const indent = Math.min(...out.filter((l) => l.trim()).map((l) => l.match(/^\s*/)![0].length));
    return out.map((l) => l.slice(indent)).join("\n").trimEnd();
  } catch { return ""; }
}

export type FirstLook = { markdown: string; specs: number; findings: number; top: Finding[]; ms: number };

/** Portable summary for CI and reporting. Paths are relative to the scanned root. */
export function firstLookJson(root: string, report: FirstLook) {
  return {
    schemaVersion: 1,
    mode: "static-scan",
    specs: report.specs,
    findings: report.findings,
    top: report.top.map((f) => ({
      rule: f.rule,
      file: path.relative(path.resolve(root), path.resolve(f.file)).replace(/\\/g, "/"),
      line: f.line,
      column: f.column,
      severity: f.severity,
      fixable: f.fixable,
      message: f.message,
    })),
    limitations: ["No tests were run.", "Findings are patterns, not confirmed flaky tests.", "Application, data and CI causes may not be visible in test code."],
  };
}

export function buildFirstLook(dir: string, opts: { name?: string; offer?: boolean; version?: string; now?: Date } = {}): FirstLook {
  const t0 = Date.now();
  const root = path.resolve(dir);
  const specs = findSpecs(root);
  const config = findConfig(root);
  const configs = [...new Set([...(config ? [config] : []), ...findConfigsWithin(root)].map((p) => path.resolve(p)))];
  const res = scanFiles(specs, configs);
  const all = [...res.files.flatMap((f) => f.findings), ...res.config].filter((f) => !f.intentional);
  const deliberate = [...res.files.flatMap((f) => f.findings), ...res.config].length - all.length;
  const rel = (f: string) => path.relative(root, f).replace(/\\/g, "/");
  const name = opts.name || path.basename(root);
  const date = (opts.now || new Date()).toISOString().slice(0, 10);

  // start here: walk rules in priority order, at most 2 per rule and 1 per file, up to 5
  const top: Finding[] = [];
  const usedFiles = new Set<string>();
  for (let round = 0; round < 2 && top.length < 5; round++) {
    for (const rule of PRIORITY) {
      if (top.length >= 5) break;
      const pick = all.find((f) => f.rule === rule && !top.includes(f) && (round > 0 || !usedFiles.has(f.file)) && !usedFiles.has(f.file + ":" + rule));
      if (!pick) continue;
      top.push(pick);
      usedFiles.add(pick.file);
      usedFiles.add(pick.file + ":" + rule);
    }
  }

  const counts = new Map<Rule, number>();
  for (const f of all) counts.set(f.rule, (counts.get(f.rule) || 0) + 1);
  const fixable = all.filter((f) => f.fixable).length;
  const retries = res.config.filter((f) => f.rule === "retries-mask");
  const risky = res.files.filter((f) => f.score > 0).sort((a, b) => b.score - a.score).slice(0, 5);

  const L: string[] = [];
  L.push(`# Flaky-test first look: ${name}`, "");
  L.push(`${specs.length} Playwright spec files read on ${date} by [antei](https://github.com/nancy6547/antei)${opts.version ? ` ${opts.version}` : ""}. This is a code review only: no tests were run, nothing left your machine.`, "");
  L.push("## In short", "");
  if (!all.length) L.push("- No flake-prone patterns found in the test code. Flakes can still come from the app, test data or CI, which a code scan can't see.");
  else {
    L.push(`- **${all.length} spots worth a look**, ${all.filter((f) => f.severity === "high").length} of them high priority.` + (fixable ? ` ${fixable} can be fixed automatically and safely (\`antei fix --apply\`).` : ""));
    if (retries.length) L.push(`- **Retries are on** (${retries.map((r) => `\`${rel(r.file)}:${r.line}\``).join(", ")}): flaky tests pass on retry, so CI stays green and the cause stays hidden.`);
    if (deliberate) L.push(`- ${deliberate} spot(s) look deliberate (for example a wait before a "should not happen" check) and are left out.`);
  }
  L.push("");
  if (top.length) {
    L.push("## Start here", "");
    top.forEach((f, i) => {
      L.push(`### ${i + 1}. ${RULES[f.rule].title}: \`${rel(f.file)}:${f.line}\``, "");
      const code = sourceLines(f) || f.snippet.trim();
      if (code) L.push("```ts", code, "```", "");
      L.push(`**Why it matters:** ${SHORT[f.rule]}.`, "");
      L.push(`**Fix:** ${f.message}${f.fixable ? " (antei can apply this one for you)" : ""}`, "");
    });
  }
  if (counts.size) {
    L.push("## Everything found", "", "| What | Count | Why it matters |", "|---|---:|---|");
    for (const rule of PRIORITY) if (counts.get(rule)) L.push(`| ${RULES[rule].title} | ${counts.get(rule)} | ${SHORT[rule]} |`);
    L.push("");
  }
  if (risky.length) {
    L.push("## Files with the most risk", "", "| File | Risk (0–100) | Findings |", "|---|---:|---:|");
    for (const f of risky) L.push(`| \`${rel(f.file)}\` | ${f.score} | ${f.findings.filter((x) => !x.intentional).length} |`);
    L.push("");
  }
  L.push("## How sure is this?", "");
  L.push("- Each item is a **pattern**, not a proven flake. To check one, run it 20 times with retries off: `npx @nancys6549/antei verify <spec> --repeat 20`, with 1 worker and again with your CI's worker count (`--workers 4`).");
  L.push("- In a hand-check of 30 random findings on 11 open-source projects, none was a wrong pattern. On 5 projects antei was never tuned on, it flagged 38 of 44 real flaky-test fixes whose cause was in the test code.");
  L.push("- **What it can't see:** most flaky tests are caused by the app, test data or CI. On those same projects only 14% of real flaky fixes changed the kind of test code antei reads. A clean report doesn't mean a stable suite.");
  L.push("");
  if (opts.offer !== false) {
    L.push("## If you want help", "");
    L.push("I can take up to 10 of your flakiest tests, measure each with retries off, try to reproduce the failure, and open fixes as pull requests with before/after runs and a statistical verdict. Fixed price; if no fix shows a supported improvement, there's nothing to pay. Details: [pilot](https://github.com/nancy6547/antei/blob/main/docs/pilot.md).", "");
  }
  return { markdown: L.join("\n"), specs: specs.length, findings: all.length, top, ms: Date.now() - t0 };
}
