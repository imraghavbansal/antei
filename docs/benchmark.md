# antei benchmark: real flaky tests that real teams fixed

> **Newer:** a fresh, pre-registered run on 4 more unseen repos with antei 0.4.9 frozen gives 25 of 26 pattern fixes flagged, and 39 of 512 (8%) of all flaky fixes. See [benchmark-fresh.md](benchmark-fresh.md).

Last run: 27 Dec 2026. Rerun it yourself with `sh bench/run.sh` (clones the repos' history, about 1 GB, and takes about 15 minutes).

## Scorecard

| Metric | What counts as success | Result | How measured |
|---|---|---|---|
| **Reproduction rate** | Original failure reproduced | **Real apps: 4 cases ([tldraw](real-app-tldraw.md), [Immich](real-app-immich.md)). antei's stress mode reproduced the documented failure as often as plain reruns with retries off, no significant difference.** Earlier: Planted bugs: 6/6 rare races by run 5 (plain reruns: 2/6 in 3,000 runs); demo race caught on run 4, repro failed 5/5 | Running old commits of real apps needs each app's full stack. A guide to run it on Documenso: [`bench/documenso-repro.md`](../bench/documenso-repro.md) |
| **Diagnosis accuracy** | Correct cause confirmed by a reviewer | **Held-out (unseen) repos: 38 of 44** real fixes whose cause was in the test code (86%), **38 of 263** (14%) of all real fixes. Tuning repos: 51 of 53 (96%) and 76 of 775 (10%). Hand-checked: **8 of 14** (2 only partly) | 349 + 124 real flaky-fix commits, maintainers' diff as the answer key; 14 checked by hand |
| **Time to diagnosis** | Minutes until correct diagnosis | Static scan: **2.2 ms per file**; a whole repo's tests in **0.3–1.2 s and at most 163 MB** (1,503 files in 7.3 s, including Node startup). Race hunt: **22 s** on the demo; **2.1 min** for 6 races vs about 43 min of plain reruns that found 2 | Wall-clock on a 2-core machine |
| **Fix verification** | Improvement holds on fresh runs | Demo: 0/10 → **10/10** under stress; flaky API: 6/10 → **10/10** with replay. `antei fix` wrote the maintainers' exact line **6 of 6** times | `antei verify` with retries off, `prove` receipts |
| **False positives** | Stable code incorrectly flagged | **0 of 30** wrong patterns in a random sample of today's findings (after fixing the 6 of 30 the first sample found); 15 of 15 for the stored read-once rule. One rule failed this check (hand-rolled Promise sleeps: about 2 of 15 real) and is **off by default** | Hand check of random findings across the 11 projects |
| **Cost** | CI minutes and developer time | Scan and ESLint: free, about a second per repo. `verify`: N× one test's runtime (demo: 10 runs in 15 s, 28 s under stress). `race`: about 5–30 runs per test (demo: 22 s). AI fix on the demo: 31 test runs (was 40 before selection stopped at the first failure), 1.1 min, about 1,700 tokens | Counted from the runs each command makes |

What this says: antei is reliable at the patterns it looks for (no wrong patterns in 30), fast, and its fixes hold. Reading code alone, it finds the cause of 10% of real flaky-test fixes, and of 8 in 14 hand-checked cases. Whether `race`, `replay` and `verify` catch the rest on real apps hasn't been measured yet: that's the open gap.

## The question

When a team fixes a flaky Playwright test, would antei have pointed at the problem *before* they spent time finding it?

## How it works

1. Eleven open-source projects that use Playwright: Gutenberg, WooCommerce, Cal.diy (Cal.com's open-source repo), Documenso, n8n, Twenty, Formbricks, Immich, Novu, Payload and Element.
2. Every commit since January 2023 whose message mentions "flaky" (or "flake", "deflake") and that changed a Playwright spec, up to 60 per project. That gives **349 commits and 775 spec-file changes**. Maintainers said these tests were flaky, and their diff is the answer key.
3. For each spec, antei scans the file **as it was before the fix**. A "hit" means an antei finding sits on (or right next to) a line the maintainers changed.
4. 14 of those cases were checked by hand (table below), because "a finding near the changed line" is not always "antei found the real cause".

## Results

### Automated, all 775 spec changes

| What the maintainers' fix did | Fixes | antei flagged the changed line |
|---|---:|---:|
| Removed `waitForLoadState('networkidle')` | 8 | **8** |
| Removed `{ force: true }` from a click | 3 | **3** (a 4th "force" removal was an API cleanup flag in a deleted file, not a click) |
| Removed a hard sleep (`waitForTimeout`) | 21 | **19** (3 more rows were `test.setTimeout`, a timeout setting my scoring script wrongly counted as a sleep; fixed) |
| Replaced a read-once check with a retrying one: `expect(await x.count())` (9), or a value read into a variable first and then asserted (6) | 15 | **15** |
| Added a missing `await` in front of an action or assertion | 6 | **6**, and `antei fix` wrote the same line the maintainers wrote in all 6 |
| Switched to a better locator | 86 | 15 |
| Added some other wait or assertion | 237 | 35 |
| Changed test logic or test data | 327 | 7 |
| **All fixes** | **775** | **76 (10%)** |

Categories overlap (one fix can do several things), so the rows don't add up to the total.

**What this says:** on the kinds of flakiness that live in the test code (sleeps, `networkidle`, `force`, missing `await`, read-once assertions), antei points at the real line in almost every case. But **most real flaky-test fixes (about 4 in 10) change test logic or data** that a scanner can't judge: shared state between parallel tests, hydration timing, app-specific waits. Static scanning alone catches 10% of real fixes. That is the case for `race`, `replay` and `verify`: they find flakiness by running the test, not by reading it.

### Hand-checked, 14 cases

| # | Project, commit | What the maintainers changed | antei before the fix | Verdict |
|---|---|---|---|---|
| 1 | Gutenberg `19f84df69` | `waitForLoadState('networkidle')` → wait for the editor's blocks | flagged `networkidle` on both lines | ✅ found it |
| 2 | Cal.diy `ec383f6ee` | `waitForTimeout(3000)` + read localStorage once → `waitForFunction` | flagged the sleep and the read-once `page.evaluate` | ✅ found it |
| 3 | Cal.diy `966d4b5cc` | removed `reload()` + `networkidle`, used a helper | flagged `networkidle` | ✅ found it. Note: the same commit *added* `networkidle` in another file, which antei would flag |
| 4 | Cal.diy `e073cbd5e` | `expect(await locator.count()).toEqual(0)` → `await expect(locator).toBeHidden()`; added `.first()` | flagged the read-once count | ✅ partly: missed the ambiguous locator that needed `.first()` |
| 5 | Cal.diy `54d98e73a` | `waitForTimeout(1000)` → wait for the title and tab state | flagged the sleep | ✅ found it (after a benchmark-driven fix, see below) |
| 6 | Element `b39d7266f` | added `await` to un-awaited calls | flagged them; `antei fix` produced the same lines | ✅ found and fixed it |
| 7 | Cal.diy `01a8f53ce` | `const n = await items.count(); expect(n).toBe(3)` → `expect.poll` | flagged all four stored read-once counts | ✅ found it (after a benchmark-driven fix, see below) |
| 8 | Cal.diy `31f40764d` | added `waitFor({ state: "visible" })` before a click | nothing | ❌ missed (Playwright's click already waits; the real cause is likely elsewhere) |
| 9 | Formbricks `58cf6e8ac` | clicks dropped before the page hydrates → click until the dialog shows; removed a `waitForTimeout(500)` | flagged the sleep | ✅ partly: found the sleep, missed the hydration cause in the other specs |
| 10 | WooCommerce `5ed53847d` | parallel tests created the same template → added locks | script counted a hit (a read-once `count()` that was only re-indented) | ⚠️ false hit: the real cause was shared state between tests |
| 11 | Element `d12a3738c` | wait for the room member list before going offline | unrelated findings | ❌ missed: app logic |
| 12 | Gutenberg `19da6bfcf` | drag target 1px off because of pixel rounding | nothing | ❌ missed: geometry |
| 13 | Element `c46cfda7f` | rewrote a broken `waitForRoom` helper | nothing (an earlier version wrongly flagged Element's class names here) | ❌ missed: helper logic |
| 14 | Documenso `56c550c9d` | refactor that deleted a login helper | script counted a hit (sleep inside the deleted helper) | ⚠️ false hit: not a flake fix to that line |

**Hand-checked score: antei pointed at the real cause in 8 of 14 cases (2 of them only partly), missed 4, and the automated script over-counted 2.** So the automated 10% above still over-counts a little.

### Speed

Scanning all 775 real spec files (335,833 lines): **1.7 s total, 2.2 ms per file on average**, no browser. Per file over the 1,038 tuning and held-out specs: **median 1.5 ms, p95 8.5 ms, slowest 73 ms**. A whole repo's current tests, including Node startup and finding the files: **0.34–1.15 s and 114–163 MB** per project (1,503 files in 7.3 s).

### Reproduction (not measured on these repos)

Re-running these exact old tests means booting each real app at that commit (database, seed data, services). That wasn't done here, so **reproduction and before/after pass rates on real projects are not measured yet**. The reproduction numbers antei has today come from planted bugs:

| Setup | Plain reruns | antei |
|---|---|---|
| Junban bench: 6 planted rare races ([details](https://github.com/nancy6547/junban#results)) | caught 2 of 6 in 3,000 runs (about 43 min) | caught 6 of 6, each by run 5 (2.1 min total) |
| Demo cart race | 0 failures in 20 runs | caught on run 4; repro failed 5/5 |
| Demo flaky API (fails ~30%) | 6/10 | 10/10 with `--replay` |

## What the benchmark changed in antei

Running this found seven gaps, now fixed (0.2.0 to 0.2.2):

1. **Un-awaited web-first assertions and `locator.waitFor()`** weren't flagged. Missing-await fixes went from 1 of 6 caught to 6 of 6.
2. **New rule: read-once assertions** (`expect(await locator.count()).toBe(0)`, `isVisible()`, `textContent()`, ...). Caught 9 of 9 real fixes of this pattern.
3. **The "intentional sleep" check was too loose.** It skipped any sleep with a `toBeHidden()` within three lines, even when a click sat in between (case 5). Now a sleep counts as intentional only when the very next statement is the "should NOT happen" assertion.
4. **The receiver check was too strict** for read-once assertions (`avatarLocator`, `classicProducts`), so 3 real cases were missed.
5. **"Generated class name" was a false alarm on hand-written CSS.** It flagged Element's `.mx_RoomView_body` and Payload's `.upload__createNewToggler` (890 findings in Element alone, and some of the earlier "better locator" hits). Now only real build hashes count (`css-1x9f2a`, `sc-bdVaJa`, `Button_root__x7Yq2`). This lowered the overall score from 14% to 8%: those hits were luck, not diagnosis.
6. **Two more false alarms, found by hand-checking 30 random findings in today's code** (6 of 30 were wrong): `force: true` inside an API call's options (`request.delete(url, { data: { force: true } })`, used by WooCommerce and Gutenberg to force-delete test data) was flagged as a forced click, and `expect(await prisma.invite.count({...}))` was flagged as a read-once page check. Now only an action's own `force` option counts, and `count()` with arguments (a database or API client) is skipped. A fresh sample of 30 after the fix: **30 of 30 were the pattern claimed**, 2 of them deliberate uses with a comment explaining why.
7. **A value read into a variable and then asserted** (`const n = await items.count(); expect(n).toBe(3)`, or `page.evaluate(...)` read once) wasn't flagged (case 7). Now it is, including when the stale value is asserted inside a `toPass()` retry block, which never re-reads it: Payload has that bug in 3 places today. Caught 6 of 6 real fixes of this pattern. Negative checks (`.not.`) and `fetch` calls made through the page are left alone. A sample of 15 new findings checked by hand: all 15 were the pattern claimed.

## Held-out result (repos antei was never tuned on)

The 11 projects above were used to improve the rules, so their numbers are optimistic. Five other projects were kept unopened: **Supabase, Appsmith, Grafana, Mattermost and Directus**. The scanner was frozen first (antei 0.3.0, `dist/scan.js` sha256 starting `e511d724`), then scored once.

| Same method, same categories | Tuning repos (11) | **Held-out repos (5), frozen 0.3.0** |
|---|---:|---:|
| Flaky-fix commits that changed a Playwright spec | 349 | 124 (Directus had none; Appsmith's tests are mostly Cypress, so 1) |
| Spec changes | 775 | 263 |
| Fixes whose cause was in the test code, flagged | 51 of 53 (96%) | **38 of 44 (86%)** |
| · removed `networkidle` | 8 of 8 | 9 of 9 |
| · removed `force: true` from a click | 3 of 3 | 10 of 11 |
| · removed a hard sleep | 19 of 21 | 10 of 13 |
| · replaced a read-once check | 15 of 15 | 4 of 4 |
| · added a missing `await` (antei fix wrote the same line) | 6 of 6 | 5 of 7 |
| All flaky-test fixes, flagged | 76 of 775 (10%) | **38 of 263 (14%)** |

**The held-out test-code number is 10 points lower: 86% is the figure to expect on new code.** The overall number is higher on held-out (14% vs 10%) because those repos had more fixes of the kinds antei looks for.

### What it missed on held-out code (published as counterexamples)

- **Hand-rolled sleeps** (`await new Promise((r) => setTimeout(r, 2000))`, Mattermost, 3 fixes): antei only knew `waitForTimeout`.
- **An un-awaited `page.close()`** (Grafana): `close` wasn't in antei's list of actions.
- **An un-awaited page-object method** (`editPage.setVisualization(...)`, Grafana): code alone can't show that a helper is async. Still missed.
- **One forced click** (Grafana) antei didn't flag.

### After seeing those misses (0.3.1), so no longer held out

- **Un-awaited `close()` on a page or context: added.** No false positives in today's code across the 11 projects.
- **Hand-rolled Promise sleeps: tried, failed evaluation, kept experimental and off by default** (`--experimental`). It catches all 3 Mattermost fixes, but in a hand-checked sample of 15 such sleeps in today's code only about 2 were real "wait for the page" sleeps. The rest were polling loops, gaps between created records, delays inside mocked API handlers, rate-limit waits and "should NOT happen" checks. Shipping it on would mostly add noise.
- Re-scored after these changes: 39 of 44 by default, 42 of 44 with `--experimental`. **These are not held-out results anymore**, because the rules changed after looking at these cases. The tuning set stayed at 51 of 53, so nothing regressed.
- A new held-out set is needed for the next honest number.

### Frozen files

- [`benchmark-frozen-0.2.2.json`](benchmark-frozen-0.2.2.json): per-case results on the 775 tuning cases, with a sha256 of the rows. Every later version is compared on exactly these cases.

## Limits

- Commit messages decide what counts as a flaky fix. Some flaky fixes don't say "flaky", and a few commits that do are mostly refactors (case 14).
- "Hit" means a finding within one line of a changed line. The hand-checks show this over-counts.
- 60 commits per project at most, so big projects (Gutenberg, WooCommerce, Payload, Element, Cal.diy) are capped.
- Reproduction on real projects: not done yet (see above).

## Real-app test (Immich)

On Immich's own web suite, antei's stress mode **did not reproduce** a real intermittent failure any better than plain reruns: 1 of that test's 5 parallel runs either way, at 3–4× the run time, and stress made 3 other tests fail repeatedly without a confirmed cause. Full method and every attempt: [real-app-immich.md](real-app-immich.md).

## Real-app test (tldraw, 3 fresh cases)

antei's stress runs reproduced each documented failure as often as plain Playwright with retries off (Fisher p = 0.22–0.62). The scan found the cause fully in 0 of 3 and partly in 1. The maintainers' fixes held on fresh runs (0 failures in 100–200 runs per condition). Full scorecard: [real-app-tldraw.md](real-app-tldraw.md).

## Experimental: helpers that read the page once

`expect(await getState(page)).toMatchObject(...)`: a test helper reads the page once and a non-retrying matcher compares it. This was the cause of the rare race in tldraw case A that the default scan missed.

- **Recall (development data):** on tldraw case A it now flags line 63, the line the maintainers fixed.
- **Fresh repos never used for tuning** (AFFiNE, Rocket.Chat, NocoDB, 28 Dec 2026): 306 findings, all in AFFiNE, and 189 of them are snapshot captures (`toMatchSnapshot`). A sample of the rest matched the pattern as described (e.g. `expect(await getSelectedBoundCount(page)).toBe(0)` after a click), but whether each one is flaky depends on the app.
- **Decision:** too noisy for default. It stays behind `--experimental` until a team confirms it finds flakes they care about.

