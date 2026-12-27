# Flake audit pilot

For teams running Playwright on CI who retry failed tests and suspect some of them are flaky.

## Free first look (before anyone pays)

I run `antei scan` on your repo's Playwright tests and send you the result: which patterns maintainers usually end up fixing (hard sleeps, un-awaited actions, read-once checks, `networkidle`, forced clicks, brittle locators, retries in config), where they are, and your most flake-prone files. It reads code only, takes about a second, and needs nothing but read access to the tests.

## The pilot: what you get

Scope: up to **10 tests you name** (or the 10 riskiest from the free look), one repo, 2 weeks.

For each test:

1. **Measured flakiness.** Runs with retries off, under normal conditions and with slowed API calls, so you see a pass rate with its sample size, not a guess.
2. **Reproduction attempt.** Plain reruns with 1 worker and with your CI's worker count, then antei's stress and race modes, all with matched conditions. Where the cause is response order, a repro test that fails every time (from `antei race`). If nothing reproduces the failure, the report says so. On a real Immich test, antei's modes reproduced no better than plain reruns, so this is an attempt, not a promise.
3. **Root cause, labelled as confirmed or suspected.** Confirmed means reproduced; suspected means it's what the evidence points to.
4. **A fix as a pull request** you review. Each fix comes with before/after runs under the same conditions and a verdict: SUPPORTED, INCONCLUSIVE or REJECTED. INCONCLUSIVE and REJECTED fixes are reported, not shipped.
5. **A proof receipt per fixed test** (`antei prove`) tied to the exact test code, so a later edit shows up as stale.

Across the repo:

6. **A PR check** (GitHub Action) that flags new flake-prone lines in pull requests.
7. **A one-page before/after report**: tests measured, reproduced, fixed with SUPPORTED verdicts, failure rates before and after, CI minutes the runs took.

## What I need from you

- Read access to the repo, and a way to run the tests (a staging URL or the steps your CI uses).
- 30 minutes at the start to agree on the 10 tests, and 30 minutes at the end to go through the report.
- Permission to keep anonymised results (pattern, fix, verdict) for antei's benchmark. Optional.

## Price

**$400 for the pilot (USD), fixed.** This is a starting price to test; it is not based on past sales, because there haven't been any yet. If no fix reaches a SUPPORTED verdict, you pay nothing.

## What antei won't promise

- That every flaky test gets fixed. In the benchmark, about 4 in 10 real flaky-test fixes changed test logic or app behaviour, which needs your team's knowledge.
- That a fixed test never fails again. 0 failures in 10 runs means the failure rate is likely below 26%; more runs narrow that.
- Results on frameworks other than Playwright.

## Onboarding (day 1 to day 14)

| Day | What happens | Who |
|---|---|---|
| 0 | Free first look: `antei scan` on your tests, results sent as a short list | Nancy |
| 1 | 30-min call: agree on the 10 tests, the CI worker count, how to run the app (staging URL or CI steps), and the scorecard baseline below | Both |
| 1–2 | Get the suite running locally; record the plain baseline (retries off, 1 worker and CI workers, 20 runs per test) | Nancy |
| 3–9 | Reproduction attempts, root causes, fixes as PRs with before/after runs and verdicts | Nancy |
| 10–12 | Your team reviews the PRs; accepted ones merge | You |
| 14 | 30-min call on the report and scorecard; decide whether to continue | Both |

## Pilot scorecard

Filled in at day 1 (baseline) and day 14. A blank cell stays blank: no estimate is used where your data is missing.

| Metric | How it's measured | Baseline | Day 14 |
|---|---|---|---|
| **Time saved** | Your estimate of engineer hours spent on these 10 tests in the last month, compared with the hours you spend reviewing antei's PRs | | |
| **Accepted fixes** | PRs merged ÷ PRs opened; SUPPORTED verdicts ÷ tests attempted | | |
| **Reproduced failures** | Tests whose original failure was reproduced (plain reruns or antei) ÷ 10 | | |
| **Pass rate** | Per test, retries off, same conditions before and after | | |
| **CI cost** | CI retries on the 10 tests in the 30 days before and after (from your CI logs), plus CI minutes antei's runs used | | |
| **Repeat usage** | Is the PR check still on at day 30? How many PRs did it comment on? | | |
| **False alarms** | antei findings or stress failures your team judged wrong | | |

The pilot counts as a success if at least 3 fixes are merged with SUPPORTED verdicts and the PR check is still on at day 30.
