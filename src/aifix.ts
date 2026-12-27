/**
 * `antei fix <spec> --ai`: an LLM proposes a fix, antei proves it.
 *
 * 1. Gather evidence: antei's findings for the file, and the errors from a burn-in under
 *    stress (retries off), so the model sees how the test actually fails.
 * 2. Ask the model for the whole corrected file (your own ANTHROPIC_API_KEY or OPENAI_API_KEY).
 * 3. Reject unsafe answers before running anything: tests removed or renamed, new sleeps,
 *    retries, skips or timeouts raised, a file that doesn't parse, or more antei findings.
 * 4. Write the candidate, burn it in under stress. Keep it only if every run passes;
 *    otherwise restore the original and try again with the new errors.
 *
 * The original file is always restored unless a candidate passes every run.
 */
import * as fs from "fs";
import * as path from "path";
import * as ts from "typescript";
import { scanSource, Finding } from "./scan";
import { runVerify, totals, VerifyRun } from "./verify";
import { fixSource } from "./fix";
import { verdict } from "./stats";

export interface AiUsage { input: number; output: number }
export interface AiProvider {
  name: string;
  complete(system: string, user: string): Promise<string>;
  usage?: AiUsage; // running total of tokens, when the provider reports them
}

export function providerFromEnv(model?: string): AiProvider | null {
  const mock = process.env.ANTEI_AI_MOCK; // tests: a file (or files separated by ;) returned in turn
  if (mock) {
    const files = mock.split(";");
    let i = 0;
    const p: AiProvider = { name: "mock", usage: { input: 0, output: 0 }, complete: async (sys, user) => {
      const out = "```ts\n" + fs.readFileSync(files[Math.min(i++, files.length - 1)], "utf8") + "\n```";
      p.usage!.input += Math.ceil((sys.length + user.length) / 4); p.usage!.output += Math.ceil(out.length / 4); // rough, ~4 chars per token
      return out;
    } };
    return p;
  }
  if (process.env.ANTHROPIC_API_KEY) {
    const m = model || process.env.ANTEI_AI_MODEL || "claude-sonnet-4-5";
    const p: AiProvider = {
      name: `anthropic:${m}`, usage: { input: 0, output: 0 },
      async complete(system, user) {
        const r = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01" },
          body: JSON.stringify({ model: m, max_tokens: 8000, system, messages: [{ role: "user", content: user }] }),
        });
        const j: any = await r.json();
        if (!r.ok) throw new Error(`Anthropic API ${r.status}: ${j?.error?.message || JSON.stringify(j).slice(0, 200)}`);
        p.usage!.input += j.usage?.input_tokens || 0; p.usage!.output += j.usage?.output_tokens || 0;
        return (j.content || []).map((c: any) => c.text || "").join("");
      },
    };
    return p;
  }
  if (process.env.OPENAI_API_KEY) {
    const m = model || process.env.ANTEI_AI_MODEL || "gpt-4.1";
    const base = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
    const p: AiProvider = {
      name: `openai:${m}`, usage: { input: 0, output: 0 },
      async complete(system, user) {
        const r = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
          body: JSON.stringify({ model: m, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
        });
        const j: any = await r.json();
        if (!r.ok) throw new Error(`OpenAI API ${r.status}: ${j?.error?.message || JSON.stringify(j).slice(0, 200)}`);
        p.usage!.input += j.usage?.prompt_tokens || 0; p.usage!.output += j.usage?.completion_tokens || 0;
        return j.choices?.[0]?.message?.content || "";
      },
    };
    return p;
  }
  return null;
}

export const SYSTEM = `You fix flaky Playwright tests. Reply with the complete corrected test file in one \`\`\`ts code block and nothing else after it.
Rules:
- Change only what is needed to make the test reliable. Keep every test, its title and what it checks.
- Never add waitForTimeout, sleeps, setTimeout, retries, test.skip, test.fixme, or larger timeouts.
- Prefer web-first assertions that retry (await expect(locator).toBeVisible() / toHaveText() / toHaveCount() / toHaveURL()), expect.poll, page.waitForResponse for a specific request, and user-facing locators (getByRole, getByLabel, getByTestId).
- Await every Playwright action and assertion.
- Keep the imports as they are.`;

