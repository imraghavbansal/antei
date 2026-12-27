# antei benchmark: real flaky tests that real teams fixed

Last run: 27 Dec 2026. Rerun it yourself with `sh bench/run.sh` (clones the repos' history, about 1 GB, and takes about 15 minutes).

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
| Removed `{ force: true }` | 4 | **4** |
| Removed a hard sleep (`waitForTimeout`) | 24 | **20** |
| Replaced `expect(await x.count())`-style checks with web-first assertions | 9 | **9** |
| Added a missing `await` in front of an action or assertion | 6 | **6**, and `antei fix` wrote the same line the maintainers wrote in all 6 |
| Switched to a better locator | 86 | 15 |
| Added some other wait or assertion | 237 | 26 |
| Changed test logic or test data | 327 | 4 |
| **All fixes** | **775** | **64 (8%)** |

Categories overlap (one fix can do several things), so the rows don't add up to the total.

**What this says:** on the kinds of flakiness that live in the test code (sleeps, `networkidle`, `force`, missing `await`, read-once assertions), antei points at the real line in almost every case. But **most real flaky-test fixes (about 4 in 10) change test logic or data** that a scanner can't judge: shared state between parallel tests, hydration timing, app-specific waits. Static scanning alone catches 8% of real fixes. That is the case for `race`, `replay` and `verify`: they find flakiness by running the test, not by reading it.

### Hand-checked, 14 cases

| # | Project, commit | What the maintainers changed | antei before the fix | Verdict |
|---|---|---|---|---|
| 1 | Gutenberg `19f84df69` | `waitForLoadState('networkidle')` → wait for the editor's blocks | flagged `networkidle` on both lines | ✅ found it |
| 2 | Cal.diy `ec383f6ee` | `waitForTimeout(3000)` + read localStorage once → `waitForFunction` | flagged the sleep | ✅ found it (did not flag the read-once `page.evaluate`) |
| 3 | Cal.diy `966d4b5cc` | removed `reload()` + `networkidle`, used a helper | flagged `networkidle` | ✅ found it. Note: the same commit *added* `networkidle` in another file, which antei would flag |
| 4 | Cal.diy `e073cbd5e` | `expect(await locator.count()).toEqual(0)` → `await expect(locator).toBeHidden()`; added `.first()` | flagged the read-once count | ✅ partly: missed the ambiguous locator that needed `.first()` |
| 5 | Cal.diy `54d98e73a` | `waitForTimeout(1000)` → wait for the title and tab state | flagged the sleep | ✅ found it (after a benchmark-driven fix, see below) |
| 6 | Element `b39d7266f` | added `await` to un-awaited calls | flagged them; `antei fix` produced the same lines | ✅ found and fixed it |
| 7 | Cal.diy `01a8f53ce` | `const n = await items.count(); expect(n).toBe(3)` → `expect.poll` | nothing | ❌ missed: antei only flags the inline `expect(await ...)` form |
| 8 | Cal.diy `31f40764d` | added `waitFor({ state: "visible" })` before a click | nothing | ❌ missed (Playwright's click already waits; the real cause is likely elsewhere) |
| 9 | Formbricks `58cf6e8ac` | clicks dropped before the page hydrates → click until the dialog shows; removed a `waitForTimeout(500)` | flagged the sleep | ✅ partly: found the sleep, missed the hydration cause in the other specs |
| 10 | WooCommerce `5ed53847d` | parallel tests created the same template → added locks | script counted a hit (a read-once `count()` that was only re-indented) | ⚠️ false hit: the real cause was shared state between tests |
| 11 | Element `d12a3738c` | wait for the room member list before going offline | unrelated findings | ❌ missed: app logic |
| 12 | Gutenberg `19da6bfcf` | drag target 1px off because of pixel rounding | nothing | ❌ missed: geometry |
| 13 | Element `c46cfda7f` | rewrote a broken `waitForRoom` helper | nothing (an earlier version wrongly flagged Element's class names here) | ❌ missed: helper logic |
| 14 | Documenso `56c550c9d` | refactor that deleted a login helper | script counted a hit (sleep inside the deleted helper) | ⚠️ false hit: not a flake fix to that line |

**Hand-checked score: antei pointed at the real cause in 7 of 14 cases (2 of them only partly), missed 5, and the automated script over-counted 2.** So the automated 8% above still over-counts a little.

### Speed

Scanning all 775 real spec files (335,833 lines): **1.7 s total, 2.2 ms per file**, no browser.

### Reproduction (not measured on these repos)

Re-running these exact old tests means booting each real app at that commit (database, seed data, services). That wasn't done here, so **reproduction and before/after pass rates on real projects are not measured yet**. The reproduction numbers antei has today come from planted bugs:

| Setup | Plain reruns | antei |
|---|---|---|
| Junban bench: 6 planted rare races ([details](https://github.com/nancy6547/junban#results)) | caught 2 of 6 in 3,000 runs (about 43 min) | caught 6 of 6, each by run 5 (2.1 min total) |
| Demo cart race | 0 failures in 20 runs | caught on run 4; repro failed 5/5 |
| Demo flaky API (fails ~30%) | 6/10 | 10/10 with `--replay` |

## What the benchmark changed in antei

Running this found five gaps, now fixed (0.2.0):

1. **Un-awaited web-first assertions and `locator.waitFor()`** weren't flagged. Missing-await fixes went from 1 of 6 caught to 6 of 6.
2. **New rule: read-once assertions** (`expect(await locator.count()).toBe(0)`, `isVisible()`, `textContent()`, ...). Caught 9 of 9 real fixes of this pattern.
3. **The "intentional sleep" check was too loose.** It skipped any sleep with a `toBeHidden()` within three lines, even when a click sat in between (case 5). Now a sleep counts as intentional only when the very next statement is the "should NOT happen" assertion.
4. **The receiver check was too strict** for read-once assertions (`avatarLocator`, `classicProducts`), so 3 real cases were missed.
5. **"Generated class name" was a false alarm on hand-written CSS.** It flagged Element's `.mx_RoomView_body` and Payload's `.upload__createNewToggler` (890 findings in Element alone, and some of the earlier "better locator" hits). Now only real build hashes count (`css-1x9f2a`, `sc-bdVaJa`, `Button_root__x7Yq2`). This lowered the overall score from 14% to 8%: those hits were luck, not diagnosis.

## Limits

- Commit messages decide what counts as a flaky fix. Some flaky fixes don't say "flaky", and a few commits that do are mostly refactors (case 14).
- "Hit" means a finding within one line of a changed line. The hand-checks show this over-counts.
- 60 commits per project at most, so big projects (Gutenberg, WooCommerce, Payload, Element, Cal.diy) are capped.
- Reproduction on real projects: not done yet (see above).
