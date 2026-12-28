const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { buildFirstLook, firstLookJson } = require("../dist/firstlook");

function repo() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "antei-fl-"));
  fs.writeFileSync(path.join(d, "playwright.config.ts"), "export default { retries: process.env.CI ? 2 : 0 };\n");
  fs.mkdirSync(path.join(d, "tests"));
  fs.writeFileSync(path.join(d, "tests", "a.spec.ts"), [
    'import { test, expect } from "@playwright/test";',
    'test("a", async ({ page }) => {',
    '  await page.goto("/");',
    '  page.click("#save");',
    '  await page.waitForTimeout(500);',
    '  expect(await page.locator("li").count()).toBe(3);',
    "});",
  ].join("\n"));
  fs.writeFileSync(path.join(d, "tests", "b.spec.ts"), 'import { test } from "@playwright/test";\ntest("b", async ({ page }) => { await page.waitForTimeout(100); });\n');
  return d;
}

test("first look leads with the highest-priority finding and shows its code", () => {
  const r = buildFirstLook(repo(), { name: "demo", now: new Date("2027-01-01") });
  assert.strictEqual(r.top[0].rule, "missing-await");
  assert.match(r.markdown, /# Flaky-test first look: demo/);
  assert.match(r.markdown, /### 1\. Action not awaited: `tests\/a\.spec\.ts:4`/);
  assert.match(r.markdown, /page\.click\("#save"\);/);
  assert.match(r.markdown, /Retries are on/);
  assert.match(r.markdown, /What it can't see/);
  assert.ok(r.top.length <= 5);
});

test("no offer section with offer: false, and a clean repo says what a scan can't see", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "antei-fl-"));
  fs.writeFileSync(path.join(d, "x.spec.ts"), 'import { test, expect } from "@playwright/test";\ntest("x", async ({ page }) => { await expect(page.getByRole("button")).toBeVisible(); });\n');
  const r = buildFirstLook(d, { offer: false });
  assert.strictEqual(r.findings, 0);
  assert.doesNotMatch(r.markdown, /If you want help/);
  assert.match(r.markdown, /No flake-prone patterns found/);
});

test("audit JSON has portable paths and explicitly limits static findings", () => {
  const d = repo();
  const result = firstLookJson(d, buildFirstLook(d));
  assert.strictEqual(result.schemaVersion, 1);
  assert.strictEqual(result.mode, "static-scan");
  assert.ok(result.findings > 0 && result.top.length > 0);
  assert.ok(result.top.every((f) => !path.isAbsolute(f.file) && !f.file.includes("\\")));
  assert.ok(result.limitations.some((s) => s.includes("No tests")));
});

test("audit --json emits parseable stdout without writing a default report", () => {
  const d = repo();
  const cli = path.resolve(__dirname, "../dist/cli.js");
  const run = require("child_process").spawnSync(process.execPath, [cli, "audit", d, "--json"], { cwd: d, encoding: "utf8" });
  assert.strictEqual(run.status, 0, run.stderr);
  assert.strictEqual(JSON.parse(run.stdout).schemaVersion, 1);
  assert.ok(!fs.existsSync(path.join(d, "antei-first-look.md")));
});
