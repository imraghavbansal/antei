# antei compare in GitHub Actions

`examples/github-actions/antei-compare.yml` runs the Playwright specs a pull request **changed** twice, once on the base branch and once on the PR. Both sides use the same settings: 20 runs each, retries 0, 1 worker. The table goes to the job summary.

**What you get on the PR's job summary**
- Per test: base passes, head passes, and **improved / worse / no clear change**, with test time on each side.
- The verdict line with its sample size and chance level, and an INCONCLUSIVE result with a suggested `--repeat` when the runs are too few to tell.
- Failure signatures marked "gone on head", "new on head" and "on both sides".
- Every recorded run so far, folded under "All recorded runs".

**The fix confidence report**

The evidence artifact also contains `antei-report.html`. It's one self-contained page with, per test:
- the pass rate and its 95% range on both sides
- failure signatures gone, new, or on both sides
- test time, whether conditions matched, and a recommended next step

`--max-minutes 15` caps the runs. antei times 3 runs first and sizes the rest from timing only, never from pass or fail results, so the statistics stay valid. Fewer runs mean wider ranges, and the report says when runs were cut.

**Keeping results across runs**

`actions/cache` restores `.antei/history.jsonl` before comparison and saves it afterwards, including when the regression gate fails. Keys are scoped to the PR. GitHub also applies its own cache scope rules, so a fresh PR or a cache miss starts a new history. This does not combine history across all PRs. Cache entries can be evicted. The example also uploads the comparison and history as an artifact, subject to the repository's artifact retention settings. Use durable external storage if you need a permanent team-wide record.

**Blocking is opt-in**

The job only fails a PR when the repository variable `ANTEI_BLOCK_ON_REGRESSION` is `true`. Then it fails if any test is clearly worse on the PR. That's a one-sided Fisher test at p < 0.05, with the same matched conditions. "No clear change" never blocks.

**Try it locally first**

```
npx @nancys6549/antei compare origin/main tests/checkout.spec.ts --repeat 20 --record --md pr.md
```

It checks out `origin/main` into a temporary git worktree, so your files and uncommitted changes aren't touched. It links `node_modules` in from your checkout and removes the worktree afterwards, including after Ctrl+C.

**Limitations**
- It runs only specs that exist on both sides: new spec files are skipped, because there's nothing to compare them with. The example compares at most 5 changed specs.
- `node_modules` is shared between both sides. If the PR changes dependencies, the base side runs with the PR's packages.
- Both sides run on the same CI machine, one after the other. Load can change between them, and history doesn't record machine load or browser version.
- The cost is 2 × 20 runs per spec. Budget CI minutes accordingly, or lower `--repeat` (then expect more INCONCLUSIVE results).
- Test ids are file + title, so renaming a test makes it "missing on one side".
