# antei on 8 open-source Playwright suites (27 Dec 2026)

`antei scan` run on the Playwright tests of eight well-known open-source projects (latest `main`, shallow clone). Static scan only: no browser, no code run. Every "missing await" hit below was checked by hand.

| Project | Playwright files | Scan time | Hard sleeps (replaceable) | Sleeps left alone (guard a "should NOT happen" check) | Missing `await` | `networkidle` | `force: true` | Brittle locators | Configs with `retries > 0` |
|---|---|---|---|---|---|---|---|---|---|
| Documenso | 219 | 0.59 s | **61** | 33 | 0 | 2 | 19 | 1 | 1 |
| Cal.com | 64 | 0.19 s | **13** | 3 | **4** | **10** | 0 | 2 | 3 |
| Novu | 16 | 0.12 s | **8** | 1 | 0 | 0 | 0 | 3 | 0 |
| Formbricks | 67 | 0.28 s | 1 | 0 | 0 | 1 | 1 | 3 | 2 |
| Twenty | 9 | 0.04 s | 1 | 0 | 0 | 0 | 9 | 1 | 3 |
| Immich | 63 | 0.18 s | 0 | 0 | 0 | 0 | 20 | 0 | 2 |
| Dub | 12 | 0.06 s | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| n8n | 19 | 0.12 s | 0 | 0 | 0 | 0 | 0 | 0 | 1 |

## The missing awaits in Cal.com (hand-checked)

Three are real races: the next line runs before the action finishes.

- `apps/web/playwright/availability.e2e.ts:118` `page.locator('[type="submit"]').click();` then immediately asserts the new title.
- `apps/web/playwright/booking-pages.e2e.ts:599` `page.locator("[data-testid=confirm-book-button]").click();`
- `apps/web/playwright/webhook.e2e.ts:551` `page.reload();`

The fourth, `packages/embeds/embed-core/playwright/tests/preview.e2e.ts:32`, is a `page.goto(...)` its authors left un-awaited on purpose (the comment says the URL is meant not to load), so it is reported but should be kept.

## What the scan does not tell you

A hard sleep or missing await is a *risk*, not proof of a flaky test. The proof is `antei verify`: run the spec 10 times with retries off and count. 13 Playwright configs across these projects retry failed tests (1 to 4 times) on CI, which is exactly the setting that keeps a flaky test green.

## Accuracy work this run drove

Scanning real suites found three false-positive patterns, now fixed and covered by tests: `locator.fill("text")` read as a selector, comma-separated selector lists counted as one long chain, and a promise stored through `cond ? page.waitForResponse() : undefined` reported as un-awaited.
