/**
 * Drop-in replacement for `@playwright/test`:
 *
 *   import { test, expect } from "antei/test";
 *
 * It does nothing unless antei turns a mode on (so CI runs are unchanged):
 *
 *   ANTEI_SHADOW=1     (`antei verify --shadow`) risky requests (checkout, payment,
 *                      orders, delete, send, ...) get a realistic fake success, so the
 *                      test runs its real flow against real staging and nothing real
 *                      happens. Every faked request is recorded.
 *   ANTEI_STRESS=<ms>  (`antei verify --stress`) every API call is held back a random
 *                      0..ms, so timing races show up in a few runs instead of hiding.
 *   quarantine         tests listed in .antei/quarantine.json (and not expired) are
 *                      skipped with their reason; see `antei quarantine`.
 *
 * Tune shadow mode with ANTEI_SHADOW_BLOCK / ANTEI_SHADOW_ALLOW (comma-separated regexes).
 */
import { test as base, expect, type Page } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";
import { RequestInterceptor } from "../guard/interceptor";
import { DEFAULT_FIREWALL_CONFIG } from "../guard/types";
import { activeQuarantine, findQuarantineFile } from "../quarantine";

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
    const shadow = shadowEnabled();
    const delay = stressMs();
    if (!shadow && !delay) return use(page);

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
    const arm = async (p: Page) => guard.attach(await context.newCDPSession(p) as any, { pageDomains: true });
    await arm(page);
    const onPage = (p: Page) => { arm(p).catch(() => {}); };
    context.on("page", onPage);
    try {
      await use(page);
    } finally {
      context.off("page", onPage);
      const session = guard.getSession();
      const actions = session.shadowActions.map((a) => ({ method: a.method, url: a.url, faked: a.fakeStatus, reason: a.reason }));
      const dir = process.env.ANTEI_SHADOW_DIR || path.join(testInfo.project.outputDir || "test-results", ".antei-shadow");
      fs.mkdirSync(dir, { recursive: true });
      const id = `${testInfo.testId}-${testInfo.repeatEachIndex}-${testInfo.retry}`.replace(/[^\w.-]/g, "_");
      fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ title: testInfo.titlePath.join(" › "), file: testInfo.file, actions, delayed: session.delayed || 0 }));
      if (actions.length) testInfo.annotations.push({ type: "antei-shadow", description: `${actions.length} risky request(s) faked` });
    }
  },
});

export { expect };
