/**
 * Fix confidence report: one self-contained HTML page for an `antei compare` result,
 * for attaching to a PR. No external assets, no scripts.
 */
import { nextAction, summaryLine, type CompareResult, type TestComparison } from "./compare";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const pct = (x: number) => `${Math.round(x * 100)}%`;
const secs = (x: number) => (x >= 60 ? `${Math.floor(x / 60)}m ${Math.round(x % 60)}s` : `${Math.round(x * 10) / 10}s`);
const short = (c: string | null) => (c ? c.slice(0, 7) : "no git");
const md = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");

function bar(label: string, passed: number, runs: number, interval: [number, number]) {
  const rate = runs ? passed / runs : 0;
  return `<div class="row"><span class="lbl">${label}</span>
  <div class="track" title="95% range ${pct(interval[0])}–${pct(interval[1])}">
    <div class="range" style="left:${(interval[0] * 100).toFixed(1)}%;width:${((interval[1] - interval[0]) * 100).toFixed(1)}%"></div>
    <div class="fill" style="width:${(rate * 100).toFixed(1)}%"></div>
  </div>
  <span class="num">${passed}/${runs}</span><span class="rng">likely ${pct(interval[0])}–${pct(interval[1])}</span></div>`;
}

function verdictText(t: TestComparison): string {
  const pctOf = (x: { passed: number; runs: number }) => (x.runs ? Math.round((x.passed / x.runs) * 100) : 0);
  if (t.status === "worse") return `Head is worse: ${t.base.passed}/${t.base.runs} on base, ${t.head.passed}/${t.head.runs} on head. A drop this large happens by chance less than ${t.regression.p < 0.001 ? "0.1" : (t.regression.p * 100).toFixed(1)}% of the time.`;
  if (t.status === "no clear change") return `No clear difference: base ${pctOf(t.base)}%, head ${pctOf(t.head)}%. With this many runs the two sides can't be told apart, which doesn't mean they're the same.`;
  if (t.status === "missing on one side") return "This test ran on only one side.";
  return `${t.improvement.verdict}: ${t.improvement.reason}`;
}

function testCard(t: TestComparison, repeat: number): string {
  const bs = new Set(t.base.signatures.map((s) => s.signature)), hs = new Set(t.head.signatures.map((s) => s.signature));
  const sig = (cls: string, word: string, list: { signature: string; count: number }[]) =>
    list.slice(0, 4).map((s) => `<li class="${cls}"><span class="tag">${word}</span> ${s.count}× <code>${esc(s.signature)}</code></li>`).join("");
  const sigs = sig("gone", "gone on head", t.base.signatures.filter((s) => !hs.has(s.signature)))
    + sig("new", "new on head", t.head.signatures.filter((s) => !bs.has(s.signature)))
    + sig("both", "on both sides", t.head.signatures.filter((s) => bs.has(s.signature)));
  return `<section class="card">
  <div class="head"><div><h2>${esc(t.title)}</h2><div class="file">${esc(t.file)}</div></div><span class="badge ${t.status.replace(/ /g, "-")}">${esc(t.status)}</span></div>
  ${bar("base", t.base.passed, t.base.runs, t.improvement.before.interval)}
  ${bar("head", t.head.passed, t.head.runs, t.improvement.after.interval)}
  <p class="verdict">${md(verdictText(t))}</p>
  ${sigs ? `<ul class="sigs">${sigs}</ul>` : `<p class="muted">No failures on either side.</p>`}
  <p class="time">Test time: base ${secs(t.base.seconds)}, head ${secs(t.head.seconds)}</p>
  <p class="next"><b>Next:</b> ${esc(nextAction(t, repeat))}</p>
</section>`;
}

