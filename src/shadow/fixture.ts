/**
 * Drop-in replacement for `@playwright/test`:
 *
 *   import { test, expect } from "@nancys6549/antei/test";
 *
 * It does nothing unless antei turns a mode on (so CI runs are unchanged):
 *
 *   ANTEI_SHADOW=1     (`antei verify --shadow`) risky requests (checkout, payment,
 *                      orders, delete, send, ...) get a realistic fake success, so the
 *                      test runs its real flow against real staging and nothing real
 *                      happens. Every faked request is recorded.
 *   ANTEI_STRESS=<ms>  (`antei verify --stress`) every API call is held back a random
 *                      0..ms, so timing races show up in a few runs instead of hiding.
 *   ANTEI_RACE_PLAN    (`antei race`) every API response is held and released in an order
 *                      antei picks, to find the order that breaks the test.
 *   ANTEI_REPLAY       (`antei replay record` / `antei verify --replay`) "record" saves the
 *                      test's API responses next to the spec with secrets scrubbed;
 *                      "replay" serves them back so flaky third-party APIs can't fail it.
 *   quarantine         tests listed in .antei/quarantine.json (and not expired) are
 *                      skipped with their reason; see `antei quarantine`.
 *
 * Tune shadow mode with ANTEI_SHADOW_BLOCK / ANTEI_SHADOW_ALLOW (comma-separated regexes).
 */
import { test as base, expect, type Page, type TestInfo } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";
import { RequestInterceptor } from "../guard/interceptor";
import { DEFAULT_FIREWALL_CONFIG } from "../guard/types";
import { activeQuarantine, findQuarantineFile } from "../quarantine";
import { Controller } from "../race/controller";
import type { Plan, RunResult } from "../race/types";
import { recorder, recordingPath, replayer } from "../replay/net";

const racePlan: Plan | null = process.env.ANTEI_RACE_PLAN ? JSON.parse(fs.readFileSync(process.env.ANTEI_RACE_PLAN, "utf8")) : null;

export const DEFAULT_SHADOW_BLOCK = [
  "checkout", "purchase", "payment", "/pay\\b", "/orders?\\b", "subscribe", "/delete", "/remove", "transfer",
  "/send\\b", "/invite", "/refund", "/charge", "/email", "/sms", "/notify",
];

const list = (v: string | undefined, def: string[]) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : def);

