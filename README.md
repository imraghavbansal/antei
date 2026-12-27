# antei 安定

**Find, fix and prove flaky Playwright tests, and run them against real staging with nothing real happening.**

A flaky test passes on retry, so CI stays green while the bug ships. antei finds the patterns that cause flakiness in under a second, fixes the ones that are provably safe, and proves the fix with a before/after burn-in you can paste into a PR.

![flake proof report](docs/sample-flake-proof.png)

## Measured on the demo project

`examples/demo` is a real Playwright project whose orders come from an API that answers in 200 to 1400 ms, and a test written the way many are: `waitForTimeout(800)`, then read the text.

| | Runs passed (10×, retries 0) |
|---|---|
| Before, normal run | **5 / 10**, flaky (with the project's `retries: 2`, CI would show green) |
| Before, `--stress` (API calls held back 0-1500 ms) | **0 / 10**, the race is now impossible to miss |
| After the fix (`await expect(...).toHaveText(...)`), `--stress` | **10 / 10** |

The scan found all three causes in milliseconds without launching a browser: the sleep, the `nth-child` locator, and `retries: 2`.

## Benchmark on real flaky tests

We took **349 commits where maintainers of 11 open-source projects fixed flaky Playwright tests** (Gutenberg, WooCommerce, Cal.diy, Documenso, n8n, Element and others) and ran antei on each test as it was *before* the fix. Full method, every miss and a rerun script: [docs/benchmark.md](docs/benchmark.md).

- When the fix was in the test code (sleeps, `networkidle`, `force`, missing `await`, read-once assertions), antei flagged the line the maintainers changed in **52 of 56** cases. For missing `await`, `antei fix` wrote **the same line the maintainers wrote, 6 of 6**.
- Across all 775 changes it flagged **10%**, because most real fixes change test logic or data, which no scanner can judge. That's what `race`, `replay` and `verify` are for.
- In 14 hand-checked cases: **8 found (2 partly), 4 missed, 2 over-counted by the script.**
- Scan speed on those 335,833 lines: **2.2 ms per file**.
- False positives: a random sample of 30 findings in today's code, checked by hand: **30 of 30** were the pattern claimed.

## Shadow mode: burn in checkout tests without placing real orders

You can't run a checkout test 10 times against staging if every run creates a real order, charges a test card or emails a customer. So those tests are the ones nobody burns in.

```ts
import { test, expect } from "@nancys6549/antei/test";   // instead of "@playwright/test"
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

Tune what gets faked with `ANTEI_SHADOW_BLOCK` / `ANTEI_SHADOW_ALLOW` (comma-separated patterns). Without `--shadow` the import does nothing, so the same tests still run normally in CI. (`antei/shadow` still works as an alias.)

## Stress mode: make a flaky test fail now, not in a week

A test that fails 1 run in 20 takes a lot of reruns to catch. `--stress` holds every API call (fetch/XHR) back a random 0-1500 ms, so a test that only works when the server is fast fails within a few runs, and a properly written test still passes:

```bash
npx antei verify tests/orders.spec.ts --stress        # or --stress 3000 for a slower network
```

On the demo: 5/10 normally, **0/10 under stress** before the fix, **10/10 under stress** after it.

## Race mode: find which API answer arriving first breaks the test

Some flaky tests fail only when two responses come back in an unlucky order, like the cart loading before the user's currency. Reruns almost never catch that. `antei race` holds every API response and releases them in orders it picks, then shrinks the failure down to one sentence:

```
npx antei race tests/cart.spec.ts

● cart shows the total in the user's currency
  RACE FOUND fails when /api/cart arrives before /api/user
  first failure on run 4; minimal order fails 5/5

repro test that fails every time (needs only @playwright/test): tests/cart.race-repro.spec.ts
```

On the demo cart page, **20 normal runs all passed** with the bug hidden. `antei race` found it **on run 4**, and the generated repro failed **5/5**. You can attach the repro to a bug report and anyone can see the bug, no antei needed.

## Replay mode: third-party APIs can't fail your tests, and no secrets hit git

A test that calls a payments, auth or rates API fails whenever that API is slow or down. `antei replay record` runs the test once against the real APIs and saves the responses next to the spec, **scrubbing tokens, cookies, auth headers, JWTs, API keys, emails and card numbers before anything is written to disk**:

```
npx antei replay record tests/pricing.spec.ts
✓ pricing converts USD to INR  1 response(s) → tests/__recordings__/pricing--pricing-converts-usd-to-inr.json
  scrubbed: 1 request auth (never saved), 1 url secret param, 1 email, 2 secret field

npx antei verify tests/pricing.spec.ts --replay
npx antei replay check        # in CI: fails if any recording still contains a secret
```

On the demo pricing page (its rates API returns 503 about 30% of the time): **6/10 runs passed live, 10/10 with replay, and 3.7x faster** (27.6 s → 7.5 s). The recording keeps the data the test needs (`"inr": 83.5`) and has `[REDACTED]` where the key, token and email were.

## Prove it: one strict gate for the PR

```
npx antei prove tests/orders.spec.ts
1/2 burn-in: 10x, retries 0, every API call slowed up to 1500 ms...   10/10 runs passed
2/2 race hunt: trying response orders on every test...                 no race
FLAKE-PROOF  proof ca91a61db215a3d4
```

`prove` writes `.antei/proof.json`, a receipt with the sha256 of every spec it covers, and `.antei/proof.md` to paste into the PR. `antei prove --check` fails if the test was edited after it was proven, or if the receipt was changed. Set `ANTEI_SIGNING_KEY` as a CI secret and the receipt is HMAC-signed, so nobody can hand-edit a "proven" result.

On the demo cart page, the burn-in passed 5/5 **even under stress**, so a rerun-based tool would call it fine. The race hunt still found the bug, so the verdict was **NOT PROVEN** and the reason said `/api/cart before /api/user`.

## Quarantine with an expiry date

Sometimes a flaky test has to stop blocking merges before someone can fix it. Quarantine it with an owner, a reason and an end date (max 30 days):

```bash
npx antei quarantine add "checkout › pays" --reason "stripe sandbox 502s" --owner nancy --days 14
npx antei quarantine list
npx antei quarantine check     # in CI: fails once an entry has expired
```

Tests imported from `antei/test` are skipped while quarantined, with the reason in the report. When the date passes they run again and `quarantine check` fails CI until the test is fixed or re-parked with a new reason, so a parked test can't be forgotten. The list lives in `.antei/quarantine.json`; commit it (if you ignore `.antei/`, add `!.antei/quarantine.json`).

## On real projects

Run on the Playwright suites of Documenso, Cal.com, Novu, Formbricks, Twenty, Immich, Dub and n8n: [docs/oss-scan-2026-12.md](docs/oss-scan-2026-12.md). Highlights: **61** replaceable sleeps in Documenso, **3 real un-awaited actions** in Cal.com (hand-checked), and 13 Playwright configs that retry failed tests on CI. Each scan took under a second.

## Use it

```bash
npm i -D @nancys6549/antei     # then every command below is just `npx antei ...`
npx antei init                 # detect your setup, scan, print a scorecard and the next command
npx antei scan tests/          # sub-second static scan, no browser   (--json for CI)
npx antei fix tests/           # see fixes as a diff
npx antei fix tests/ --apply   # write only the provably safe ones
npx antei verify tests/cart.spec.ts            # run it 10x, retries off: saved as "before"
# ...fix the test...
npx antei verify tests/cart.spec.ts            # saved as "after"
npx antei report               # flake-proof.html: before -> after, root cause, PR badge
npx antei ci --fail-on high    # PR check: only issues this branch adds
npx antei race tests/cart.spec.ts              # find the API response order that breaks it
npx antei replay record tests/pricing.spec.ts  # record APIs once, secrets scrubbed
npx antei verify tests/pricing.spec.ts --replay
npx antei prove tests/cart.spec.ts             # burn-in + race hunt + signed receipt
npx antei verify tests/checkout.spec.ts --shadow   # same, but risky requests are faked (see below)
npx antei verify tests/orders.spec.ts --stress     # slow every API call to expose timing races
npx antei quarantine add "test title" --reason "..." --days 14
```

## In your editor: ESLint plugin

The same checks while you type, with `eslint --fix` adding missing `await`s:

```js
// eslint.config.js
const antei = require("@nancys6549/antei/eslint");
module.exports = [antei.configs.recommended];
```

```
tests/cart.spec.ts
   5:9  error    waitForTimeout(2000): wait for the element, URL or response you need instead   antei/hard-sleep
   6:3  error    page.getByRole("button", { name: "Pay" }).click(...) is not awaited           antei/missing-await
   7:3  error    expect(...).toBeVisible() is not awaited, so it never waits                    antei/missing-await
   8:3  error    expect(await page.locator(".item").count()).toBe(...) checks once              antei/non-retrying-assert
```

For `.ts` specs it uses your project's `@typescript-eslint/parser`.

## Check every pull request

Add this workflow and every PR gets a summary of the flake-prone patterns **it adds** (old debt in the same files isn't blamed on the PR):

```yaml
# .github/workflows/flake-check.yml
name: flake check
on: pull_request
jobs:
  antei:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0          # antei compares against the base branch
      - uses: nancy6547/antei@main
        with:
          fail-on: high           # or "none" to only report
```

Locally: `npx antei ci --base origin/main --fail-on high`.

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
npm test        # builds, then 30 unit tests (scanner, fixer, classifier, report, PR check, quarantine, race, redaction, proof)
```

End to end on the demo: `npm run build`, then `cd examples/demo && npm install --install-links && npx playwright install chromium && cd ../..`, then `node dist/cli.js verify examples/demo/tests/orders.spec.ts` (flaky test) `--stress` to expose it faster, or `node dist/cli.js verify examples/demo/tests/checkout.spec.ts --shadow` (shadow mode). `--install-links` copies antei into the demo instead of linking it, so Playwright isn't loaded twice.

## Built from

[Zeitaku](https://github.com/nancy6547/zeitaku) (sleep detection and fixes), [Junban](https://github.com/nancy6547/junban) (`antei race`: response-order races and repro tests), [Saisei](https://github.com/nancy6547/saisei) (`antei replay`: record, scrub, replay) and [ejento](https://github.com/nancy6547/ejento) (shadow and stress modes).

## License

MIT · Nancy Singh
