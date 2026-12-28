/**
 * Honest numbers from a finite number of runs. A test that passed 10 of 10 times can still
 * fail 1 run in 20, so antei reports ranges and a verdict, never "fixed for sure".
 *
 *   SUPPORTED     the fix run is better than the original by more than chance would explain
 *                 (one-sided Fisher exact test, p < 0.05) and had no failures
 *   INCONCLUSIVE  not enough runs to tell, or the two runs weren't under the same conditions
 *   REJECTED      the fix run is no better than the original (or worse)
 */
export interface Sample { passed: number; runs: number }
export interface Conditions { repeat: number; workers?: number; stressMs?: number; shadow?: boolean; replay?: boolean; retries: 0 }

/** 95% Wilson interval for a pass rate. */
export function wilson(passed: number, runs: number, z = 1.96): [number, number] {
  if (runs === 0) return [0, 1];
  const p = passed / runs, z2 = z * z;
  const den = 1 + z2 / runs;
  const centre = (p + z2 / (2 * runs)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / runs + z2 / (4 * runs * runs))) / den;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** With 0 failures in n runs, the failure rate is below this with 95% confidence (exact: 1 - 0.05^(1/n)). */
export function failureUpperBound(runs: number): number {
  return runs > 0 ? 1 - Math.pow(0.05, 1 / runs) : 1;
}

function logFact(n: number): number {
  let s = 0;
  for (let i = 2; i <= n; i++) s += Math.log(i);
  return s;
}
function hyper(a: number, b: number, c: number, d: number): number {
  return Math.exp(logFact(a + b) + logFact(c + d) + logFact(a + c) + logFact(b + d) - logFact(a + b + c + d) - logFact(a) - logFact(b) - logFact(c) - logFact(d));
}

/** One-sided Fisher exact p-value that `after` has a higher pass rate than `before`. */
export function fisherBetter(before: Sample, after: Sample): number {
  const a = after.passed, b = after.runs - after.passed, c = before.passed, d = before.runs - before.passed;
  const rowA = a + b, colPass = a + c, n = a + b + c + d;
  let p = 0;
  for (let x = a; x <= Math.min(rowA, colPass); x++) {
    const y = rowA - x, z = colPass - x, w = n - rowA - z;
    if (y < 0 || z < 0 || w < 0) continue;
    p += hyper(x, y, z, w);
  }
  return Math.min(1, p);
}

/** Runs per side needed so that 0 failures after the fix would be SUPPORTED, given the original's failure rate. */
export function runsNeeded(before: Sample, max = 200): number | null {
  const rate = before.runs ? before.passed / before.runs : 1;
  if (rate >= 1) return null; // the original never failed: no amount of runs shows an improvement
  for (let n = Math.max(5, before.runs); n <= max; n++) {
    const b = { passed: Math.round(rate * n), runs: n };
    if (fisherBetter(b, { passed: n, runs: n }) < 0.05) return n;
  }
  return null;
}

export type VerdictKind = "SUPPORTED" | "INCONCLUSIVE" | "REJECTED";
export interface Verdict {
  verdict: VerdictKind;
  reason: string;
  before: Sample & { interval: [number, number] };
  after: Sample & { interval: [number, number] };
  p: number;
  failureBelow?: number; // when after had 0 failures: 95% upper bound on its failure rate
  suggestRuns?: number;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function sameConditions(a: Conditions, b: Conditions): string | null {
  if ((a.workers || 1) !== (b.workers || 1)) return `workers differ (${a.workers || 1} vs ${b.workers || 1})`;
  if ((a.stressMs || 0) !== (b.stressMs || 0)) return `stress differs (${a.stressMs || 0} vs ${b.stressMs || 0} ms)`;
  if (!!a.shadow !== !!b.shadow) return "shadow mode differs";
  if (!!a.replay !== !!b.replay) return "replay differs";
  return null;
}

export function verdict(before: Sample, after: Sample, cb?: Conditions, ca?: Conditions): Verdict {
  const base = {
    before: { ...before, interval: wilson(before.passed, before.runs) },
    after: { ...after, interval: wilson(after.passed, after.runs) },
    p: fisherBetter(before, after),
  };
  const fails = after.runs - after.passed;
  const extra: Partial<Verdict> = fails === 0 ? { failureBelow: failureUpperBound(after.runs) } : {};
  const mismatch = cb && ca ? sameConditions(cb, ca) : null;
  if (mismatch) return { ...base, ...extra, verdict: "INCONCLUSIVE", reason: `the two runs weren't under the same conditions: ${mismatch}. Run both the same way.` };
  if (before.runs === 0 || after.runs === 0) return { ...base, ...extra, verdict: "INCONCLUSIVE", reason: "one side has no runs" };
  const rb = before.passed / before.runs, ra = after.passed / after.runs;
  if (before.passed === before.runs) return { ...base, ...extra, verdict: "INCONCLUSIVE", reason: `the original never failed in ${before.runs} runs, so there is no improvement to measure. Try --stress or more runs to make it fail first.` };
  if (ra <= rb) {
    // "no better" only counts as evidence when the runs could have shown an improvement:
    // either the change made things clearly worse, or there were enough runs that a real fix
    // (0 failures) would have been SUPPORTED. Otherwise the sample is just too small.
    const worse = fisherBetter(after, before) < 0.05;
    const need = runsNeeded(before);
    if (worse || (need !== null && after.runs >= need && before.runs >= need)) {
      return { ...base, ...extra, verdict: "REJECTED", reason: `the fix passed ${pct(ra)} of runs, no better than the original's ${pct(rb)}${worse ? " (clearly worse)" : ""}` };
    }
    return {
      ...base, ...extra, verdict: "INCONCLUSIVE",
      reason: `no better so far (${pct(rb)} → ${pct(ra)}), but ${Math.min(before.runs, after.runs)} runs is too few to tell a fix from no change`,
      ...(need ? { suggestRuns: need } : {}),
    };
  }
  if (base.p < 0.05 && fails === 0) {
    return { ...base, ...extra, verdict: "SUPPORTED", reason: `${before.passed}/${before.runs} → ${after.passed}/${after.runs}: an improvement this large happens by chance less than ${base.p < 0.001 ? "0.1" : (base.p * 100).toFixed(1)}% of the time. With 0 failures in ${after.runs} runs, the failure rate is likely below ${pct(extra.failureBelow!)}, not zero.` };
  }
  const need = runsNeeded(before);
  return {
    ...base, ...extra, verdict: "INCONCLUSIVE",
    reason: fails > 0
      ? `better (${pct(rb)} → ${pct(ra)}) but it still failed ${fails} of ${after.runs} runs`
      : `better (${pct(rb)} → ${pct(ra)}), but with ${after.runs} runs each this could still be chance (p = ${base.p.toFixed(2)})`,
    ...(need && need > after.runs ? { suggestRuns: need } : {}),
  };
}

/** Plain-language line for the terminal and PR text. */
export function verdictLine(v: Verdict): string {
  return `${v.verdict}: ${v.reason}${v.suggestRuns ? ` Try --repeat ${v.suggestRuns} on both.` : ""}`;
}
