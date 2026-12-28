# Changelog

## 0.3.3 (not yet published)

First-run reliability and honest verdicts. No new detection rules.

**Clear errors instead of silent or misleading results**
- `verify` with a spec path that doesn't exist: exits 2 with `not found`. It used to print "0/0 runs passed" and save a useless "before" run.
- `verify` without `@playwright/test` installed: exits 2 with the install command.
- A bad `--project` or a config that fails to load: "Playwright stopped before running any test" plus Playwright's own error line, with no stack trace. Nothing is saved.
- No test ran: nothing is saved, so your next run still counts as the "before".
- `init` and `audit` in a folder with no specs say where to run. `audit` writes nothing and exits 2.
- `antei ci`:
  - Outside a git checkout, including when a parent folder has a broken `.git` (common on Windows home folders): exits 2 with git's own reason.
  - With git missing from `PATH`: says so.
  - With a base branch that doesn't exist: names the branch and suggests `--base main` or `fetch-depth: 0`.

**Verdicts**
- A comparison with too few runs is now INCONCLUSIVE, with a suggested `--repeat`, instead of REJECTED. For example, 3/6 → 3/6 used to say REJECTED.
- REJECTED now needs enough runs for a real fix to have shown up, or a clearly worse result (Fisher p < 0.05).

**Output**
- `verify --json`:
  - conditions, totals with 95% intervals, per-test results and failure signatures
  - with a "before" run: the verdict, p-value, `suggestRuns`, and which signatures disappeared or appeared
- `audit --json` (schema 1).
- `fix` suggestions for read-once checks now show the exact web-first assertion for that line, for example `await expect(page.locator("#status")).toHaveText("Loaded");`. They're suggestions only and never applied automatically.
- The HTML report states the real worker count instead of always saying "one worker".

**Packaging**
- `./package.json` is exported, so tools can read the installed version.
- The demo now imports `@nancys6549/antei/test`, the published name, instead of the old `antei/test`.

**Docs**
- README:
  - a 3-command quick start and a "first run doesn't work" table
  - the tagline no longer promises "nothing real happening" on staging
  - a new list of what shadow mode does not cover (non-browser requests, GraphQL, unusual endpoint names, server-side effects)
  - tests pin that documented shadow behaviour

## 0.3.2

- PR check annotations on changed lines; the verify hint uses the scoped package name; an experimental helper read-once rule (off by default).

## 0.3.1 and earlier

- See the git history.
