/**
 * Machine-readable result of `antei verify --json`: the same numbers the terminal shows,
 * with sample sizes and uncertainty, for CI, dashboards and pilot scorecards.
 */
import { verdict, wilson, failureUpperBound } from "./stats";
import { conditionsOf, signatures, totals, type VerifyRun } from "./verify";

const round = (x: number) => Math.round(x * 1000) / 1000;

export function verifyJson(run: VerifyRun, prior?: VerifyRun | null) {
  const t = totals(run);
  const sample = { passed: t.passed, runs: t.runs };
  const out: Record<string, unknown> = {
    schemaVersion: 1,
    label: run.label,
    when: run.when,
    conditions: conditionsOf(run),
    durationSeconds: round(run.durationMs / 1000),
    totals: { ...t, passRate: t.runs ? round(t.passed / t.runs) : null, passRateInterval95: wilson(t.passed, t.runs).map(round) },
    tests: run.tests.map((x) => ({
      title: x.title, file: x.file, runs: x.runs, passed: x.passed, failed: x.failed,
      passRate: x.runs ? round(x.passed / x.runs) : null,
      passRateInterval95: wilson(x.passed, x.runs).map(round),
    })),
    failureSignatures: signatures(run.tests),
    ...(t.failed === 0 && t.runs ? { failureRateBelow95: round(failureUpperBound(t.runs)) } : {}),
  };
  if (prior) {
    const tb = totals(prior);
    const v = verdict({ passed: tb.passed, runs: tb.runs }, sample, conditionsOf(prior), conditionsOf(run));
    const before = signatures(prior.tests).map((g) => g.signature);
    const after = signatures(run.tests);
    out.comparison = {
      against: prior.label,
      verdict: v.verdict,
      reason: v.reason,
      pValue: round(v.p),
      before: { ...v.before, interval: v.before.interval.map(round) },
      after: { ...v.after, interval: v.after.interval.map(round) },
      ...(v.failureBelow !== undefined ? { failureRateBelow95: round(v.failureBelow) } : {}),
      ...(v.suggestRuns ? { suggestRuns: v.suggestRuns } : {}),
      signaturesGone: before.filter((s) => !after.some((g) => g.signature === s)),
      signaturesNew: after.filter((g) => !before.includes(g.signature)).map((g) => g.signature),
    };
  }
  return out;
}
