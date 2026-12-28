# antei starter

A 2-minute check that antei works on your machine. No server, no network, one flaky test.

```
npm install
npx playwright install chromium
npx antei audit                                          # code only: finds the sleep and the read-once check
npx antei verify tests/status.spec.ts --repeat 20        # retries off: it fails some of the runs ("before")
```

Then apply the fix `antei fix tests/` suggests: replace the two lines after `setContent` with

```ts
await expect(page.locator("#status")).toHaveText("Ready");
```

and run the same `verify` command again. You should get SUPPORTED. If the "before" run happened to fail only rarely, the verdict is INCONCLUSIVE: rerun both with `--repeat 30`.

Keep a record across changes (local only, `.antei/history.jsonl`):

```
npx antei verify tests/status.spec.ts --repeat 20 --record      # before the fix
npx antei verify tests/status.spec.ts --repeat 20 --record      # after the fix
npx antei history                                                # both runs, the verdict, recurring failures
```

