/** Self-contained flake-proof.html: no CDN, opens anywhere, safe to attach to a PR. */
import { FileReport, Finding, RULES } from "./scan";
import { Bucket, VerifyRun, totals } from "./verify";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

const BUCKET_LABEL: Record<Bucket, string> = {
  timing: "Timing (a wait ran out)", api_race: "API race (data late or out of order)", shared_state: "Shared state between tests",
  external_network: "External network (429/5xx/timeouts)", visual_env: "Visual / environment (animation, overlay, viewport)",
  locator: "Ambiguous locator", unknown: "Unclassified",
};

function badge(run: VerifyRun | null) {
  if (!run) return "";
  const t = totals(run);
  return `${t.passed}/${t.runs} passed`;
}

export function prBadgeMarkdown(before: VerifyRun | null, after: VerifyRun | null): string {
  const a = after || before;
  if (!a) return "";
  const t = totals(a);
  const color = t.failed === 0 ? "brightgreen" : t.flaky ? "orange" : "red";
  const text = encodeURIComponent(`${t.passed}/${t.runs} pass, retries 0`).replace(/-/g, "--");
  const line = before && after ? `Flake check: **${badge(before)} → ${badge(after)}** (repeat ${after.repeat}×, retries 0, measured with antei)` :
    `Flake check: **${badge(a)}** (repeat ${a.repeat}×, retries 0, measured with antei)`;
  return `![flake-proof](https://img.shields.io/badge/flake--proof-${text}-${color})\n\n${line}`;
}

function runTable(run: VerifyRun) {
  const rows = run.tests.map((t) => {
    const cls = t.failed === 0 ? "ok" : t.passed === 0 ? "bad" : "warn";
    const err = t.errors[0] ? `<div class="err">${esc(t.errors[0].message.slice(0, 180))}</div>` : "";
    return `<tr><td>${esc(t.file)}</td><td>${esc(t.title)}${err}</td><td class="${cls}">${t.passed}/${t.runs}</td></tr>`;
  }).join("");
  return `<table><tr><th>File</th><th>Test</th><th>Passed</th></tr>${rows}</table>`;
}

function buckets(run: VerifyRun) {
  const count = new Map<Bucket, { n: number; evidence: string }>();
  for (const t of run.tests) for (const e of t.errors) {
    const c = count.get(e.bucket) || { n: 0, evidence: e.evidence };
    c.n++; count.set(e.bucket, c);
  }
  if (!count.size) return "<p>No failures to classify.</p>";
  return "<ul>" + [...count.entries()].sort((a, b) => b[1].n - a[1].n)
    .map(([b, c]) => `<li><b>${esc(BUCKET_LABEL[b])}</b>: ${c.n} failure(s). <span class="muted">${esc(c.evidence)}</span></li>`).join("") + "</ul>";
}

function shadowHtml(run: VerifyRun | null): string {
  if (!run || !run.shadow) return "";
  const rows = Object.entries(run.shadow.byEndpoint).sort((a, b) => b[1] - a[1])
    .map(([ep, n]) => `<tr><td><code>${esc(ep)}</code></td><td>${n}</td></tr>`).join("");
  return `<h2>Shadow mode: risky actions faked</h2>
<p><b>${run.shadow.faked}</b> risky request(s) in ${run.shadow.testsWithFakes} run(s) got a realistic fake success instead of reaching your server, so the tests ran their real flow against real staging and nothing real happened.</p>
${rows ? `<table><tr><th>Endpoint</th><th>Times faked</th></tr>${rows}</table>` : ""}`;
}

export function renderReport(opts: { project: string; scan?: { files: FileReport[]; config: Finding[] }; before: VerifyRun | null; after: VerifyRun | null }): string {
  const { before, after, scan } = opts;
  const card = (title: string, run: VerifyRun | null) => {
    if (!run) return "";
    const t = totals(run);
    const cls = t.failed === 0 ? "ok" : "bad";
    return `<div class="card"><div class="label">${title}</div><div class="big ${cls}">${t.passed}/${t.runs}</div>
<div class="muted">runs passed · ${t.flaky} flaky test(s) · ${t.broken} always failing · repeat ${run.repeat}× · retries 0${run.stress ? ` · stress 0-${run.stress.maxDelayMs} ms` : ""}${run.shadow ? " · shadow mode" : ""}</div></div>`;
  };
  let scanHtml = "";
  if (scan) {
    const all = [...scan.files.flatMap((f) => f.findings), ...scan.config].filter((f) => !f.intentional);
    const byRule = new Map<string, number>();
    for (const f of all) byRule.set(f.rule, (byRule.get(f.rule) || 0) + 1);
    const list = [...byRule.entries()].map(([r, n]) => `<li><b>${n}</b> × ${esc(RULES[r as keyof typeof RULES].title)}</li>`).join("");
    const top = all.slice(0, 15).map((f) => `<tr><td>${esc(f.file)}:${f.line}</td><td>${esc(RULES[f.rule].title)}</td><td><code>${esc(f.snippet)}</code></td></tr>`).join("");
    scanHtml = `<h2>Static scan</h2><ul>${list || "<li>Nothing found.</li>"}</ul>${top ? `<table><tr><th>Where</th><th>Issue</th><th>Code</th></tr>${top}</table>` : ""}`;
  }
  const md = prBadgeMarkdown(before, after);
  return `<!doctype html><html><head><meta charset="utf-8"><title>flake proof · ${esc(opts.project)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:980px;margin:32px auto;padding:0 16px;color:#111}h1{margin:0}.sub{color:#666;margin:4px 0 20px}
.cards{display:flex;gap:14px;flex-wrap:wrap;align-items:center}.card{border:1px solid #ddd;border-radius:12px;padding:16px 20px;min-width:240px}
.label{font-size:13px;color:#555;text-transform:uppercase;letter-spacing:.04em}.big{font-size:40px;font-weight:700}.arrow{font-size:32px;color:#999}
.ok{color:#0a7a32}.bad{color:#b00020}.warn{color:#a66b00}.muted{color:#666;font-size:13px}table{border-collapse:collapse;width:100%;font-size:13px;margin:8px 0 20px}
td,th{border-bottom:1px solid #eee;padding:6px 8px;text-align:left;vertical-align:top}.err{color:#888;font-size:12px;margin-top:2px}
pre{background:#f5f5f5;padding:12px;border-radius:8px;white-space:pre-wrap}code{background:#f3f3f3;padding:1px 4px;border-radius:4px}</style></head><body>
<h1>Flake proof</h1><p class="sub">${esc(opts.project)} · generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC by antei</p>
<div class="cards">${card("Before", before)}${before && after ? '<div class="arrow">→</div>' : ""}${card(before ? "After" : "Result", after)}</div>
${after || before ? `<h2>Why it failed</h2>${buckets(before || after!)}` : ""}
${before ? `<h2>Before: every test</h2>${runTable(before)}` : ""}${after ? `<h2>${before ? "After" : "Result"}: every test</h2>${runTable(after)}` : ""}
${shadowHtml(after || before)}
${scanHtml}
${md ? `<h2>Paste into your PR</h2><pre>${esc(md)}</pre>` : ""}
<p class="muted">Each test ran ${(after || before)?.repeat ?? "-"} times with retries off, one worker, so a flaky test can't pass on a retry.</p>
</body></html>`;
}
