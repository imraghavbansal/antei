# Fresh benchmark v1: written 2027-01-01T09:37Z, before any data was collected

**Question:** on Playwright flaky-test fixes from repositories antei has never seen, does antei's static scan flag the line the maintainer changed?

**Frozen scanner:** @nancys6549/antei 0.4.9 (GitHub b6679af), npm package dist/scan.js sha256 prefix 063d512cdd9ea352 (installed from the npm registry). No rule changes while or after this set is evaluated. A later fix becomes a new version, measured on a new set.

**Repositories:** excluded are all 16 repos already used (dev: bench/data, held-out: bench/heldout). Candidates are picked for having a Playwright e2e suite, not for known flakiness: toeverything/AFFiNE, TryGhost/Ghost, strapi/strapi, nocodb/nocodb, RocketChat/Rocket.Chat, hoppscotch/hoppscotch, outline/outline, makeplane/plane, excalidraw/excalidraw, medusajs/medusa, microsoft/vscode.

**Cases:** commits since 2023-01-01 whose message matches "flak" (case-insensitive) and that change a Playwright spec. This is the same collector as the held-out set, up to 60 commits per repo. Repos with no such commits are reported as 0, not dropped.

**Scoring:** the same code-level script as the published held-out number (bench/codelevel.js). For each fix type (removed hard sleep, removed networkidle, removed force click, read-once inline or stored replaced by a retrying assertion, added await), it asks whether antei had a finding on a line the fix changed.

**Deduplication:** the same finding reached through several commits counts once (repo + file + 4 lines of code).

**Reported as is:** hits, misses, fix types found, per-repo counts, and the cases where the fix was something antei doesn't look for (these are listed, not counted as misses of a rule).

**What this does not measure:** whether untouched findings are real (see the evalset README), runtime reproduction, or developer agreement.

---

# Results (run 1 Jan 2027, once, with the frozen scanner above)

**Repositories:** 10 candidates.
- 5 had flaky-fix commits that changed Playwright specs: Rocket.Chat (60, capped), Ghost (60, capped), AFFiNE (32), Strapi (17), NocoDB (14).
- 5 had none: Excalidraw, Hoppscotch, Outline, Plane, Medusa. They're reported as 0, not dropped.

**Cases:** 183 commits, 519 spec changes. Removing duplicates (the same diff to the same file reached through several commits) took out 7, leaving **512 spec changes in 180 commits**.

## Headline: fixes whose cause is a pattern antei looks for

| Fix type | Changed line flagged |
|---|---|
| removed `networkidle` | 4 of 4 |
| removed hard sleep | 8 of 9 |
| read-once value replaced by a retrying assertion (inline) | 6 of 6 |
| read-once value replaced by a retrying assertion (stored) | 3 of 3 |
| added a missing `await` (antei's auto-fix produces the same line) | 4 of 4 |
| removed `force: true` on a click | 0 cases |
| **Total** | **25 of 26** |

- Per repo: AFFiNE 11/11, Strapi 6/7, Rocket.Chat 4/4, Ghost 4/4.
- The one miss is a Strapi hard sleep in `media-library-upload.spec.ts` (commit ef5133107, a test-suite migration).
- **Caveat:** the collector matches "flak" anywhere in the commit message, as the held-out set did. 9 of the 26 cases come from commits whose title is not a flaky fix: release merges (Strapi 82460d7ac, 906f82d71, ee56af7ae), a test migration (Strapi ef5133107), a Playwright bump (AFFiNE a4e2242b8), and a feature commit (AFFiNE 9c55edeb6). Counting only commits whose title says it fixes flakiness gives **17 of 17**.

## All spec changes, including fixes antei can't see

antei flagged a changed line in **39 of 512 (8%)**. Most fixes here are logic or data changes (268), new waits or assertions without a removed anti-pattern (122), retries, skips or mocks. A static scan isn't expected to find those. For comparison, the held-out set with the same scanner gives 39 of 263 (15%).

## Same scanner on the earlier held-out set (post-tuning, not fresh)

With 0.4.9, the held-out set scores 39/44 (the frozen 0.3.0 result stays 38/44, published separately). Those repos had been inspected, so this is development data now.

## What this does and doesn't show

- It shows: when a Playwright flaky fix removes a pattern antei looks for, antei had already flagged that line, on 4 repos it had never seen.
- It doesn't show:
  - that antei finds the cause of most flaky tests (8% of all fixes)
  - that findings the maintainers didn't touch are real or false (see the evalset README)
  - anything about running tests. Runtime comparisons against plain reruns are in docs/real-app-tldraw.md: no measurable edge on 4 real cases.
- The sample is small: 26 pattern fixes. One more miss would move the rate by about 4 points.

**Reproduce**
```
npm i @nancys6549/antei@0.4.9
python3 collect_fresh.py <owner/repo> 60       # for each repo, on a clone with history since 2023
BENCH_DIR=fresh-dedup node score_any.js node_modules/@nancys6549/antei
node codelevel.js node_modules/@nancys6549/antei fresh-dedup rows.json
node codelevel-detail.js node_modules/@nancys6549/antei fresh-dedup
```
