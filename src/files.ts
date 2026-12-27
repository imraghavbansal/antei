import * as fs from "fs";
import * as path from "path";

const SKIP = new Set(["node_modules", "dist", "build", "coverage", "playwright-report", "test-results", ".git"]);

/** A Playwright test, not a Jest/Vitest unit test that happens to share the naming. */
export function isPlaywrightSpec(file: string): boolean {
  let head = "";
  try { head = fs.readFileSync(file, "utf8").slice(0, 20000); } catch { return false; }
  if (/from\s+['"](vitest|@jest\/globals|jest|mocha|node:test|@testing-library\/[\w-]+)['"]/.test(head)) return false;
  return /@playwright\/test|playwright|\{\s*page\b[^}]*\}|\bpage\.(goto|locator|getBy|click|fill)\(/.test(head);
}

/** Every Playwright spec file under `dir`. */
export function findSpecs(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (SKIP.has(e.name) || e.name.startsWith(".")) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.(spec|test|e2e)\.(ts|tsx|js|mjs|cjs)$/.test(e.name) && isPlaywrightSpec(full)) out.push(full);
    }
  };
  if (fs.statSync(dir).isFile()) return [dir];
  walk(dir);
  return out.sort();
}

/** playwright.config.* in `dir` or its parents (up to 3 levels). */
export function findConfig(dir: string): string | null {
  let d = path.resolve(dir);
  for (let i = 0; i < 4; i++) {
    for (const ext of ["ts", "js", "mjs", "cjs"]) {
      const p = path.join(d, `playwright.config.${ext}`);
      if (fs.existsSync(p)) return p;
    }
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return null;
}

/** Every playwright.config.* inside `dir` (monorepos keep them in sub-packages). */
export function findConfigsWithin(dir: string, maxDepth = 5): string[] {
  const out: string[] = [];
  const walk = (d: string, depth: number) => {
    if (depth > maxDepth) return;
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (SKIP.has(e.name) || e.name.startsWith(".")) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (/^playwright\.config\.(ts|js|mjs|cjs)$/.test(e.name)) out.push(full);
    }
  };
  if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) walk(dir, 0);
  return out.sort();
}
