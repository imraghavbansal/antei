/**
 * antei compare: run the same specs on two revisions under identical conditions and compare.
 *
 * The base revision is checked out into a temporary `git worktree`, so the user's working
 * directory and uncommitted changes are never touched. node_modules is linked in from the
 * main checkout. Each side is a normal retries-off `verify` run.
 */
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { verdict, type Verdict } from "./stats";
import { conditionsOf, runVerify, signatures, type TestStat, type VerifyRun } from "./verify";

export interface CompareSide { label: string; rev: string; commit: string | null; dirty: boolean; run: VerifyRun }
export interface TestComparison {
  id: string; file: string; title: string;
  base: { passed: number; runs: number; seconds: number; signatures: { signature: string; count: number }[] };
  head: { passed: number; runs: number; seconds: number; signatures: { signature: string; count: number }[] };
  /** "is head better than base?" */
  improvement: Verdict;
  /** "is head worse than base?" (the same test, reversed) */
  regression: Verdict;
  status: "improved" | "worse" | "no clear change" | "missing on one side";
}
export interface CompareResult { base: CompareSide; head: CompareSide; tests: TestComparison[]; conditions: ReturnType<typeof conditionsOf> }

const git = (args: string[], cwd: string) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

export class CompareError extends Error {}

/** A failed browser launch cannot provide a meaningful comparison of test behavior. */
export function checkBrowserLaunch(run: VerifyRun) {
  if (run.tests.length && run.tests.every((t) => t.runs > 0 && t.passed === 0 && t.errors.length === t.runs &&
    t.errors.every((e) => /browserType\.launch:|executable doesn't exist at/i.test(e.message)))) {
    throw new CompareError("browser failed to launch; check the Playwright browser installation and local permissions. Nothing compared or recorded.");
  }
}

/** Link node_modules from the main checkout into the worktree, at the same relative places. */
function linkModules(root: string, wt: string, dirs: string[]) {
  for (const d of dirs) {
    const src = path.join(root, d, "node_modules"), dst = path.join(wt, d, "node_modules");
    if (fs.existsSync(src) && !fs.existsSync(dst)) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.symlinkSync(src, dst, process.platform === "win32" ? "junction" : "dir");
    }
  }
}

function sideStats(t: TestStat | undefined) {
  if (!t) return { passed: 0, runs: 0, seconds: 0, signatures: [] };
  return { passed: t.passed, runs: t.runs, seconds: Math.round((t.totalMs || 0) / 100) / 10, signatures: signatures([t]).map((g) => ({ signature: g.signature, count: g.count })) };
}

export function compareRuns(base: CompareSide, head: CompareSide): CompareResult {
  const ids = [...new Set([...base.run.tests.map((t) => t.id), ...head.run.tests.map((t) => t.id)])];
  const tests = ids.map((id) => {
    const b = base.run.tests.find((t) => t.id === id), h = head.run.tests.find((t) => t.id === id);
    const cb = conditionsOf(base.run), ch = conditionsOf(head.run);
    const bs = { passed: b?.passed || 0, runs: b?.runs || 0 }, hs = { passed: h?.passed || 0, runs: h?.runs || 0 };
    const improvement = verdict(bs, hs, cb, ch), regression = verdict(hs, bs, ch, cb);
    const status: TestComparison["status"] = !b || !h ? "missing on one side"
      : improvement.verdict === "SUPPORTED" ? "improved" : regression.verdict === "SUPPORTED" ? "worse" : "no clear change";
    const any = (h || b)!;
    return { id, file: any.file, title: any.title, base: sideStats(b), head: sideStats(h), improvement, regression, status };
  });
  return { base, head, tests: tests.sort((a, b) => a.file.localeCompare(b.file) || a.title.localeCompare(b.title)), conditions: conditionsOf(head.run) };
}

export interface CompareOptions {
  cwd: string; baseRev: string; headRev?: string; specs: string[]; repeat: number; workers: number;
  project?: string; grep?: string; interrupted?: () => boolean; onDirty?: () => void;
}

/** Runs both sides. Throws CompareError with a plain message for every expected problem. */
export function runCompare(o: CompareOptions): CompareResult {
  let root: string;
  try { root = git(["rev-parse", "--show-toplevel"], o.cwd); } catch { throw new CompareError("not inside a git repository, so there are no revisions to compare"); }
  root = fs.realpathSync(root);
  const rel = path.relative(root, fs.realpathSync(o.cwd));
  const resolve = (rev: string) => {
    try { return git(["rev-parse", "--verify", "--quiet", `${rev}^{commit}`], root); }
    catch { throw new CompareError(`revision ${rev} not found (try a branch, tag or commit; in CI, check out with fetch-depth: 0)`); }
  };
  const baseCommit = resolve(o.baseRev);
  const headCommit = o.headRev ? resolve(o.headRev) : null;
  let dirty = false;
  if (!headCommit) {
    try { dirty = git(["status", "--porcelain", "--untracked-files=normal"], root).length > 0; }
    catch { throw new CompareError("could not determine working tree status"); }
    if (dirty) o.onDirty?.();
  }
  for (const s of o.specs) {
    const inRepo = path.posix.join(rel.replace(/\\/g, "/"), s.replace(/\\/g, "/")).replace(/^\.\//, "");
    try { git(["cat-file", "-e", `${baseCommit}:${inRepo}`], root); }
    catch { throw new CompareError(`${s} doesn't exist at ${o.baseRev}, so there's nothing to compare it with`); }
  }
  const made: string[] = [];
  const checkout = (commit: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "antei-compare-"));
    made.push(dir);
    git(["worktree", "add", "--detach", "--quiet", dir, commit], root);
    linkModules(root, dir, [...new Set(["", rel])]);
    return path.join(dir, rel);
  };
  const run = (cwd: string, label: string) => {
    try {
      const result = runVerify({ cwd, specs: o.specs, repeat: o.repeat, label, workers: o.workers, project: o.project, extra: o.grep ? ["--grep", o.grep] : [] });
      checkBrowserLaunch(result);
      return result;
    }
    catch (e: any) { if (e && e.interrupted) throw new CompareError("interrupted, nothing compared or recorded"); throw e; }
  };
  try {
    const baseCwd = checkout(baseCommit);
    const baseRun = run(baseCwd, "base");
    if (o.interrupted?.()) throw new CompareError("interrupted, nothing compared");
    const headCwd = headCommit ? checkout(headCommit) : o.cwd;
    const headRun = run(headCwd, "head");
    if (o.interrupted?.()) throw new CompareError("interrupted, nothing compared");
    return compareRuns(
      { label: o.baseRev, rev: o.baseRev, commit: baseCommit, dirty: false, run: baseRun },
      { label: o.headRev || "working tree", rev: o.headRev || "working tree", commit: headCommit || (() => { try { return git(["rev-parse", "HEAD"], o.cwd); } catch { return null; } })(), dirty, run: headRun },
    );
  } finally {
    for (const d of made) {
      try { git(["worktree", "remove", "--force", d], root); } catch {}
      try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
    }
  }
}