export function buildPrompt(file: string, code: string, findings: Finding[], run: VerifyRun | null, feedback?: string): string {
  const fnd = findings.filter((f) => !f.intentional).map((f) => `- line ${f.line} [${f.rule}]: ${f.message}`).join("\n") || "- none";
  const fails = run ? run.tests.filter((t) => t.failed).map((t) =>
    `- "${t.title}": failed ${t.failed}/${t.runs} with retries off${run.stress ? ` (API calls slowed up to ${run.stress.maxDelayMs} ms)` : ""}. Cause: ${t.errors[0]?.bucket}. Error: ${t.errors[0]?.message.slice(0, 500)}`).join("\n") : "";
  return `File: ${file}

\`\`\`ts
${code}
\`\`\`

What antei found in the code:
${fnd}
${fails ? `\nHow it fails when run:\n${fails}\n` : ""}${feedback ? `\nYour previous attempt was rejected:\n${feedback}\n` : ""}
Return the whole corrected file.`;
}

export function extractCode(reply: string): string | null {
  const blocks = [...reply.matchAll(/```(?:ts|typescript|js|javascript|tsx)?\s*\n([\s\S]*?)```/g)].map((m) => m[1]);
  if (!blocks.length) return null;
  return blocks.sort((a, b) => b.length - a.length)[0].replace(/\s+$/, "") + "\n";
}

