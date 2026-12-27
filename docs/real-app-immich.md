# Real-app test: Immich

Run 27 Dec 2026. Every attempt is listed, including the ones that failed or gave no result.

## Setup

- **App:** [Immich](https://github.com/immich-app/immich) web app at commit `9fb8ce76f` (26 Dec 2026), built with `vite build` and served by `vite preview`, as its own Playwright config does.
- **Tests:** Immich's own web suite (`web/test/medium`), which mocks the server API with `page.route`, so no database or Docker is needed. Album spec: 14 tests.
- **Browser:** Playwright 1.66.1 expects Chromium build 1260; this machine has 1243 and can't download browsers, so 1260 was pointed at 1243. Same browser for every run below.
- **Machine:** 2 CPU cores, 7 GB RAM. Retries off everywhere.
- **Custom fixture:** Immich overrides Playwright's `page` fixture with one page reused across tests, so antei's fixture couldn't attach. antei 0.3.1 adds `armPage(page, testInfo)` for this case; Immich needed a 3-line change in `test/medium/fixtures.ts`. Stress was confirmed applied: 15 API calls delayed in every stressed run.

## The flaky test

`album.spec.ts:112`, "removing an asset updates the summary and closes the gap in the timeline" (added 22 Dec 2026). On the very first run of the album folder (2 workers), it failed at line 126: clicking **Cancel** in the remove-from-album dialog.

## Results

| # | Workflow | Test(s) | Workers | Runs (all tests) | Test 112 failed / its runs | Other failures | Wall time |
|---|---|---|---:|---:|---:|---:|---:|
| 0 | Plain Playwright, first run | album folder | 2 | 14 | **1 / 1** (Cancel click, line 126) | 0 | 35 s |
| 1 | Plain Playwright | test 112 | 1 | 20 | 0 / 20 | 0 | 56 s |
| 2 | `antei verify` (no stress) | album spec | 1 | 70 | 0 / 5 | 0 | 100 s |
| 3 | `antei verify --stress` | album spec | 1 | — | — | — | stopped by timeout at 590 s, **no result** |
| 4 | `antei verify --stress` | test 112 | 1 | 20 | 0 / 20 | 0 | 190 s |
| 5 | Plain Playwright | album folder | 2 | 70 | **1 / 5** (Confirm click, `app.ts:429`) | 0 | 84 s |
| 6 | Playwright + antei stress | album folder | 2 | 70 | **1 / 5** (Confirm click, `app.ts:429`) | **11** (3 tests) | 348 s |

## What this shows

- **antei did not reproduce the original failure** (Cancel at line 126). It appeared once, in run 0, and in none of test 112's 55 runs after it.
- **A related failure of the same test reproduced at the same rate with and without antei:** 1 of test 112's 5 runs plain (run 5) and 1 of 5 with stress (run 6). With 5 runs each, that is far too few to tell the two apart. Both hung waiting for the **Confirm** button in the same dialog. Same test, same dialog, different button, so this is not the identical signature.
- **With one worker, test 112 never failed**: 0 of 45 runs, plain or stressed (runs 1, 2 and 4). The failure only showed up with 2 workers in parallel.
- **Stress made 3 other tests fail repeatedly** (line 149: 4 of 5, line 171: 4 of 5, line 234: 3 of 5) that never failed without stress (runs 2 and 5). antei can't yet tell whether these are real flakes that stress exposes, or failures that stress itself causes by pushing waits past the test's timeouts (10 s for assertions, 30 s per test). **Until checked, treat them as suspected, not confirmed.** This is a real risk of stress mode: it can raise false alarms.
- **Cost:** stress made each run 3–4× slower (56 s → 190 s for 20 runs; 84 s → 348 s for 70).
- **Race hunting wasn't run here.** It attaches through antei's own `page` fixture, which Immich overrides; `armPage` covers only stress and shadow.

## Verdict on this case

For this flaky Immich test, **antei gave no advantage over plain reruns**: same reproduction rate, 3–4× the time, and 11 extra failures of unknown cause. The scan didn't flag the test either (its likely cause is timing between parallel workers, which isn't visible in the test code).

## Reproduce it

```bash
git clone https://github.com/immich-app/immich && cd immich && git checkout 9fb8ce76f
npx pnpm@12.30.1 install --filter immich-web... --ignore-scripts
(cd packages/sdk && npx tsc) && cd web && npx vite build
npx playwright test test/medium/specs/albums --repeat-each=5 --retries=0 --workers=2      # run 5
npm i -D @nancys6549/antei   # then add armPage to test/medium/fixtures.ts (3 lines)
ANTEI_STRESS=1500 npx playwright test test/medium/specs/albums --repeat-each=5 --retries=0 --workers=2   # run 6
```
