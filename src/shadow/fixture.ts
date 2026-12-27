/**
 * Shadow mode for Playwright tests.
 *
 *   import { test, expect } from "antei/shadow";
 *
 * When ANTEI_SHADOW=1 (set by `antei verify --shadow`), every page in the test
 * gets ejento's request guard: requests to risky endpoints (checkout, payment,
 * order, delete, send, ...) are answered with a realistic fake success, so the
 * test runs its real flow against real staging and nothing real happens. Every
 * faked request is recorded. Without ANTEI_SHADOW the fixture does nothing.
 *
 * Tune with env vars (comma-separated regexes):
 *   ANTEI_SHADOW_BLOCK  endpoints to fake (default: checkout, payment, order, ...)
 *   ANTEI_SHADOW_ALLOW  endpoints to always let through
 */
import { test as base, expect, type Page } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";
import { RequestInterceptor } from "../guard/interceptor";
import { DEFAULT_FIREWALL_CONFIG } from "../guard/types";

export const DEFAULT_SHADOW_BLOCK = [
  "checkout", "purchase", "payment", "/pay\\b", "/orders?\\b", "subscribe", "/delete", "/remove", "transfer",
  "/send\\b", "/invite", "/refund", "/charge", "/email", "/sms", "/notify",
];

const list = (v: string | undefined, def: string[]) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : def);

export function shadowEnabled(): boolean {
  return process.env.ANTEI_SHADOW === "1" || process.env.ANTEI_SHADOW === "true";
}

export const test = base.extend<{}>({
  page: async ({ page, context }, use, testInfo) => {
    if (!shadowEnabled()) return use(page);
    const guard = new RequestInterceptor({
      ...DEFAULT_FIREWALL_CONFIG,
      mode: "shadow",
      unmatched: "allow",
      checkSecrets: false,
      blockForms: false,
      verbose: false,
      blocklist: list(process.env.ANTEI_SHADOW_BLOCK, DEFAULT_SHADOW_BLOCK),
      allowlist: list(process.env.ANTEI_SHADOW_ALLOW, []),
    });
    const arm = async (p: Page) => guard.attach(await context.newCDPSession(p) as any, { pageDomains: true });
    await arm(page);
    const onPage = (p: Page) => { arm(p).catch(() => {}); };
    context.on("page", onPage);
    try {
      await use(page);
    } finally {
      context.off("page", onPage);
      const actions = guard.getSession().shadowActions.map((a) => ({ method: a.method, url: a.url, faked: a.fakeStatus, reason: a.reason }));
      const dir = process.env.ANTEI_SHADOW_DIR || path.join(testInfo.project.outputDir || "test-results", ".antei-shadow");
      fs.mkdirSync(dir, { recursive: true });
      const id = `${testInfo.testId}-${testInfo.repeatEachIndex}-${testInfo.retry}`.replace(/[^\w.-]/g, "_");
      fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ title: testInfo.titlePath.join(" › "), file: testInfo.file, actions }));
      if (actions.length) testInfo.annotations.push({ type: "antei-shadow", description: `${actions.length} risky request(s) faked` });
    }
  },
});

export { expect };
