# Real-app evaluation: 3 tldraw flaky-test fixes

Run 27 Dec 2026. These are fresh cases: tldraw was never used to build or tune antei, and no scan rule was changed during this evaluation. Every run is listed, including the failed and inconclusive ones.

## Cases

| Case | Fix commit | Spec | Failure the maintainers documented |
|---|---|---|---|
| A | `9ba9059cc` (Sep 2026) | `test-pointer-cancel.spec.ts` | (1) `page.evaluate: Cannot serialize result: object reference chain is too long` (they saw 7 of 200 locally); (2) rare race: `select.pointing_canvas` instead of `select.brushing` (about 1 in 250 CI runs; they never reproduced it locally) |
| B | `66d1575bf` (Aug 2026) | `test-commenting-a11y.spec.ts` | `.tlui-cmt-canvas-pin__marker` count 0 after placing a comment, because keystrokes landed before the composer had focus (they saw 7 of 50 with 8 workers) |
| C | `2afcf9105` (Jun 2026) | `test-rich-text.spec.ts` | First keystroke dropped: received `"d like…"` instead of `"id like…"` |

## Setup (same within each case)

- **Code:** each case ran at the commit just before its fix. tldraw's own examples app was built with its build pipeline, served with `vite preview` plus its local worker, and tested with its own Playwright config. Both projects ran: Desktop Chrome and Mobile Chrome (Pixel 5).
- **Browser:** the installed Chromium 1243 stands in for the build each Playwright version expects (1228 for A and B, 1208 for C), because this machine can't download browsers. The same browser was used for plain and antei runs. Google Fonts requests were blocked by the network in every run.
- **Machine:** 2 CPU cores. Retries off everywhere. "4 workers" means oversubscribed parallel runs, closer to a busy CI runner than to tldraw's CI.
- **"antei":** the same Playwright run with antei's test fixture and stress mode (`ANTEI_STRESS=1500`, API calls held back 0–1.5 s at random). In this app stress only touched about 2 requests per test (400 in 200 runs), because the examples app makes few API calls.
- **Budget:** a fixed number of runs per condition: A 200 (20 repeats of the spec's 10 tests), B 100 (10 repeats), C 120 (20 repeats). The total budget was set before the runs, at about 40 minutes of runs per case.
- **Counting:** a run counts toward "original failure" only when its error matches the documented signature. Every other failed run is listed under "other failures".

## Scorecard

Columns: original failures / runs, other failures, wall time, CPU time.

### Case A: pointer cancel

| Condition | Plain Playwright | antei stress |
|---|---|---|
| Before fix, 1 worker | **5/200 serialize**, 1 other, 5.2 min, 164 CPU-s | **1/200 serialize**, 1 other, 5.1 min, 172 CPU-s |
| Before fix, 4 workers | 0/200, 1 other, 7.4 min, 426 CPU-s | **2/200 rare race** (`pointing_canvas`), 0 other, 6.3 min, 370 CPU-s |
| Maintainers' fix, 1 worker | 0/200, 0 other, 4.2 min | 0/200, 0 other, 4.5 min |
| Maintainers' fix, 4 workers | 0/200, 0 other, 5.2 min | not run |

The "other" failure each time was the draw-stroke test ending in `draw.drawing`. The same fix commit touched that test, and it stopped after the fix.

### Case B: commenting a11y

| Condition | Plain Playwright | antei stress |
|---|---|---|
| Before fix, 1 worker | **22/100**, 6 other, 7.1 min, 99 CPU-s | **26/100**, 9 other, 6.9 min, 111 CPU-s |
| Before fix, 4 workers | **25/100**, 4 other, 2.8 min, 131 CPU-s | **20/100**, 5 other, 3.0 min, 152 CPU-s |
| Maintainers' fix, 4 workers | 0/100, 0 other, 2.4 min | 0/100, 0 other, 2.6 min |

The "other" failures were a stack badge count of 0 and test timeouts. They are the same root cause (the comment was never posted) showing up in a later assertion, and all of them disappeared after the fix. The fix wasn't rerun with 1 worker.

### Case C: rich text

| Condition | Plain Playwright | antei stress |
|---|---|---|
| Before fix, 1 worker | **4/120 dropped first characters**, 0 other, 4.0 min, 127 CPU-s | **9/120 dropped first characters**, 0 other, 4.2 min, 150 CPU-s |
| Before fix, 4 workers | 0/120, **12 other** (text editor not found), 4.7 min, 277 CPU-s | 0/120, **9 other**, 4.7 min, 287 CPU-s |
| Maintainers' fix, 1 worker | 0/120, 0 other, 3.9 min | 0/120, 0 other, 3.9 min |
| Maintainers' fix, 4 workers | 0/120, **19 other** (editor not found), 4.6 min | 0/120, **11 other**, 4.8 min |

The 4-worker "editor not found" failures kept happening after the maintainers' fix, so they are not the documented flake. Most likely the 2-second assertion timeout is too short on an overloaded 2-core machine. That is an environment problem, not a tldraw bug that was shown here.

### Is antei's run better than plain? (two-sided Fisher exact test on original failures)

| | antei | plain | p |
|---|---|---|---|
| A, 1 worker | 1/200 | 5/200 | 0.22 |
| A, 4 workers | 2/200 | 0/200 | 0.50 |
| B, 1 worker | 26/100 | 22/100 | 0.62 |
| B, 4 workers | 20/100 | 25/100 | 0.50 |
| C, 1 worker | 9/120 | 4/120 | 0.25 |

No difference is significant. antei was ahead in 3 rows and behind in 2.

### Static scan (antei 0.3.1, on the file as it was before each fix)

| Case | Maintainers changed (lines) | antei flagged | Result |
|---|---|---|---|
| A | 59, 63, 78, 93, 145 | 105 (a different read-once check) | **Miss.** Line 63 is `expect(await getState(page))`, a read-once check through a helper, which the rule doesn't recognise |
| B | 1, 3, 28, 61–62, 98–102, 135–139, 176–185 | 108, 198 | **Miss** |
| C | 14–15, 17, 23–24, 26, 42–43, 45 | **17, 26, 45** (un-awaited `toHaveText`) | **Partial.** It found the 3 assertions the maintainers awaited, but not the focus wait (lines 14, 23, 42) behind the failure that actually reproduced |

## Combined with Immich (4 real cases)

| | Plain Playwright | antei |
|---|---|---|
| Reproduced the documented failure | A, B, C. Immich: once on the first run, never again | A, B, C, the same as plain. Immich: never |
| Reproduced something plain didn't | — | A's rare race, 2 of 200 (not significant) |
| Extra time per run | — | about 0–10% on tldraw, 3–4× on Immich (which makes many API calls) |
| False alarms | — | Immich: 3 extra tests failed under stress, cause not confirmed. tldraw: none beyond plain |
| Fixes confirmed on fresh runs | A, B, C | A, B, C |
| Found the cause from code | — | 0 of 4 fully, 1 partly (C) |

## Verdict

**antei shows no measurable additional value over plain reruns at reproducing real flaky failures.** In 4 real cases, antei's stress runs reproduced the documented failure as often as plain Playwright with retries off. The one thing plain missed, tldraw's rare race, showed up only 2 times in 200, which isn't significant.

What did matter was **how the runs were done**:
- **Retries off and enough repeats:** plain reruns reproduced every tldraw failure.
- **Worker count:** B failed either way, A's main flake and C's showed only with 1 worker, and Immich's showed only in parallel. Running both is what found them.
- **Telling failures apart:** in every case, other failures with different causes were mixed in with the documented one. C's 4-worker failures even survived the real fix.

Those are the parts of antei's workflow that held up: retries off, matched conditions, statistics on the before/after comparison, and (added after this evaluation) separating failure signatures. Stress mode didn't help on this sample.