function testTitles(code: string, file: string): string[] {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n)) {
      const callee = n.expression.getText(sf);
      if (/^test(\.(only|describe|describe\.(serial|parallel|only)))?$/.test(callee) && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) out.push(`${callee}:${n.arguments[0].text}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out.sort();
}

function parses(code: string, file: string): string | null {
  const out = ts.transpileModule(code, { reportDiagnostics: true, fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
  const d = (out.diagnostics || []).find((x) => x.category === ts.DiagnosticCategory.Error);
  return d ? ts.flattenDiagnosticMessageText(d.messageText, "\n") : null;
}

const count = (re: RegExp, s: string) => (s.match(re) || []).length;

/** Reasons to reject a candidate without running it. Empty = safe to try. */
export function guard(original: string, candidate: string, file: string): string[] {
  const why: string[] = [];
  const err = parses(candidate, file);
  if (err) why.push(`the file doesn't parse: ${err}`);
  const a = testTitles(original, file), b = testTitles(candidate, file);
  const missing = a.filter((t) => !b.includes(t));
  if (missing.length) why.push(`tests were removed or renamed: ${missing.map((t) => t.split(":").slice(1).join(":")).join(", ")}`);
  const checks: [string, RegExp][] = [
    ["waitForTimeout / sleep", /waitForTimeout\s*\(|\bsleep\s*\(|new Promise\s*\(\s*\(?\w*\)?\s*=>\s*setTimeout/g],
    ["test.skip / test.fixme", /\btest\.(skip|fixme)\b|\.skip\s*\(/g],
    ["retries", /\bretries\s*[:=]/g],
    ["test.setTimeout / slow", /\btest\.(setTimeout|slow)\s*\(/g],
    ["expect assertions", /\bexpect(\.soft|\.poll)?\s*\(/g],
  ];
  for (const [label, re] of checks) {
    const before = count(re, original), after = count(re, candidate);
    if (label === "expect assertions") { if (after < before) why.push(`assertions were removed (${before} → ${after})`); }
    else if (after > before) why.push(`it adds ${label}`);
  }
  // a longer sleep or a bigger timeout passes a burn-in without fixing anything
  const sleepLines = (c: string) => c.split("\n").map((l) => l.trim()).filter((l) => /waitForTimeout\s*\(|\bsleep\s*\(|setTimeout\s*\(/.test(l));
  const before = new Set(sleepLines(original));
  const changedSleeps = sleepLines(candidate).filter((l) => !before.has(l));
  if (changedSleeps.length && !why.some((w) => w.includes("sleep"))) why.push(`it adds or lengthens a sleep: ${changedSleeps[0].slice(0, 80)}`);
  const maxTimeout = (c: string) => Math.max(0, ...[...c.matchAll(/\btimeout\s*:\s*([\d_]+)/g)].map((m) => Number(m[1].replace(/_/g, ""))));
  if (maxTimeout(candidate) > Math.max(maxTimeout(original), 0) && maxTimeout(candidate) > 5000) why.push(`it raises a timeout to ${maxTimeout(candidate)} ms`);
  const fb = scanSource(original, file).filter((f) => !f.intentional).length;
  const fa = scanSource(candidate, file).filter((f) => !f.intentional).length;
  if (fa > fb) why.push(`antei finds more problems in it (${fb} → ${fa})`);
  if (candidate.trim() === original.trim()) why.push("it is unchanged");
  return why;
}

export interface AiFixResult {
  kept: boolean;
  proposed?: string; // where the proven fix was saved for review
  verdict?: import("./stats").Verdict;
  confirm?: { passed: number; runs: number };
  usage?: AiUsage;
  testMinutes?: number;
  deterministic?: { applied: number; before?: { passed: number; runs: number }; after?: { passed: number; runs: number }; verdict?: string };
  provider: string;
  attempts: { n: number; rejected?: string[]; passed?: number; runs?: number; failures?: string }[];
  before?: { passed: number; runs: number };
  after?: { passed: number; runs: number };
  diff?: string;
}

export async function aiFix(opts: { cwd: string; spec: string; repeat: number; stress: number; tries: number; provider: AiProvider; apply?: boolean; dry?: boolean; log: (s: string) => void }): Promise<AiFixResult> {
  const abs = path.join(opts.cwd, opts.spec);
  const original = fs.readFileSync(abs, "utf8");
  const backupDir = path.join(opts.cwd, ".antei", "backup");
  fs.mkdirSync(backupDir, { recursive: true });
  fs.writeFileSync(path.join(backupDir, path.basename(opts.spec)), original);
  const res: AiFixResult = { kept: false, provider: opts.provider.name, attempts: [], testMinutes: 0 };
  const burn = (label: string, extra: string[] = []) => { const r = runVerify({ cwd: opts.cwd, specs: [opts.spec], repeat: opts.repeat, label, stress: opts.stress, extra }); res.testMinutes! += r.durationMs / 60000; return r; };

  opts.log(`burn-in before: ${opts.repeat}x, retries off, API calls slowed up to ${opts.stress} ms...`);
  let run: VerifyRun | null = burn("ai-before");
  const tb = totals(run);
  res.before = { passed: tb.passed, runs: tb.runs };
  opts.log(`  ${tb.passed}/${tb.runs} passed`);
  if (tb.failed === 0 && scanSource(original, abs).filter((f) => !f.intentional).length === 0) {
    opts.log("  nothing to fix: it passes every run and antei finds nothing in it");
    return res;
  }

  // baseline: antei's own safe fix (adds missing awaits). If that alone is enough, no AI is needed.
  const det = fixSource(original, abs);
  res.deterministic = { applied: det.applied.length };
  if (det.applied.length) {
    fs.writeFileSync(abs, det.fixed);
    opts.log(`deterministic fix first (${det.applied.length} missing await(s)); burn-in...`);
    const dr = totals(burn("ai-deterministic"));
    fs.writeFileSync(abs, original);
    const dv = verdict(res.before!, { passed: dr.passed, runs: dr.runs });
    res.deterministic = { applied: det.applied.length, before: res.before, after: { passed: dr.passed, runs: dr.runs }, verdict: dv.verdict };
    opts.log(`  ${dr.passed}/${dr.runs}  ->  ${dv.verdict}`);
    if (dv.verdict === "SUPPORTED") { opts.log("  the safe fix is enough; skipping AI (use `antei fix --apply`)"); res.usage = opts.provider.usage; return res; }
  }

  let feedback: string | undefined;
  try {
    for (let n = 1; n <= opts.tries; n++) {
      opts.log(`attempt ${n}/${opts.tries}: asking ${opts.provider.name}...`);
      const reply = await opts.provider.complete(SYSTEM, buildPrompt(opts.spec, original, scanSource(original, abs), run, feedback));
      const cand = extractCode(reply);
      if (!cand) { res.attempts.push({ n, rejected: ["no code block in the reply"] }); feedback = "Your reply had no ```ts code block with the file."; continue; }
      const why = guard(original, cand, abs);
      if (why.length) {
        opts.log(`  rejected without running: ${why.join("; ")}`);
        res.attempts.push({ n, rejected: why });
        feedback = why.map((w) => `- ${w}`).join("\n");
        continue;
      }
      fs.writeFileSync(abs, cand);
      opts.log(`  safe to try; burn-in: ${opts.repeat}x under stress...`);
      // selection stops at the first failure: a candidate that fails once is out, so the other runs are wasted.
      // The fresh confirmation below always runs in full.
      const r = burn("ai-select", ["--max-failures=1"]);
      const t = totals(r);
      const failures = r.tests.filter((x) => x.failed).map((x) => `"${x.title}" failed ${x.failed}/${x.runs}: ${x.errors[0]?.message.slice(0, 300)}`).join("\n");
      res.attempts.push({ n, passed: t.passed, runs: t.runs, ...(failures ? { failures } : {}) });
      opts.log(`  ${t.passed}/${t.runs} passed`);
      if (t.runs > 0 && t.failed === 0) {
        // the selection run picked this candidate, so it is biased in its favour: confirm on fresh runs
        opts.log(`  passed selection; confirming on ${opts.repeat} fresh runs under the same conditions...`);
        const conf = totals(burn("ai-confirm"));
        res.confirm = { passed: conf.passed, runs: conf.runs };
        res.verdict = verdict(res.before!, res.confirm);
        opts.log(`  fresh runs: ${conf.passed}/${conf.runs}  ->  ${res.verdict.verdict}`);
        res.after = res.confirm;
        res.diff = lineDiff(original, cand, opts.spec);
        const dir = path.join(opts.cwd, ".antei", "proposed");
        fs.mkdirSync(dir, { recursive: true });
        res.proposed = path.join(".antei", "proposed", path.basename(opts.spec));
        fs.writeFileSync(path.join(opts.cwd, res.proposed), cand);
        fs.writeFileSync(path.join(dir, path.basename(opts.spec) + ".diff"), res.diff + "\n");
        res.kept = !!opts.apply && !opts.dry && res.verdict.verdict === "SUPPORTED";
        if (!res.kept) fs.writeFileSync(abs, original);
        res.usage = opts.provider.usage;
        return res;
      }
      fs.writeFileSync(abs, original);
      run = r;
      feedback = `It still failed ${t.failed} of ${t.runs} runs:\n${failures}`;
    }
  } finally {
    if (!res.kept) fs.writeFileSync(abs, original);
  }
  res.usage = opts.provider.usage;
  return res;
}

/** A small line diff for display (LCS on lines). */
export function lineDiff(a: string, b: string, file: string): string {
  const A = a.split("\n"), B = b.split("\n");
  const m = A.length, n = B.length;
  const L: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [`--- a/${file}`, `+++ b/${file} (proven)`];
  let i = 0, j = 0;
  while (i < m || j < n) {
    if (i < m && j < n && A[i] === B[j]) { i++; j++; continue; }
    if (j < n && (i >= m || L[i][j + 1] >= L[i + 1][j])) out.push(`+${B[j++]}`);
    else out.push(`-${A[i++]}`);
  }
  return out.join("\n");
}