export function compareHtml(r: CompareResult, command?: string): string {
  const c = r.conditions;
  const headName = r.head.label === "working tree" ? "working tree" : r.head.label;
  const matched = `Both sides ran under the same conditions: ${c.repeat} runs per test, retries 0, ${c.workers} worker(s)${c.stressMs ? `, stress ${c.stressMs} ms` : ""}${c.shadow ? ", shadow mode" : ""}.`;
  const notes = [
    r.head.dirty ? "Head includes uncommitted or untracked changes in the working tree." : "",
    r.budget?.reduced ? `Runs per side were cut from ${r.budget.requested} to ${r.budget.used} to fit --max-minutes ${r.budget.maxMinutes}, based on timing only.` : "",
  ].filter(Boolean);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>antei fix confidence report</title>
<style>
:root{--bg:#0b0d10;--panel:#14171c;--line:#262b33;--text:#e8eaed;--muted:#9aa3ad;--good:#3fb950;--bad:#f85149;--warn:#d29922;--accent:#4cc9f0}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif}
main{max-width:880px;margin:0 auto;padding:32px 20px 48px}
h1{font-size:22px;margin:0 0 4px}.sub{color:var(--muted);margin:0 0 20px}
code{font:12.5px ui-monospace,SFMono-Regular,Consolas,monospace;background:#0f1216;border:1px solid var(--line);border-radius:4px;padding:1px 5px;word-break:break-word}
.box{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:0 0 14px}
.box p{margin:4px 0}.ok{border-left:3px solid var(--good)}.note{border-left:3px solid var(--warn)}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:16px;margin:0 0 14px}
.head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;margin-bottom:10px}
h2{font-size:16px;margin:0}.file{color:var(--muted);font-size:13px}
.badge{font-size:12px;font-weight:600;padding:3px 9px;border-radius:999px;white-space:nowrap;border:1px solid var(--line)}
.improved{color:var(--good);border-color:var(--good)}.worse{color:var(--bad);border-color:var(--bad)}.no-clear-change{color:var(--warn);border-color:var(--warn)}.missing-on-one-side{color:var(--muted)}
.row{display:grid;grid-template-columns:44px 1fr 56px 120px;gap:10px;align-items:center;margin:6px 0;font-size:13px}
.lbl{color:var(--muted)}.num{text-align:right;font-variant-numeric:tabular-nums}.rng{color:var(--muted);font-size:12px}
.track{position:relative;height:12px;background:#0f1216;border:1px solid var(--line);border-radius:6px;overflow:hidden}
.fill{position:absolute;left:0;top:0;bottom:0;background:var(--accent);opacity:.85}
.range{position:absolute;top:-1px;bottom:-1px;border-left:2px solid #fff;border-right:2px solid #fff;opacity:.55}
.verdict{margin:10px 0 6px}.sigs{list-style:none;padding:0;margin:6px 0;font-size:13px}.sigs li{margin:4px 0}
.tag{font-size:11px;font-weight:600;padding:1px 6px;border-radius:4px;margin-right:4px}
.gone .tag{background:rgba(63,185,80,.15);color:var(--good)}.new .tag{background:rgba(248,81,73,.15);color:var(--bad)}.both .tag{background:rgba(210,153,34,.15);color:var(--warn)}
.time,.muted{color:var(--muted);font-size:13px;margin:6px 0}.next{margin:10px 0 0;padding-top:10px;border-top:1px solid var(--line)}
footer{color:var(--muted);font-size:12.5px;margin-top:24px}footer p{margin:6px 0}
</style></head><body><main>
<h1>antei fix confidence report</h1>
<p class="sub">Base <code>${esc(r.base.label)}</code> (<code>${short(r.base.commit)}</code>) vs ${esc(headName)} (<code>${short(r.head.commit)}</code>)</p>
<div class="box ok"><p>${md(summaryLine(r))}</p><p>${esc(matched)}</p></div>
${notes.length ? `<div class="box note">${notes.map((n) => `<p>${esc(n)}</p>`).join("")}</div>` : ""}
${r.tests.map((t) => testCard(t, c.repeat)).join("\n")}
<footer>
<p>Bars show the pass rate; the white marks show its 95% range. Both come from retries-off runs on one machine.</p>
<p>"No clear change" means these runs can't tell the two sides apart, not that they are equal. A failure missing on head isn't proven gone: it just didn't show up in that many runs. 20/20 passes is consistent with a failure rate up to about 14%.</p>
${command ? `<p>Reproduce: <code>${esc(command)}</code></p>` : ""}
<p>Generated by antei.</p>
</footer></main></body></html>
`;
}
