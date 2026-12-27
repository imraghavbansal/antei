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
  errors: { message: string; bucket: Bucket; evidence: string }[];
};

export type VerifyRun = {
  label: string;
  when: string;
  command: string;
  repeat: number;
  durationMs: number;
  tests: TestStat[];
};

const RULES: [Bucket, RegExp, string][] = [
  ["external_network", /net::ERR_|ECONNRESET|ECONNREFUSED|ETIMEDOUT|socket hang up|\b(429|502|503|504)\b/i, "network error or 429/5xx status in the failure"],
  ["visual_env", /intercepts pointer events|not stable|element is outside of the viewport|is not visible|animation/i, "element covered, moving or off-screen when the action ran"],
  ["locator", /strict mode violation|resolved to \d+ elements/i, "locator matched more than one element"],
  ["shared_state", /already exists|duplicate|unique constraint|409|already (registered|taken)/i, "state left over from another test"],
  ["api_race", /Expected.*Received|toHaveText|toHaveCount|toEqual|toBe\(/is, "assertion saw a different value than expected (data arrived late or out of order)"],
  ["timing", /Timeout \d+ms exceeded|waiting for|Test timeout/i, "a wait timed out"],
];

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
      const st = stats.get(id) || { id, file, title, runs: 0, passed: 0, failed: 0, errors: [] };
      for (const test of spec.tests || []) {
        for (const r of test.results || []) {
          if (r.status === "skipped") continue;
          st.runs++;
          if (r.status === "passed") st.passed++;
          else {
            st.failed++;
            const msg = strip((r.error && (r.error.message || r.error.value)) || (r.errors && r.errors[0] && r.errors[0].message) || r.status);
            st.errors.push({ message: msg.split("\n").slice(0, 3).join(" ").slice(0, 300), ...classify(msg) });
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

export function runVerify(opts: { cwd: string; specs: string[]; repeat: number; label: string; project?: string; extra?: string[] }): VerifyRun {
  const args = ["playwright", "test", ...opts.specs, `--repeat-each=${opts.repeat}`, "--retries=0", "--reporter=json", "--workers=1",
    ...(opts.project ? [`--project=${opts.project}`] : []), ...(opts.extra || [])];
  const t0 = Date.now();
  const res = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", args, {
    cwd: opts.cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, shell: process.platform === "win32",
    env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: "" },
  });
  const out = res.stdout || "";
  const jsonStart = out.indexOf("{");
  if (jsonStart < 0) throw new Error("Playwright produced no JSON report.\n" + (res.stderr || out).slice(0, 2000));
  const report = JSON.parse(out.slice(jsonStart));
  return {
    label: opts.label, when: new Date().toISOString(), command: "npx " + args.join(" "), repeat: opts.repeat,
    durationMs: Date.now() - t0, tests: parseReport(report, opts.cwd),
  };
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
