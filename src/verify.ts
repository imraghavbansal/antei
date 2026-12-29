/**
 * Burn-in: run only the given specs N times with retries off, so a flaky test
 * can't hide behind a retry, and record every result.
 */
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

export type Bucket = "timing" | "api_race" | "shared_state" | "external_network" | "visual_env" | "locator" | "unknown";

export type TestStat = {
  id: string;
  file: string;
  title: string;
  runs: number;
  passed: number;
  failed: number;
  errors: { message: string; bucket: Bucket; evidence: string; signature?: string }[];
  /** every run in order: "p" passed, "f" failed */
  outcomes?: ("p" | "f")[];
  /** total time of all runs, ms */
  totalMs?: number;
};

export type VerifyRun = {
  label: string;
  when: string;
  command: string;
  repeat: number;
  /** Playwright workers used (default 1) */
  workers?: number;
  /** errors Playwright hit before any test ran (a spec that doesn't compile, a missing import...) */
  loadErrors?: string[];
  durationMs: number;
  tests: TestStat[];
  /** present when run with --shadow: risky requests answered with a fake success */
  shadow?: { faked: number; byEndpoint: Record<string, number>; testsWithFakes: number };
  /** present when run with --stress */
  stress?: { maxDelayMs: number };
  /** present when run with --replay: API responses served from recordings */
  replay?: { runs: number; served: number; misses: string[]; missingRecordings: string[] };
};

const RULES: [Bucket, RegExp, string][] = [
  ["external_network", /net::ERR_|ECONNRESET|ECONNREFUSED|ETIMEDOUT|socket hang up|\b(429|502|503|504)\b/i, "network error or 429/5xx status in the failure"],
  ["visual_env", /intercepts pointer events|not stable|element is outside of the viewport|is not visible|animation/i, "element covered, moving or off-screen when the action ran"],
  ["locator", /strict mode violation|resolved to \d+ elements/i, "locator matched more than one element"],
  ["shared_state", /already exists|duplicate|unique constraint|409|already (registered|taken)/i, "state left over from another test"],
  ["api_race", /Expected.*Received|toHaveText|toHaveCount|toEqual|toBe\(/is, "assertion saw a different value than expected (data arrived late or out of order)"],
  ["timing", /Timeout \d+ms exceeded|waiting for|Test timeout/i, "a wait timed out"],
];

/**
 * A short label for "the same failure": the error line plus the detail it was about,
 * with ids, numbers and durations removed. Runs that fail with different signatures are
 * probably different problems, and only one of them may be the flake you are fixing.
 */
export function signatureOf(message: string): string {
  const lines = message.split("\n").map((l) => l.trim()).filter(Boolean);
  const head = (lines[0] || "").replace(/^Error:\s*/, "");
  const locator = lines.find((l) => /^Locator:/.test(l)) || "";
  const outcome = lines.slice(1).find((l) => /not found|closed|serialize|^Received/i.test(l) && !/^\+\s*Received/.test(l))
    // object diffs (toMatchObject/toEqual): the first changed value names the state that differed
    || lines.find((l) => /^\+\s+"[^"]+":\s*"/.test(l)) || "";
  const detail = [locator, outcome].filter(Boolean).join(" · ");
  return `${head}${detail ? " · " + detail : ""}`
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "<id>")
    .replace(/\b\d+(\.\d+)?(ms|s|px)?\b/g, "N")
    .replace(/\s+/g, " ").slice(0, 140);
}

/** Distinct failure signatures across tests, most common first. */
export function signatures(tests: TestStat[]): { signature: string; count: number; tests: string[] }[] {
  const m = new Map<string, { signature: string; count: number; tests: string[] }>();
  for (const t of tests) for (const e of t.errors) {
    const k = e.signature || signatureOf(e.message);
    const g = m.get(k) || { signature: k, count: 0, tests: [] };
    g.count++; if (!g.tests.includes(t.title)) g.tests.push(t.title);
    m.set(k, g);
  }
  return [...m.values()].sort((a, b) => b.count - a.count);
}

export function classify(message: string): { bucket: Bucket; evidence: string } {
  for (const [bucket, re, why] of RULES) {
    const m = message.match(re);
    if (m) return { bucket, evidence: `${why}: "${m[0].slice(0, 60)}"` };
  }
  return { bucket: "unknown", evidence: "no known pattern in the error" };
}

