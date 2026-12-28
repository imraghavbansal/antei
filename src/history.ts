/**
 * Local reliability history: one JSON line per recorded `antei verify --record` run in
 * .antei/history.jsonl. Nothing leaves the machine. `antei history` compares runs of the
 * same test made under the same conditions, says why other runs can't be compared, and
 * lists failures that keep coming back.
 */
import * as fs from "fs";
import * as path from "path";
import { execFileSync } from "child_process";
import { verdict, wilson, sameConditions, failureUpperBound, type Conditions, type Verdict } from "./stats";
import { conditionsOf, signatureOf, type VerifyRun } from "./verify";

export type HistoryTest = {
  /** file::title, the same identity verify uses */
  id: string;
  file: string;
  title: string;
  runs: number;
  passed: number;
  failed: number;
  totalMs: number;
  /** failure signature -> count in this run */
  signatures: Record<string, number>;
};

export type HistoryEntry = {
  v: 1;
  when: string;
  label: string;
  /** git commit of the checkout, plus whether the recorded spec files had uncommitted edits */
  revision: { commit: string | null; specsEdited: boolean };
  conditions: Conditions;
  durationMs: number;
  antei?: string;
  tests: HistoryTest[];
};

export const historyFile = (cwd: string) => path.join(cwd, ".antei", "history.jsonl");

function git(args: string[], cwd: string): string | null {
  try { return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); } catch { return null; }
}

export function entryFromRun(run: VerifyRun, cwd: string, version?: string): HistoryEntry {
  const files = [...new Set(run.tests.map((t) => t.file))];
  const commit = git(["rev-parse", "--short=12", "HEAD"], cwd);
  // Playwright reports spec paths relative to its testDir, so match changed files by suffix
  const changed = commit ? (git(["status", "--porcelain"], cwd) || "").split("\n").map((l) => l.slice(3).trim().replace(/^"|"$/g, "")).filter(Boolean) : [];
  const dirty = files.some((f) => changed.some((c) => c === f || c.endsWith("/" + f)));
  return {
    v: 1, when: run.when, label: run.label,
    revision: { commit, specsEdited: dirty },
    conditions: conditionsOf(run),
    durationMs: run.durationMs,
    ...(version ? { antei: version } : {}),
    tests: run.tests.map((t) => {
      const signatures: Record<string, number> = {};
      for (const e of t.errors) { const s = e.signature || signatureOf(e.message); signatures[s] = (signatures[s] || 0) + 1; }
      return { id: t.id, file: t.file, title: t.title, runs: t.runs, passed: t.passed, failed: t.failed, totalMs: t.totalMs || 0, signatures };
    }),
  };
}

export function appendHistory(cwd: string, entry: HistoryEntry): string {
  const f = historyFile(cwd);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, JSON.stringify(entry) + "\n");
  return f;
}

/** Reads the history; lines that don't parse are skipped and counted, never fatal. */
/** A line written by this version of antei, with every field the analysis reads. */
function validEntry(e: any): e is HistoryEntry {
  return !!e && e.v === 1 && typeof e.when === "string" && !!e.conditions && typeof e.conditions === "object"
    && !!e.revision && typeof e.revision === "object" && Array.isArray(e.tests)
    && e.tests.every((t: any) => t && typeof t.id === "string" && typeof t.runs === "number" && typeof t.passed === "number"
      && typeof t.failed === "number" && (!t.signatures || typeof t.signatures === "object"));
}

export function loadHistory(cwd: string): { entries: HistoryEntry[]; skipped: number; newer: number } {
  const f = historyFile(cwd);
  if (!fs.existsSync(f)) return { entries: [], skipped: 0, newer: 0 };
  let skipped = 0, newer = 0;
  const entries: HistoryEntry[] = [];
  for (const line of fs.readFileSync(f, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (validEntry(e)) entries.push(e);
      else { skipped++; if (e && typeof e.v === "number" && e.v > 1) newer++; }
    } catch { skipped++; }
  }
  entries.sort((a, b) => a.when.localeCompare(b.when));
  return { entries, skipped, newer };
}

const condKey = (c: Conditions) => `workers=${c.workers || 1} stress=${c.stressMs || 0} shadow=${!!c.shadow} replay=${!!c.replay}`;
const round = (x: number) => Math.round(x * 1000) / 1000;