export function shadowEnabled(): boolean {
  return process.env.ANTEI_SHADOW === "1" || process.env.ANTEI_SHADOW === "true";
}
export function stressMs(): number {
  const n = Number(process.env.ANTEI_STRESS || 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export const test = base.extend<{}>({
  page: async ({ page, context }, use, testInfo) => {
    const qFile = findQuarantineFile(path.dirname(testInfo.file));
    if (qFile) {
      const q = activeQuarantine(qFile, testInfo.titlePath.slice(1).join(" › "), new Date());
      if (q) testInfo.skip(true, `quarantined until ${q.expires} (${q.owner || "no owner"}): ${q.reason}`);
    }
    if (racePlan) {
      const index = testInfo.repeatEachIndex;
      const schedule = racePlan.schedules[index] ?? null;
      const ctl = new Controller(page, schedule);
      await ctl.attach();
      try {
        await use(page);
      } finally {
        await ctl.detach().catch(() => {});
        const failed = testInfo.errors.length > 0 || (testInfo.status !== undefined && testInfo.status !== testInfo.expectedStatus);
        const result: RunResult = {
          index, title: testInfo.title, schedule, status: failed ? "failed" : "passed",
          error: testInfo.errors[0]?.message?.replace(/\x1b\[[0-9;]*m/g, "").split("\n").slice(0, 6).join("\n"),
          releaseOrder: ctl.releaseOrder(), events: ctl.events,
        };
        const out = process.env.ANTEI_RACE_OUT!;
        fs.mkdirSync(out, { recursive: true });
        fs.writeFileSync(path.join(out, `run-${index}.json`), JSON.stringify(result));
      }
      return;
    }
    const replayMode = process.env.ANTEI_REPLAY;
    if (replayMode === "record" || replayMode === "replay") {
      const file = recordingPath(testInfo.file, testInfo.titlePath.slice(1));
      const outDir = process.env.ANTEI_REPLAY_OUT;
      const note = (o: object) => {
        if (!outDir) return;
        fs.mkdirSync(outDir, { recursive: true });
        fs.writeFileSync(path.join(outDir, `${testInfo.testId}-${testInfo.repeatEachIndex}.json`.replace(/[^\w.-]/g, "_")), JSON.stringify({ title: testInfo.titlePath.slice(1).join(" › "), file: path.relative(process.cwd(), file), ...o }));
      };
      if (replayMode === "record") {
        const r = recorder(context, testInfo.titlePath.slice(1).join(" › "));
        try { await use(page); } finally {
          if (testInfo.errors.length === 0) { const rec = await r.save(file); note({ saved: true, entries: rec.entries.length, redacted: rec.redacted }); }
          else { r.discard(); note({ saved: false, reason: "the test failed while recording, so nothing was saved; record again" }); }
        }
        return;
      }
      if (!fs.existsSync(file)) { note({ missing: true }); return use(page); }
      const rp = await replayer(context, file);
      try { await use(page); } finally { await rp.stop(); note({ replayed: rp.hits, misses: rp.misses }); }
      return;
    }
    const disarm = await armPage(page, testInfo);
    try {
      await use(page);
    } finally {
      await disarm();
    }
  },
});

/**
 * Turn on shadow and stress modes for a page you manage yourself, for projects whose
 * fixtures override Playwright's `page` (for example one page reused across tests):
 *
 *   page: async ({ workerPage }, use, testInfo) => {
 *     const disarm = await armPage(workerPage, testInfo);
 *     await use(workerPage);
 *     await disarm();
 *   },
 *
 * Does nothing unless `antei verify --shadow/--stress` turned a mode on.
 */
export async function armPage(page: Page, testInfo: TestInfo): Promise<() => Promise<void>> {
  const shadow = shadowEnabled();
  const delay = stressMs();
  if (!shadow && !delay) return async () => {};
  const context = page.context();
  const guard = new RequestInterceptor({
    ...DEFAULT_FIREWALL_CONFIG,
    mode: "shadow",
    unmatched: "allow",
    checkSecrets: false,
    blockForms: false,
    verbose: false,
    blocklist: shadow ? list(process.env.ANTEI_SHADOW_BLOCK, DEFAULT_SHADOW_BLOCK) : [],
    allowlist: list(process.env.ANTEI_SHADOW_ALLOW, []),
    blockedMethods: shadow ? DEFAULT_FIREWALL_CONFIG.blockedMethods : [],
    delayMs: delay || undefined,
  });
  const sessions: any[] = [];
  const arm = async (p: Page) => { const c = await context.newCDPSession(p); sessions.push(c); await guard.attach(c as any, { pageDomains: true }); };
  await arm(page);
  const onPage = (p: Page) => { arm(p).catch(() => {}); };
  context.on("page", onPage);
  return async () => {
    context.off("page", onPage);
    // a reused page outlives the test: detach so the next test starts clean
    for (const c of sessions) await c.detach().catch(() => {});
    const session = guard.getSession();
    const actions = session.shadowActions.map((a) => ({ method: a.method, url: a.url, faked: a.fakeStatus, reason: a.reason }));
    const dir = process.env.ANTEI_SHADOW_DIR || path.join(testInfo.project.outputDir || "test-results", ".antei-shadow");
    fs.mkdirSync(dir, { recursive: true });
    const id = `${testInfo.testId}-${testInfo.repeatEachIndex}-${testInfo.retry}`.replace(/[^\w.-]/g, "_");
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ title: testInfo.titlePath.join(" › "), file: testInfo.file, actions, delayed: session.delayed || 0 }));
    if (actions.length) testInfo.annotations.push({ type: "antei-shadow", description: `${actions.length} risky request(s) faked` });
  };
}

export { expect };
