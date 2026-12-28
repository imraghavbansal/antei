/**
 * PR check: scan only the Playwright files a branch touched and report the
 * issues on lines the branch ADDED, so a PR is judged on what it introduces,
 * not on old debt. Writes a markdown summary (GitHub step summary when set).
 */
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { findConfig, isPlaywrightSpec } from "./files";
import { Finding, HelperIndex, RULES, helperIndexFor, scanConfig, scanSource } from "./scan";

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

/** Lines added by the branch, per file, from `git diff -U0 base...HEAD`. */
export function addedLines(diff: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  let file: string | null = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line.slice(4).replace(/^b\//, "");
      if (file === "/dev/null") file = null;
      else if (!out.has(file)) out.set(file, new Set());
    } else if (file && line.startsWith("@@")) {
      const m = line.match(/\+(\d+)(?:,(\d+))?/);
      if (m) {
        const start = Number(m[1]), count = m[2] === undefined ? 1 : Number(m[2]);
        for (let i = 0; i < count; i++) out.get(file)!.add(start + i);
      }
    }
  }
  return out;
}

export type CiResult = { base: string; files: string[]; added: Finding[]; existing: number };

export function runCi(cwd: string, base: string): CiResult {
  let root: string;
  try { root = git(["rev-parse", "--show-toplevel"], cwd).trim(); }
  catch (e: any) {
    // not a repo, a broken .git file in a parent folder, or git missing: all mean "no checkout to compare"
    if (e.code === "ENOENT") throw Object.assign(new Error("git isn't installed or isn't on PATH"), { notRepo: true, noGit: true });
    const said = String(e.stderr || e.message || e).split("\n").find((l: string) => l.trim()) || "";
    throw Object.assign(new Error(`not a git repository: ${said.trim()}`), { notRepo: true });
  }
  try { git(["rev-parse", "--verify", "--quiet", `${base}^{commit}`], root); }
  catch { throw Object.assign(new Error(`base branch ${base} not found`), { noBase: true }); }
  let mergeBase = base;
  try { mergeBase = git(["merge-base", base, "HEAD"], root).trim(); } catch {}
  const diff = git(["diff", "-U0", "--no-color", `${mergeBase}`, "--", "."], root);
  const lines = addedLines(diff);
  const files: string[] = [];
  const added: Finding[] = [];
  let existing = 0;
  const helperCache = new Map<string, HelperIndex>();
  for (const [rel, set] of lines) {
    const full = path.join(root, rel);
    if (!fs.existsSync(full)) continue;
    const isConfig = /(^|\/)playwright\.config\.(ts|js|mjs|cjs)$/.test(rel);
    const isSpec = /\.(spec|test|e2e)\.(ts|tsx|js|mjs|cjs)$/.test(rel) && isPlaywrightSpec(full);
    if (!isConfig && !isSpec) continue;
    files.push(rel);
    const code = fs.readFileSync(full, "utf8");
    const helpers = () => {
      const cfg = findConfig(path.dirname(full));
      const key = cfg ? path.dirname(cfg) : path.dirname(full);
      const idx = helperCache.get(key) || helperIndexFor([key]);
      helperCache.set(key, idx);
      return idx;
    };
    const findings = (isConfig ? scanConfig(code, rel) : scanSource(code, rel, helpers)).filter((f) => !f.intentional);
    for (const f of findings) (set.has(f.line) ? added : { push: () => existing++ } as any).push(f);
  }
  return { base, files, added, existing };
}

const SEV = { high: 3, medium: 2, low: 1, none: 99 } as const;

export function failsAt(result: CiResult, level: keyof typeof SEV): boolean {
  return result.added.some((f) => SEV[f.severity] >= SEV[level]);
}

export function ciMarkdown(r: CiResult): string {
  if (!r.files.length) return "### antei flake check\n\nNo Playwright tests changed in this PR.";
  const head = `### antei flake check\n\nScanned ${r.files.length} changed Playwright file(s) against \`${r.base}\`.`;
  if (!r.added.length) {
    return `${head}\n\n✅ This PR adds no flake-prone patterns.` + (r.existing ? ` (${r.existing} older issue(s) in these files, not from this PR.)` : "");
  }
  const rows = r.added.map((f) => `| ${f.severity} | \`${f.file}:${f.line}\` | ${RULES[f.rule].title} | ${f.message.replace(/\|/g, "\\|")} |`).join("\n");
  const why = [...new Set(r.added.map((f) => f.rule))].map((rule) => `- **${RULES[rule].title}:** ${RULES[rule].why}`).join("\n");
  return `${head}\n\n⚠️ This PR adds **${r.added.length}** flake-prone pattern(s):\n\n| Severity | Where | Issue | Detail |\n|---|---|---|---|\n${rows}\n\n${why}\n\n` +
    (r.existing ? `_${r.existing} older issue(s) in these files are not from this PR and are not counted._\n\n` : "") +
    `Measure a spec with retries off: \`npx @nancys6549/antei verify <spec> --repeat 20\` (each finding is a pattern, not a proven flake)`;
}

/**
 * GitHub Actions workflow commands, so each new finding shows on the changed line in the
 * PR's "Files changed" view. https://docs.github.com/actions/reference/workflow-commands-for-github-actions
 */
export function ciAnnotations(r: CiResult): string[] {
  const esc = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  const prop = (s: string) => esc(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
  return r.added.map((f) => {
    const level = f.severity === "high" ? "warning" : "notice";
    return `::${level} file=${prop(f.file)},line=${f.line},title=${prop("antei: " + RULES[f.rule].title)}::${esc(f.message + " · " + RULES[f.rule].why)}`;
  });
}
