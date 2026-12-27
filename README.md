# antei 安定

**Find, fix and prove flaky Playwright tests, and run them against real staging with nothing real happening.**

A flaky test passes on retry, so CI stays green while the bug ships. antei finds the patterns that cause flakiness in under a second, fixes the ones that are provably safe, and proves the fix with a before/after burn-in you can paste into a PR.

![flake proof report](docs/sample-flake-proof.png)

## Measured on the demo project

`examples/demo` is a real Playwright project whose data loads after 200 to 1400 ms, and a test written the way many are: `waitForTimeout(800)`, then read the text.

| | Runs passed (10×, retries 0) |
|---|---|
| Before: `waitForTimeout(800)` + `textContent()` | **6 / 10** (with the project's `retries: 2`, CI would show green) |
| After: `await expect(...).toHaveText(...)` | **10 / 10** |

The scan found all three causes in **8 ms** without launching a browser: the sleep, the `nth-child` locator, and `retries: 2`.

## Shadow mode: burn in checkout tests without placing real orders

You can't run a checkout test 10 times against staging if every run creates a real order, charges a test card or emails a customer. So those tests are the ones nobody burns in.

```ts
import { test, expect } from "antei/shadow";   // instead of "@playwright/test"
```

```bash
npx antei verify tests/checkout.spec.ts --shadow
```

With `--shadow`, every page in the test gets a request guard (from [ejento](https://github.com/nancy6547/ejento), the same engine that stops AI browser agents from buying or deleting things). Requests to risky endpoints (checkout, payment, orders, delete, send, invite, refund, ...) get a realistic fake success, so the test runs its real flow; everything else, logins included, goes through untouched. Every faked request is recorded and shown in the report.

Measured on `examples/demo` (a checkout that creates an order on every click):

| | Runs passed | Real orders created on the server |
|---|---|---|
| `antei verify --repeat 10` | 10 / 10 | **10** |
| `antei verify --repeat 10 --shadow` | 10 / 10 | **0** (10 × `POST /api/orders` faked) |

Tune what gets faked with `ANTEI_SHADOW_BLOCK` / `ANTEI_SHADOW_ALLOW` (comma-separated patterns). Without `--shadow` the import does nothing, so the same tests still run normally in CI.

## On real projects

Run on the Playwright suites of Documenso, Cal.com, Novu, Formbricks, Twenty, Immich, Dub and n8n: [docs/oss-scan-2026-12.md](docs/oss-scan-2026-12.md). Highlights: **61** replaceable sleeps in Documenso, **3 real un-awaited actions** in Cal.com (hand-checked), and 13 Playwright configs that retry failed tests on CI. Each scan took under a second.

## Use it

```bash
npx antei init                 # detect your setup, scan, print a scorecard and the next command
npx antei scan tests/          # sub-second static scan, no browser   (--json for CI)
npx antei fix tests/           # see fixes as a diff
npx antei fix tests/ --apply   # write only the provably safe ones
npx antei verify tests/cart.spec.ts            # run it 10x, retries off: saved as "before"
# ...fix the test...
npx antei verify tests/cart.spec.ts            # saved as "after"
npx antei report               # flake-proof.html: before -> after, root cause, PR badge
npx antei verify tests/checkout.spec.ts --shadow   # same, but risky requests are faked (see below)
```

## What it finds

| Rule | Why it's flaky | Auto-fix |
|---|---|---|
| Hard-coded sleep (`waitForTimeout`) | too short on a slow runner, too long everywhere else. Sleeps that guard a "should NOT happen" check are recognised and left alone | suggestion |
| Action not awaited | the next line runs before the click/fill finishes; its error is lost | **yes**, adds `await` |
| Brittle locator | XPath, `nth-child`, long CSS chains, generated class names break on layout or build changes | suggestion |
| `networkidle` | analytics, polling and websockets keep the network busy | suggestion |
| `force: true` | clicks elements a real user couldn't | suggestion |
| `retries > 0` in config | a test failing 1 in 3 looks green | report only |

`--apply` only ever adds a missing `await` inside an async function. Everything else is a suggestion, because the right replacement depends on what the test is waiting for. antei never rewrites a locator or an assertion for you.

## How `verify` works

It runs only the specs you name with `--repeat-each=N --retries=0 --workers=1`, reads Playwright's JSON report, counts passes per test across every repeat, and sorts each failure into a bucket from its error message:

`timing` · `api_race` · `shared_state` · `external_network` · `visual_env` · `locator`

Runs are saved in `.antei/before.json` and `.antei/after.json`; `antei report` turns them into a single HTML file with no external scripts, so it opens anywhere and is safe to attach to a PR.

## Develop

```bash
npm install
npm test        # builds, then 18 unit tests (scanner, fixer, classifier, report)
```

End to end on the demo: `npm run build`, then `cd examples/demo && npm install --install-links && npx playwright install chromium && cd ../..`, then `node dist/cli.js verify examples/demo/tests/orders.spec.ts` (flaky test) or `node dist/cli.js verify examples/demo/tests/checkout.spec.ts --shadow` (shadow mode). `--install-links` copies antei into the demo instead of linking it, so Playwright isn't loaded twice.

## Built from

[Zeitaku](https://github.com/nancy6547/zeitaku) (sleep detection), [Junban](https://github.com/nancy6547/junban) (API race ordering) and [Saisei](https://github.com/nancy6547/saisei) (record and replay). Shadow mode comes from [ejento](https://github.com/nancy6547/ejento). Race reproduction and HAR replay from Junban and Saisei are the next commands to land here.

## License

MIT · Nancy Singh
