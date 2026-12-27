# antei vs the alternatives

Checked 27 Dec 2026 against each product's own pages (links below). Everything about a competitor here is what its page says; anything a page didn't say is marked "not stated", not assumed. Nothing here has been tested hands-on side by side yet.

## What each does for flaky Playwright tests

| | How it finds flaky tests | What it does next | Needs CI history / uploaded results | AI | Price (as listed) |
|---|---|---|---|---|---|
| **Playwright itself** ([docs](https://playwright.dev/docs/test-retries)) | A test that fails then passes on retry is labelled "flaky" | Retries (`--retries`), trace viewer | No | No | Free |
| **Currents** ([pricing](https://currents.dev/pricing), [docs](https://docs.currents.dev/dashboard/tests/flaky-tests)) | "did not succeed on the first attempt", across builds | Dashboard, flakiness insights, quarantine, re-run failed tests | Results go to Currents' dashboard | Lists "Fix tests with AI" | From $49/month (10K results) |
| **Trunk Flaky Tests** ([detection](https://docs.trunk.io/flaky-tests/detection), [quarantine](https://docs.trunk.io/flaky-tests/quarantining)) | Monitors: pass-on-retry on the same commit, failure rate, failure count | Healthy / Flaky / Broken, auto-quarantine | Yes: detection runs "when test uploads are processed" | Not stated on those pages | Not stated on those pages |
| **Datadog Test Optimization** ([flaky management](https://docs.datadoghq.com/tests/flaky_management/), [early flake detection](https://docs.datadoghq.com/tests/flaky_tests/early_flake_detection/)) | New tests retried up to 10 times; any failure = flaky | Quarantine/disable policies, "Attempt to Fix" (retries 20 times on the fix commit), PR gate | Yes: Datadog library and backend | "Bits Code" diagnoses and fixes; AI root-cause categories | Not stated on those pages |
| **BuildPulse** ([GitHub Marketplace](https://www.github.com/marketplace/buildpulse)) | "across every CI run" | Quarantine, build-log links, tickets in Jira/Linear/GitHub | CI runs ingested | Not stated | Free tier; paid from $119/month |
| **TestDino** ([pricing](https://www.testdino.com/pricing)) | Flaky detection on every plan; stability score per test | Re-run failed tests, quarantine | Results from a Playwright reporter | AI run summaries, AI fix suggestions | Free tier; Pro $34–49/month |
| **antei** (this repo) | Reads test code (no run needed), then reproduces on purpose: retries-off burn-in, slowed API calls, response-order race hunting | Safe auto-fix, verdict with uncertainty, repro test, PR check, signed proof | **No**: runs locally or in one CI job, nothing uploaded | Optional, your own key; fixes kept only if proven on fresh runs and approved | Free, open source (MIT) |

## Where the others win (as their pages describe)

- **History at scale.** Currents, Trunk, Datadog, BuildPulse and TestDino watch every CI run over time and rank flakiness across a whole suite. antei has no history yet: it only knows what it runs or reads now.
- **Quarantine at scale and team workflow.** Dashboards, auto-quarantine policies, tickets, Slack and PR gates across many repos. antei has a file-based quarantine with expiry dates, nothing more.
- **Detection of flakes whose cause isn't in the test code.** Watching real CI failures catches flakes from infrastructure, data and the app itself. antei's static scan finds 10–14% of real fixes by reading code alone (see the benchmark).
- **Frameworks beyond Playwright** (BuildPulse lists Jest, Cypress, RSpec and more). antei is Playwright only.

## Where antei is different (each point measured in this repo)

1. **Before the first CI run, from the code.** The scan reads test files in about a second per repo and flags patterns that maintainers have actually had to fix: on 5 repos it was never tuned on, it flagged the changed line in 38 of 44 real test-code flaky fixes (86%).
2. **It makes the failure happen instead of waiting for it.** On the demo cart, 20 normal runs all passed; `antei race` found the bad response order on run 4 and wrote a repro that failed 5 of 5. On planted rare races: 6 of 6 caught by the 5th run, against 2 of 6 in 3,000 plain reruns.
3. **Verdicts with uncertainty, under matched conditions.** Before/after are run the same way with retries off, and the answer is SUPPORTED, INCONCLUSIVE or REJECTED with sample sizes. 8/10 → 10/10 is reported as INCONCLUSIVE, not "fixed".
4. **Nothing leaves the machine** unless you opt into AI with your own key.

## Fair side-by-side test still to do

The claims above compare documented capabilities, not results. A fair comparison runs the same flaky test through each tool and measures: did it reproduce the failure, how many runs and minutes until it did, was the stated cause right, and did it ever report a broken test as fixed. That needs accounts on the paid tools, which haven't been opened.