function strip(s: string) {
  return s.replace(/\u001b\[[0-9;]*m/g, "");
}

/** Turn Playwright's JSON reporter output into per-test stats. */
export function parseReport(report: any, root: string): TestStat[] {
  const stats = new Map<string, TestStat>();
  const walk = (suite: any, titles: string[]) => {
    const t = suite.title && !/\.(spec|test)\.\w+$/.test(suite.title) ? [...titles, suite.title] : titles;
    for (const spec of suite.specs || []) {
      const file = path.relative(root, path.resolve(root, spec.file || suite.file || ""));
      const title = [...t, spec.title].filter(Boolean).join(" › ");
      const id = `${file}::${title}`;
      const st: TestStat = stats.get(id) || { id, file, title, runs: 0, passed: 0, failed: 0, errors: [], outcomes: [], totalMs: 0 };
      for (const test of spec.tests || []) {
        for (const r of test.results || []) {
          if (r.status === "skipped") continue;
          st.runs++;
          st.totalMs = (st.totalMs || 0) + (r.duration || 0);
          (st.outcomes ||= []).push(r.status === "passed" ? "p" : "f");
          if (r.status === "passed") st.passed++;
          else {
            st.failed++;
            const msg = strip((r.error && (r.error.message || r.error.value)) || (r.errors && r.errors[0] && r.errors[0].message) || r.status);
            st.errors.push({ message: msg.split("\n").slice(0, 3).join(" ").slice(0, 300), ...classify(msg), signature: signatureOf(msg) });
          }
        }
      }
      stats.set(id, st);
    }
    for (const child of suite.suites || []) walk(child, t);
  };
  for (const s of report.suites || []) walk(s, []);
  return [...stats.values()];
}

function collectShadow(dir: string): VerifyRun["shadow"] {
  if (!fs.existsSync(dir)) return { faked: 0, byEndpoint: {}, testsWithFakes: 0 };
  const byEndpoint: Record<string, number> = {};
  let faked = 0, testsWithFakes = 0;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    const rec = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    if (rec.actions.length) testsWithFakes++;
    for (const a of rec.actions) {
      faked++;
      let p = a.url;
      try { p = new URL(a.url).pathname; } catch {}
      const key = `${a.method} ${p}`;
      byEndpoint[key] = (byEndpoint[key] || 0) + 1;
    }
  }
  return { faked, byEndpoint, testsWithFakes };
}

export function runVerify(opts: { cwd: string; specs: string[]; repeat: number; label: string; project?: string; workers?: number; extra?: string[]; shadow?: boolean; stress?: number; replay?: boolean; replayOut?: string }): VerifyRun {
  const shadowDir = path.join(opts.cwd, ".antei", `shadow-${opts.label}`);
  if (opts.shadow || opts.stress) fs.rmSync(shadowDir, { recursive: true, force: true });
  const args = ["playwright", "test", ...opts.specs, `--repeat-each=${opts.repeat}`, "--retries=0", "--reporter=json", `--workers=${opts.workers || 1}`,
    ...(opts.project ? [`--project=${opts.project}`] : []), ...(opts.extra || [])];
  const t0 = Date.now();
  const res = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    cwd: opts.cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, shell: process.platform === "win32",
    env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: "", ...(opts.shadow ? { ANTEI_SHADOW: "1" } : {}), ...(opts.stress ? { ANTEI_STRESS: String(opts.stress) } : {}), ...(opts.shadow || opts.stress ? { ANTEI_SHADOW_DIR: shadowDir } : {}), ...(opts.replay ? { ANTEI_REPLAY: "replay", ...(opts.replayOut ? { ANTEI_REPLAY_OUT: opts.replayOut } : {}) } : {}) },
  });
  const out = res.stdout || "";
  // Ctrl+C: Playwright stops early and may still print a partial report. Never treat that as a result.
  if (res.signal === "SIGINT" || res.signal === "SIGTERM" || res.status === 130 || /"status":\s*"interrupted"/.test(out)) {
    throw Object.assign(new Error("interrupted"), { interrupted: true });
  }
  const jsonStart = out.indexOf("{");
  if (jsonStart < 0) throw new Error("Playwright produced no JSON report.\n" + (res.stderr || out).slice(0, 2000));
  const report = JSON.parse(out.slice(jsonStart));
  return {
    label: opts.label, when: new Date().toISOString(), command: "npx " + args.join(" "), repeat: opts.repeat, workers: opts.workers || 1,
    durationMs: Date.now() - t0, tests: parseReport(report, opts.cwd),
    loadErrors: (report.errors || []).map((e: any) => String(e.message || e.value || e).replace(/\x1b\[[0-9;]*m/g, "").split("\n").slice(0, 3).join(" ").slice(0, 300)),
    ...(opts.shadow ? { shadow: collectShadow(shadowDir) } : {}),
    ...(opts.stress ? { stress: { maxDelayMs: opts.stress } } : {}),
    ...(opts.replay ? { replay: collectReplay(opts.replayOut) } : {}),
  };
}

export function collectReplay(dir?: string) {
  const out = { runs: 0, served: 0, misses: [] as string[], missingRecordings: [] as string[] };
  if (!dir || !fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir)) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    out.runs++;
    if (d.missing) { if (!out.missingRecordings.includes(d.title)) out.missingRecordings.push(d.title); continue; }
    out.served += d.replayed || 0;
    for (const m of d.misses || []) if (!out.misses.includes(m)) out.misses.push(m);
  }
  return out;
}

export function saveRun(cwd: string, run: VerifyRun): string {
  const dir = path.join(cwd, ".antei");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${run.label}.json`);
  fs.writeFileSync(file, JSON.stringify(run, null, 2));
  return file;
}

export function loadRun(cwd: string, label: string): VerifyRun | null {
  const file = path.join(cwd, ".antei", `${label}.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
}

export function totals(run: VerifyRun) {
  const runs = run.tests.reduce((s, t) => s + t.runs, 0);
  const passed = run.tests.reduce((s, t) => s + t.passed, 0);
  const flaky = run.tests.filter((t) => t.passed > 0 && t.failed > 0).length;
  const broken = run.tests.filter((t) => t.passed === 0 && t.failed > 0).length;
  return { runs, passed, failed: runs - passed, flaky, broken, tests: run.tests.length };
}

/** The conditions a run was made under, for matched comparisons. */
export function conditionsOf(run: VerifyRun) {
  return { repeat: run.repeat, workers: run.workers || 1, stressMs: run.stress?.maxDelayMs || 0, shadow: !!run.shadow, replay: !!run.replay, retries: 0 as const };
}