const short = (c: string | null) => (c ? c.slice(0, 7) : "no git");
const secs = (x: number) => (x >= 60 ? `${Math.floor(x / 60)}m ${Math.round(x % 60)}s` : `${Math.round(x * 10) / 10}s`);

export function compareMarkdown(r: CompareResult): string {
  const head = `${r.head.label === "working tree" ? "working tree" : "`" + r.head.label + "`"} (\`${short(r.head.commit)}\`${r.head.dirty ? ", uncommitted changes" : ""})`;
  const L = [`### antei compare: \`${r.base.label}\` (\`${short(r.base.commit)}\`) vs ${head}`, "",
    `Same conditions on both sides: ${r.conditions.repeat} runs per test, retries 0, ${r.conditions.workers} worker(s).`, "",
    "| Test | Base | Head | Result | Time (base / head) |", "|---|---|---|---|---|"];
  for (const t of r.tests) {
    L.push(`| ${t.title} · \`${t.file}\` | ${t.base.passed}/${t.base.runs} | ${t.head.passed}/${t.head.runs} | **${t.status}** | ${secs(t.base.seconds)} / ${secs(t.head.seconds)} |`);
  }
  L.push("");
  for (const t of r.tests) {
    const v = t.status === "worse" ? t.regression : t.improvement;
    const worseLine = () => `head is worse: ${t.base.passed}/${t.base.runs} on base → ${t.head.passed}/${t.head.runs} on head; a drop this large happens by chance less than ${t.regression.p < 0.001 ? "0.1" : (t.regression.p * 100).toFixed(1)}% of the time.`;
    const pctOf = (x: { passed: number; runs: number }) => (x.runs ? Math.round((x.passed / x.runs) * 100) : 0);
    const sameLine = () => `No clear difference: base ${t.base.passed}/${t.base.runs} (${pctOf(t.base)}%), head ${t.head.passed}/${t.head.runs} (${pctOf(t.head)}%). With this many runs the two sides can't be told apart, which doesn't mean they're the same.${t.improvement.suggestRuns ? ` Try --repeat ${t.improvement.suggestRuns} to tell a real difference from chance.` : ""}`;
    L.push(`**${t.title}**: ${t.status === "worse" ? worseLine() : t.status === "no clear change" ? sameLine() : v.verdict + ": " + v.reason}`);
    const bs = new Set(t.base.signatures.map((s) => s.signature));
    const hs = new Set(t.head.signatures.map((s) => s.signature));
    for (const s of t.base.signatures.filter((s) => !hs.has(s.signature)).slice(0, 3)) L.push(`- gone on head (${s.count}× on base): \`${s.signature.replace(/`/g, "'")}\``);
    for (const s of t.head.signatures.filter((s) => !bs.has(s.signature)).slice(0, 3)) L.push(`- new on head (${s.count}×): \`${s.signature.replace(/`/g, "'")}\``);
    for (const s of t.head.signatures.filter((s) => bs.has(s.signature)).slice(0, 3)) L.push(`- on both sides (${s.count}× on head): \`${s.signature.replace(/`/g, "'")}\``);
  }
  L.push("", "_Retries-off samples from one machine. \"no clear change\" means the runs can't tell the two apart, not that they're equal. A failure missing on head isn't proven gone; it just didn't show up in that many runs._");
  return L.join("\n");
}