export type TestHistory = {
  id: string; file: string; title: string;
  runs: { when: string; label: string; commit: string | null; specsEdited: boolean; conditions: string; passed: number; runs: number; passRate: number; interval95: [number, number]; seconds: number }[];
  /** latest run vs the previous run under the same conditions */
  latest?: { comparedWith: string; comparedCommit: string | null; conditions: string; verdict: Verdict["verdict"]; reason: string; pValue: number; suggestRuns?: number } | { notCompared: string };
  /** latest run vs the most recent matching run that had failures (when that isn't the previous one) */
  sinceLastFailing?: { comparedWith: string; comparedCommit: string | null; verdict: Verdict["verdict"]; reason: string; pValue: number; suggestRuns?: number };
  /** failure signatures seen in 2 or more recorded runs */
  recurring: { signature: string; runsSeenIn: number; failures: number; firstSeen: string; lastSeen: string; inLatest: boolean; latestRuns: number }[];
};

export function analyzeHistory(entries: HistoryEntry[], filter?: string): TestHistory[] {
  const byTest = new Map<string, { t: HistoryTest; e: HistoryEntry }[]>();
  for (const e of entries) for (const t of e.tests) {
    if (filter && !t.file.includes(filter) && !t.title.includes(filter)) continue;
    const list = byTest.get(t.id) || [];
    list.push({ t, e });
    byTest.set(t.id, list);
  }
  const out: TestHistory[] = [];
  for (const [id, list] of byTest) {
    const { t: first } = list[0];
    const runs = list.map(({ t, e }) => ({
      when: e.when, label: e.label, commit: e.revision.commit, specsEdited: e.revision.specsEdited, conditions: condKey(e.conditions),
      passed: t.passed, runs: t.runs, passRate: t.runs ? round(t.passed / t.runs) : 0,
      interval95: wilson(t.passed, t.runs).map(round) as [number, number], seconds: round(t.totalMs / 1000),
    }));
    let latest: TestHistory["latest"];
    if (list.length >= 2) {
      const last = list[list.length - 1];
      const prev = [...list.slice(0, -1)].reverse().find(({ e }) => !sameConditions(e.conditions, last.e.conditions));
      if (prev) {
        const v = verdict({ passed: prev.t.passed, runs: prev.t.runs }, { passed: last.t.passed, runs: last.t.runs }, prev.e.conditions, last.e.conditions);
        const bothClean = prev.t.failed === 0 && last.t.failed === 0;
        const reason = bothClean
          ? `no failures in either run (${prev.t.passed}/${prev.t.runs}, ${last.t.passed}/${last.t.runs}), so no change to measure. Across both, the failure rate is likely below ${Math.round(failureUpperBound(prev.t.runs + last.t.runs) * 100)}%, not zero.`
          : v.reason;
        latest = { comparedWith: prev.e.when, comparedCommit: prev.e.revision.commit, conditions: condKey(last.e.conditions), verdict: v.verdict, reason, pValue: round(v.p), ...(v.suggestRuns && !bothClean ? { suggestRuns: v.suggestRuns } : {}) };
      } else {
        const why = sameConditions(list[list.length - 2].e.conditions, last.e.conditions);
        latest = { notCompared: `no earlier run under the same conditions (${why}). Record one with the same --workers, --stress, --shadow and --replay settings.` };
      }
    }
    let sinceLastFailing: TestHistory["sinceLastFailing"];
    if (list.length >= 2) {
      const last = list[list.length - 1];
      const matching = list.slice(0, -1).filter(({ e }) => !sameConditions(e.conditions, last.e.conditions));
      const failing = [...matching].reverse().find(({ t }) => t.failed > 0);
      if (failing && failing !== matching[matching.length - 1]) {
        const v = verdict({ passed: failing.t.passed, runs: failing.t.runs }, { passed: last.t.passed, runs: last.t.runs }, failing.e.conditions, last.e.conditions);
        sinceLastFailing = { comparedWith: failing.e.when, comparedCommit: failing.e.revision.commit, verdict: v.verdict, reason: v.reason, pValue: round(v.p), ...(v.suggestRuns ? { suggestRuns: v.suggestRuns } : {}) };
      }
    }
    const sig = new Map<string, { runsSeenIn: number; failures: number; firstSeen: string; lastSeen: string }>();
    for (const { t, e } of list) for (const [s, n] of Object.entries(t.signatures)) {
      const g = sig.get(s) || { runsSeenIn: 0, failures: 0, firstSeen: e.when, lastSeen: e.when };
      g.runsSeenIn++; g.failures += n; g.lastSeen = e.when;
      sig.set(s, g);
    }
    const lastEntry = list[list.length - 1];
    const recurring = [...sig.entries()].filter(([, g]) => g.runsSeenIn >= 2)
      .map(([signature, g]) => ({ signature, ...g, inLatest: (lastEntry.t.signatures[signature] || 0) > 0, latestRuns: lastEntry.t.runs }))
      .sort((a, b) => b.failures - a.failures);
    out.push({ id, file: first.file, title: first.title, runs, latest, ...(sinceLastFailing ? { sinceLastFailing } : {}), recurring });
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.title.localeCompare(b.title));
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const day = (iso: string) => iso.slice(0, 16).replace("T", " ");
const secs = (x: number) => x >= 60 ? `${Math.floor(x / 60)}m ${Math.round(x % 60)}s` : `${Math.round(x * 10) / 10}s`;

export function historyMarkdown(h: TestHistory[], skipped = 0, newer = 0): string {
  const L: string[] = ["### antei reliability history", ""];
  if (!h.length) return L.concat(["No recorded runs yet. Record one with `antei verify <spec> --repeat 20 --record`."]).join("\n");
  for (const t of h) {
    L.push(`**${t.title}** · \`${t.file}\``, "", "| When (UTC) | Commit | Conditions | Passed | 95% range | Test time |", "|---|---|---|---|---|---|");
    for (const r of t.runs) L.push(`| ${day(r.when)} | ${r.commit ? "`" + r.commit.slice(0, 7) + "`" : "no git"}${r.specsEdited ? " (spec edited)" : ""} | ${r.conditions.replace(/ stress=0| shadow=false| replay=false/g, "")} | ${r.passed}/${r.runs} | ${pct(r.interval95[0])}–${pct(r.interval95[1])} | ${secs(r.seconds)} |`);
    const total = t.runs.reduce((a, r) => a + r.runs, 0), time = t.runs.reduce((a, r) => a + r.seconds, 0);
    L.push(`${t.runs.length} recorded run(s), ${total} test run(s), ${secs(time)} of test time.`, "");
    if (t.latest && "verdict" in t.latest) L.push(`Latest run vs the previous ${t.latest.conditions.replace(/ stress=0| shadow=false| replay=false/g, "")} run (${t.latest.comparedCommit ? "`" + t.latest.comparedCommit.slice(0, 7) + "`, " : ""}${day(t.latest.comparedWith)}): **${t.latest.verdict}**: ${t.latest.reason}${t.latest.suggestRuns ? ` Try --repeat ${t.latest.suggestRuns} on both.` : ""}`, "");
    else if (t.latest) L.push(`Latest run not compared: ${t.latest.notCompared}`, "");
    if (t.sinceLastFailing) L.push(`Latest run vs the last matching run with failures (${t.sinceLastFailing.comparedCommit ? "`" + t.sinceLastFailing.comparedCommit.slice(0, 7) + "`, " : ""}${day(t.sinceLastFailing.comparedWith)}): **${t.sinceLastFailing.verdict}**: ${t.sinceLastFailing.reason}${t.sinceLastFailing.suggestRuns ? ` Try --repeat ${t.sinceLastFailing.suggestRuns} on both.` : ""}`, "");
    if (t.recurring.length) {
      L.push("Recurring failures (seen in 2+ recorded runs):");
      for (const g of t.recurring.slice(0, 5)) L.push(`- ${g.failures}× in ${g.runsSeenIn} runs, last ${day(g.lastSeen)}, ${g.inLatest ? "**still seen in the latest run**" : `not seen in the latest run (${g.latestRuns} runs, which doesn't prove it's gone)`}: \`${g.signature.replace(/`/g, "'")}\``);
      L.push("");
    }
  }
  L.push("_Runs are retries-off samples. A pass rate from 20 runs has a wide range (the 95% column), and 0 failures doesn't mean never fails. Runs are compared only when workers, stress, shadow and replay match._");
  if (skipped) L.push("", `_${skipped} line(s) in .antei/history.jsonl were skipped${newer ? `, ${newer} of them written by a newer antei (update with npm i -D @nancys6549/antei@latest)` : " (unreadable or missing fields)"}._`);
  return L.join("\n");
}
