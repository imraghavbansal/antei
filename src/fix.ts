/**
 * Fixes. Only provably safe edits are ever written to disk:
 *   - missing-await: add `await` in front of an un-awaited Playwright action
 *     inside an async function (no behaviour change except the race goes away).
 * Everything else (sleeps, locators) is a suggestion shown next to the line,
 * because the right replacement depends on what the test is waiting for.
 */
import { Finding, scanSource } from "./scan";

export type FileFix = {
  file: string;
  original: string;
  fixed: string;
  applied: Finding[];
  suggestions: { finding: Finding; suggestion: string }[];
};

export function suggestionFor(f: Finding): string | null {
  switch (f.rule) {
    case "hard-sleep":
      return f.intentional ? null :
        "replace with a wait for what you need, e.g.\n" +
        "    await expect(page.getByRole('button', { name: 'Save' })).toBeVisible();\n" +
        "    await page.waitForResponse((r) => r.url().includes('/api/save') && r.ok());";
    case "non-retrying-assert":
      return "use a web-first assertion that keeps checking, e.g.\n" +
        "    await expect(page.getByText('Team')).toHaveCount(0);   // instead of expect(await ....count()).toEqual(0)\n" +
        "    await expect(page.getByRole('dialog')).toBeVisible();  // instead of expect(await ....isVisible()).toBe(true)";
    case "brittle-locator":
      return "use a user-facing locator, e.g. page.getByRole('button', { name: '...' }), page.getByLabel('...'), or page.getByTestId('...')";
    case "networkidle":
      return "wait for the specific response or element instead, e.g. await page.waitForResponse('**/api/items') or await expect(list).toBeVisible()";
    case "force-click":
      return "remove force: true and fix what covers the element (a modal, a sticky header, an animation)";
    default:
      return null;
  }
}

export function fixSource(code: string, file = "spec.ts"): FileFix {
  const findings = scanSource(code, file);
  const applied = findings.filter((f) => f.fixable && f.rule === "missing-await");
  let fixed = code;
  for (const f of [...applied].sort((a, b) => b.start - a.start)) {
    fixed = fixed.slice(0, f.start) + "await " + fixed.slice(f.start);
  }
  const suggestions = findings
    .map((finding) => ({ finding, suggestion: suggestionFor(finding) }))
    .filter((s): s is { finding: Finding; suggestion: string } => !!s.suggestion);
  return { file, original: code, fixed, applied, suggestions };
}

/** Minimal unified diff for edits that keep the line count (ours only insert words). */
export function unifiedDiff(a: string, b: string, file: string, context = 2): string {
  const A = a.split("\n"), B = b.split("\n");
  if (A.length !== B.length) throw new Error("unifiedDiff: line counts differ");
  const changed = A.map((l, i) => l !== B[i]);
  if (!changed.some(Boolean)) return "";
  const out = [`--- a/${file}`, `+++ b/${file}`];
  let i = 0;
  while (i < A.length) {
    if (!changed[i]) { i++; continue; }
    const start = Math.max(0, i - context);
    let end = i;
    while (end < A.length && (changed[end] || changed.slice(end + 1, end + 1 + context).some(Boolean))) end++;
    end = Math.min(A.length, end + context);
    out.push(`@@ -${start + 1},${end - start} +${start + 1},${end - start} @@`);
    for (let j = start; j < end; j++) {
      if (changed[j]) out.push(`-${A[j]}`, `+${B[j]}`);
      else out.push(` ${A[j]}`);
    }
    i = end;
  }
  return out.join("\n");
}
