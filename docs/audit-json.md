# Audit JSON output

Run `antei audit . --json` to print a JSON summary to stdout. Use
`antei audit . --json --out audit.json` to write it to a file instead.
The default Markdown behavior remains unchanged.

The object contains `schemaVersion` (currently 1), `mode`, `specs`,
`findings`, `top`, and `limitations`. Each top finding includes its rule,
root-relative file path, line, column, severity, fixability, and message.
`top` contains up to five selected findings, while `findings` is the total
count. The summary does not include source snippets.

This is a static scan. It does not run tests or establish that a test flakes.
Review findings in context before changing tests.

## Verify JSON output

`antei verify <spec> --repeat 20 --json` prints one JSON object to stdout (progress goes to stderr). It contains:

- `schemaVersion` (1), `label` and `conditions` (repeat, workers, stress, shadow, replay, retries)
- `totals`, with a pass rate and its 95% interval
- `tests`, one entry per test with the same numbers
- `failureSignatures`: distinct failures with counts
- `failureRateBelow95` when nothing failed

When a "before" run exists, the "after" run adds a `comparison` with:

- `verdict` (SUPPORTED, INCONCLUSIVE or REJECTED), `reason` and `pValue`
- both samples with their intervals
- `suggestRuns`, when the sample is too small
- `signaturesGone` and `signaturesNew`

Nothing is saved when no test ran: the command exits with code 2 and explains why on stderr.

