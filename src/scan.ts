/**
 * Static scan: finds flake-prone patterns in Playwright specs without launching
 * a browser. Pure TypeScript AST, so it is fast and has no false hits from
 * comments or strings.
 */
import * as fs from "fs";
import * as ts from "typescript";

export type Rule = "hard-sleep" | "brittle-locator" | "missing-await" | "networkidle" | "retries-mask" | "force-click" | "non-retrying-assert";

export type Finding = {
  rule: Rule;
  file: string;
  line: number;
  column: number;
  message: string;
  snippet: string;
  /** a safe automatic fix exists (applied only by `antei fix --apply`) */
  fixable: boolean;
  severity: "high" | "medium" | "low";
  /** for hard-sleep: a sleep that guards a "should NOT happen" check is left alone */
  intentional?: boolean;
  start: number;
  end: number;
};

export const RULES: Record<Rule, { severity: Finding["severity"]; title: string; why: string }> = {
  "hard-sleep": {
    severity: "high",
    title: "Hard-coded sleep",
    why: "waitForTimeout waits a fixed time: too short on a slow CI runner (flaky), too long everywhere else (slow). Wait for the thing you need instead.",
  },
  "non-retrying-assert": {
    severity: "high",
    title: "Assertion reads the page once",
    why: "expect(await locator.count()) or expect(await locator.isVisible()) checks a value at one instant and never retries, so it fails whenever the page is a moment slow. Web-first assertions like await expect(locator).toHaveCount(0) keep checking until the timeout.",
  },
  "missing-await": {
    severity: "high",
    title: "Action not awaited",
    why: "A Playwright action without await runs in the background; the next line can run before it finishes, and its error is lost.",
  },
  "brittle-locator": {
    severity: "medium",
    title: "Brittle locator",
    why: "nth-child, XPath, long CSS chains and generated class names break when the layout or build changes. Prefer getByRole / getByLabel / getByTestId.",
  },
  networkidle: {
    severity: "medium",
    title: "networkidle wait",
    why: "Playwright discourages 'networkidle': analytics, polling and websockets keep the network busy, so it is slow or never settles.",
  },
  "force-click": {
    severity: "low",
    title: "force: true",
    why: "force skips Playwright's actionability checks, so the test can click a covered or disabled element a real user couldn't.",
  },
  "retries-mask": {
    severity: "medium",
    title: "Retries hide flakes",
    why: "retries > 0 makes a test that fails 1 in 3 runs look green. Keep retries for CI stability if you must, but measure with retries: 0.",
  },
};

/** reading these once and asserting on the value doesn't retry; each has a web-first equivalent */
const ONE_SHOT: Record<string, string> = {
  count: "toHaveCount(n)", textContent: "toHaveText(...) / toContainText(...)", innerText: "toHaveText(...)", allTextContents: "toHaveText([...])",
  isVisible: "toBeVisible() / toBeHidden()", isHidden: "toBeHidden()", isChecked: "toBeChecked()", isEnabled: "toBeEnabled()",
  isDisabled: "toBeDisabled()", isEditable: "toBeEditable()", getAttribute: "toHaveAttribute(name, value)", inputValue: "toHaveValue(...)",
  url: "toHaveURL(...)", title: "toHaveTitle(...)", innerHTML: "toContainText(...)",
};
const ACTIONS = new Set([
  "click", "dblclick", "fill", "type", "press", "check", "uncheck", "selectOption", "hover", "tap", "focus",
  "goto", "reload", "goBack", "goForward", "setInputFiles", "dragTo", "waitForSelector", "waitForURL",
  "waitForLoadState", "waitForResponse", "waitForRequest", "screenshot", "pressSequentially", "clear", "waitFor",
  "scrollIntoViewIfNeeded", "blur", "dispatchEvent", "selectText", "close",
]);
/** web-first assertions are async: without await they never wait and their failure is lost */
const ASYNC_MATCHERS = new Set([
  "toBeVisible", "toBeHidden", "toBeEnabled", "toBeDisabled", "toBeChecked", "toBeEditable", "toBeEmpty", "toBeFocused",
  "toBeAttached", "toBeInViewport", "toHaveText", "toContainText", "toHaveValue", "toHaveValues", "toHaveAttribute",
  "toHaveClass", "toHaveCount", "toHaveCSS", "toHaveId", "toHaveURL", "toHaveTitle", "toHaveScreenshot", "toPass",
  "toHaveAccessibleName", "toHaveAccessibleDescription", "toHaveRole", "toHaveJSProperty",
]);
const LOCATOR_FNS = new Set(["locator", "$", "$$", "$eval", "$$eval", "waitForSelector", "click", "fill", "hover", "check"]);
const NEGATIVE = [".toBeHidden(", ".not.", ".toBeLessThan", ".toHaveCount(0)", ".toHaveLength(0)", ".toBeFalsy(", ".toBeNull(", ".toBeDisabled("];

function lineCol(sf: ts.SourceFile, pos: number) {
  const lc = sf.getLineAndCharacterOfPosition(pos);
  return { line: lc.line + 1, column: lc.character + 1 };
}

function statementOf(node: ts.Node): ts.Statement | undefined {
  let n: ts.Node | undefined = node;
  while (n && !ts.isExpressionStatement(n) && !ts.isVariableStatement(n) && !ts.isReturnStatement(n)) n = n.parent;
  return n as ts.Statement | undefined;
}

function codeAfter(stmt: ts.Statement, sf: ts.SourceFile, count = 3): string {
  const parent = stmt.parent;
  if (!ts.isBlock(parent) && !ts.isSourceFile(parent)) return "";
  const i = parent.statements.indexOf(stmt);
  return parent.statements.slice(i + 1, i + 1 + count).map((s) => s.getText(sf)).join("\n");
}

/** Why a selector string is brittle, or null if it looks fine. */
export function brittleReason(sel: string): string | null {
  const s = sel.trim();
  if (/^(xpath=|\/\/|\(\/\/)/.test(s)) return "XPath selector";
  if (/:nth-(child|of-type)\(/.test(s)) return "nth-child position";
  if (/>>\s*nth=\d/.test(s)) return "nth= position";
  // build-generated hashes (css-1x9f2a, sc-bdVaJa, jsx-3492, Button_root__x7Yq2) change on every build.
  // Hand-written naming like .mx_RoomView_body or .btn_primary is stable, so it isn't flagged.
  const lib = [...s.matchAll(/\.(css|sc|jsx|emotion|styled)-([a-zA-Z0-9]{4,})(?![\w-])/g)]
    .some((m) => /\d/.test(m[2]) || (m[1] === "sc" && /[a-z]/.test(m[2]) && /[A-Z]/.test(m[2])));
  const cssModule = [...s.matchAll(/\.[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9]+__([a-zA-Z0-9_-]{5})(?![\w-])/g)].some((m) => /\d/.test(m[1]));
  if (lib || cssModule) return "generated class name";
  if (/^(role|text|data-testid|internal:|id=|label=|placeholder=)/.test(s)) return null;
  // ignore quoted text and (...) arguments like :has-text("Connect Apple"), then judge each comma-separated selector
  const bare = s.replace(/"[^"]*"|'[^']*'/g, '""').replace(/\([^()]*\)/g, "()");
  if (!/[.#\[>:]|^[a-z]+(\s|$)/i.test(bare)) return null; // plain words, not CSS
  const levels = Math.max(...bare.split(",").map((part) => part.trim().split(/\s*>\s*|\s+/).filter(Boolean).length));
  if (levels >= 4) return `long CSS chain (${levels} levels)`;
  return null;
}

function isAwaitedOrReturned(node: ts.Node): boolean {
  let n: ts.Node = node;
  // walk up through chained calls/props/parens to the outermost expression
  while (n.parent && (ts.isPropertyAccessExpression(n.parent) || ts.isCallExpression(n.parent) || ts.isParenthesizedExpression(n.parent))) {
    if (ts.isCallExpression(n.parent) && n.parent.expression !== n) break; // we are an argument
    n = n.parent;
  }
  let p = n.parent;
  // a ? b : c, (x as T), x!: keep walking to where the value goes
  while (p && (ts.isConditionalExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p) || ts.isParenthesizedExpression(p))) p = p.parent;
  if (!p) return false;
  if (ts.isAwaitExpression(p) || ts.isReturnStatement(p) || ts.isArrowFunction(p)) return true;
  if (ts.isVariableDeclaration(p) || ts.isBinaryExpression(p) || ts.isArrayLiteralExpression(p) || ts.isCallExpression(p)) return true; // stored/passed: Promise.all etc.
  if (ts.isPropertyAccessExpression(p)) return true; // .then(...)
  return false;
}

function insideAsync(node: ts.Node): boolean {
  let n: ts.Node | undefined = node.parent;
  while (n) {
    if (ts.isFunctionLike(n)) return !!(ts.getCombinedModifierFlags(n as ts.Declaration) & ts.ModifierFlags.Async);
    n = n.parent;
  }
  return false;
}

/** Inside a callback that Playwright re-runs until it passes: expect.poll(fn), expect(fn).toPass(), waitForFunction(fn). */
function insideRetryCallback(node: ts.Node): boolean {
  let n: ts.Node | undefined = node.parent;
  while (n) {
    if ((ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && n.parent && ts.isCallExpression(n.parent)) {
      const call = n.parent;
      const callee = call.expression.getText();
      if (/(^|\.)(poll|waitForFunction|toPass)$/.test(callee) || /^expect(\.soft)?$/.test(callee)) return true;
      // expect(fn).toPass(): the callback is expect's argument and .toPass() wraps it
      if (call.parent && ts.isPropertyAccessExpression(call.parent) && call.parent.name.text === "toPass") return true;
    }
    n = n.parent;
  }
  return false;
}

function looksLikePlaywrightReceiver(text: string): boolean {
  return /\b(page|frame|locator|el|element|button|input|link|row|dialog|popup|newPage|context)\w*\b/i.test(text) ||
    /\.(locator|getBy\w+|first|last|nth|filter)\(/.test(text);
}

/** Rules that failed evaluation stay off unless asked for (ANTEI_EXPERIMENTAL=1 or --experimental). */
export const experimentalEnabled = () => process.env.ANTEI_EXPERIMENTAL === "1";

export function scanSource(code: string, file = "spec.ts"): Finding[] {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const out: Finding[] = [];
  const add = (rule: Rule, node: ts.Node, message: string, extra: Partial<Finding> = {}) => {
    const start = node.getStart(sf);
    out.push({
      rule, file, ...lineCol(sf, start), message, snippet: node.getText(sf).split("\n")[0].slice(0, 120),
      fixable: false, severity: RULES[rule].severity, start, end: node.getEnd(), ...extra,
    });
  };

  // const n = await items.count(); expect(n).toBe(3): read once into a variable, then asserted
  const storedReadOnce = (stmt: ts.VariableStatement) => {
    for (const d of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(d.name) || !d.initializer || !ts.isAwaitExpression(d.initializer)) continue;
      const call = d.initializer.expression;
      if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) continue;
      const read = call.expression.name.text;
      const on = call.expression.expression.getText(sf);
      const noArg = new Set(["count", "textContent", "innerText", "allTextContents", "innerHTML", "inputValue", "url", "title"]);
      const isPage = /(^|\.)(page|frame|\w*Page|\w*Frame)$/i.test(on);
      const ok = read === "evaluate" ? isPage && !/\bfetch\s*\(|\brequest\b/.test(call.arguments.map((a) => a.getText(sf)).join(" "))
        : ONE_SHOT[read] && (!noArg.has(read) || call.arguments.length === 0) &&
          (read === "url" || read === "title" ? isPage : !/\b(prisma|db|database|knex|sql|repo|repository|model|client|api|request|response|res|data|json|body|JSON|Object|Math|Array)\b/i.test(on.split(".")[0]));
      if (!ok) continue;
      // read inside expect(...).toPass() / expect.poll(): the whole block re-runs, so the read is fresh each attempt
      if (insideRetryCallback(stmt)) continue;
      const name = d.name.text;
      const parent = stmt.parent;
      if (!ts.isBlock(parent) && !ts.isSourceFile(parent)) continue;
      const i = parent.statements.indexOf(stmt);
      const used = new RegExp(`\\b${name}\\b`);
      // the first statement that uses the value asserts on it, even inside a callback or a toPass() block
      const asserted = new RegExp(`\\bexpect(\\.soft)?\\(\\s*${name}\\s*[),.]`);
      for (const next of parent.statements.slice(i + 1, i + 4)) {
        const t = next.getText(sf);
        if (!used.test(t)) continue;
        if (asserted.test(t) && !/\.not\./.test(t)) {
          const hint = read === "evaluate" ? "await page.waitForFunction(...) or await expect.poll(() => page.evaluate(...))"
            : read === "url" || read === "title" ? `await expect(page).${ONE_SHOT[read]}` : `await expect(locator).${ONE_SHOT[read]} or await expect.poll(...)`;
          add("non-retrying-assert", stmt, `${name} = await ${on.split("\n")[0].slice(0, 40)}.${read}() is read once, then asserted; use ${hint}`);
        }
        break; // only the first use counts
      }
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isVariableStatement(node)) storedReadOnce(node);
    // a hand-rolled sleep: new Promise((r) => setTimeout(r, 2000)) is waitForTimeout under another name
    // EXPERIMENTAL (off by default): on today's code in 11 projects, only about 2 of 15 sampled hand-rolled
    // sleeps were real "wait for the page" sleeps; most were polling loops, timestamp gaps or mocked delays.
    if (experimentalEnabled() && ts.isNewExpression(node) && node.expression.getText(sf) === "Promise" && node.arguments?.length === 1) {
      const fn = node.arguments[0];
      if ((ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && fn.parameters.length >= 1) {
        const resolve = fn.parameters[0].name.getText(sf);
        const body = fn.body.getText(sf);
        const m = body.match(new RegExp(`^\\{?\\s*(?:return\\s+)?setTimeout\\s*\\(\\s*${resolve}\\s*,\\s*([^)]+)\\)\\s*;?\\s*\\}?$`));
        if (m) {
          const stmt = statementOf(node);
          const after = stmt ? codeAfter(stmt, sf, 1) : "";
          // a delay computed from the clock (msLeftInBucket + 100) waits for time itself, like a rate-limit window
          const computed = !/^[\d_]+$/.test(m[1].trim());
          // inside a page.route() handler, a sleep delays a mocked response on purpose (simulated slow network)
          let inRoute = /\broute\.(continue|fulfill|abort|fallback)\s*\(/.test(after);
          for (let p: ts.Node | undefined = node.parent; p && !inRoute; p = p.parent) {
            if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p)) && p.parent && ts.isCallExpression(p.parent) &&
                ts.isPropertyAccessExpression(p.parent.expression) && /^(route|routeFromHAR|routeWebSocket)$/.test(p.parent.expression.name.text)) inRoute = true;
          }
          const intentional = computed || inRoute || (/\bexpect\b/.test(after) && NEGATIVE.some((p) => after.includes(p)));
          add("hard-sleep", node, intentional
            ? inRoute ? `a ${m[1].trim()} ms delay inside a route handler simulates a slow response on purpose; left alone` : computed ? `a computed sleep (${m[1].trim().slice(0, 40)}) waits for time itself, like a rate-limit window; left alone` : `a hand-rolled ${m[1].trim()} ms sleep guards a "should NOT happen" check; left alone`
            : `new Promise(setTimeout ${m[1].trim()} ms) is a hard sleep: wait for the element, URL or response you need instead`, { intentional, severity: intentional ? "low" : "high" });
        }
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const receiver = node.expression.expression.getText(sf);
      const arg0 = node.arguments[0];

      if (method === "waitForTimeout") {
        const stmt = statementOf(node);
        // intentional only when the VERY NEXT statement is a "should NOT happen" assertion,
        // e.g. waitForTimeout(500); expect(spy).not.toHaveBeenCalled(). An action in between means
        // the sleep is just waiting for the page.
        const after = stmt ? codeAfter(stmt, sf, 1) : "";
        const intentional = /\bexpect\b/.test(after) && NEGATIVE.some((p) => after.includes(p));
        const ms = arg0 && ts.isNumericLiteral(arg0) ? Number(arg0.text) : null;
        add("hard-sleep", node, intentional
          ? `waitForTimeout(${ms ?? "?"}) guards a "should NOT happen" check; left alone`
          : `waitForTimeout(${ms ?? "?"}): wait for the element, URL or response you need instead`, { intentional, severity: intentional ? "low" : "high" });
      }

      if (method === "waitForLoadState" && arg0 && ts.isStringLiteralLike(arg0) && arg0.text === "networkidle") {
        add("networkidle", node, "waitForLoadState('networkidle'): wait for a specific response or element instead");
      }
      if ((method === "goto" || method === "reload" || method === "waitForURL") && node.arguments.some((a) => ts.isObjectLiteralExpression(a) && /waitUntil\s*:\s*['"]networkidle['"]/.test(a.getText(sf)))) {
        add("networkidle", node, `${method}(..., { waitUntil: 'networkidle' }): wait for a specific response or element instead`);
      }

      // page.fill(selector, value) takes a selector first; locator.fill(value) does not
      const selectorFirst = ["locator", "$", "$$", "$eval", "$$eval", "waitForSelector"].includes(method) ||
        /(^|\.)(page|frame|mainFrame\(\)|\w*Page|\w*Frame)$/.test(receiver);
      if (LOCATOR_FNS.has(method) && selectorFirst && arg0 && ts.isStringLiteralLike(arg0)) {
        const why = brittleReason(arg0.text);
        if (why) add("brittle-locator", arg0, `${why}: "${arg0.text.slice(0, 60)}"; prefer getByRole / getByLabel / getByTestId`);
      }

      // only an action's own options: request.delete(url, { data: { force: true } }) is an API flag, not a forced click
      const FORCEABLE = new Set(["click", "dblclick", "tap", "check", "uncheck", "setChecked", "hover", "fill", "clear", "selectOption", "dragTo", "selectText", "press", "type", "pressSequentially"]);
      if (FORCEABLE.has(method) && node.arguments.some((a) => ts.isObjectLiteralExpression(a) && a.properties.some((pr) => ts.isPropertyAssignment(pr) && pr.name.getText(sf) === "force" && pr.initializer.kind === ts.SyntaxKind.TrueKeyword))) {
        add("force-click", node, `${method}({ force: true }) skips actionability checks`);
      }

      // expect(await locator.count()).toBe(0): the value is read once, then compared
      if (ts.isIdentifier(node.expression) === false && ts.isCallExpression(node.expression.expression)) {
        const ex = node.expression.expression;
        const callee = ex.expression.getText(sf);
        const a0 = ex.arguments[0];
        if ((callee === "expect" || callee === "expect.soft") && a0 && ts.isAwaitExpression(a0) && ts.isCallExpression(a0.expression) && ts.isPropertyAccessExpression(a0.expression.expression) && !insideRetryCallback(node)) {
          const read = a0.expression.expression.name.text;
          const on = a0.expression.expression.expression.getText(sf);
          // Playwright's count/textContent/innerText/allTextContents take no arguments; a DB or API client's do
          const noArgReads = new Set(["count", "textContent", "innerText", "allTextContents", "innerHTML", "inputValue", "url", "title"]);
          const argsOk = !noArgReads.has(read) || a0.expression.arguments.length === 0;
          const notClient = !/\b(prisma|db|database|knex|sql|repo|repository|model|client|api|request|response|res|data|json|body|JSON|Object|Math|Array)\b/i.test(on.split(".")[0]);
          if (read === "evaluate" && /(^|\.)(page|frame|\w*Page|\w*Frame)$/i.test(on) && !/\bfetch\s*\(/.test(a0.getText(sf)) && !/\.not\./.test(node.getText(sf))) {
            add("non-retrying-assert", node, `expect(await ${on.split("\n")[0].slice(0, 40)}.evaluate(...)) checks the page once; use await page.waitForFunction(...) or await expect.poll(() => page.evaluate(...))`);
          } else if (ONE_SHOT[read] && argsOk && (read === "url" || read === "title" ? /page/i.test(on) : notClient)) {
            add("non-retrying-assert", node, `expect(await ${on.split("\n")[0].slice(0, 50)}.${read}()).${method}(...) checks once; use await expect(${read === "url" || read === "title" ? "page" : "locator"}).${ONE_SHOT[read]}`);
          }
        }
        // EXPERIMENTAL: expect(await getState(page)).toMatchObject(...): a test helper that reads the page,
        // called once and compared with a matcher that doesn't retry (tldraw's flaky "select drag" test).
        // Skipped inside expect.poll / toPass callbacks, where it is re-run on every attempt.
        if (experimentalEnabled() && (callee === "expect" || callee === "expect.soft") && a0 && ts.isAwaitExpression(a0) && ts.isCallExpression(a0.expression)
          && ts.isIdentifier(a0.expression.expression) && !ASYNC_MATCHERS.has(method) && !/\.not\./.test(node.getText(sf))
          && a0.expression.arguments.some((g) => ts.isIdentifier(g) && /^(page|frame|\w*Page)$/.test(g.text))
          && !insideRetryCallback(node)) {
          const fn = a0.expression.expression.text;
          add("non-retrying-assert", node, `expect(await ${fn}(page)).${method}(...) reads the page once through a helper; use await expect.poll(() => ${fn}(page)).${method}(...)`);
        }
      }

      if (ASYNC_MATCHERS.has(method) && /^expect(\.soft|\.poll)?\s*\(/.test(receiver.trim()) && !isAwaitedOrReturned(node) && insideAsync(node)) {
        add("missing-await", node, `expect(...).${method}() is not awaited, so it never waits and a failure can be lost`, { fixable: true });
      }

      if (ACTIONS.has(method) && looksLikePlaywrightReceiver(receiver) && !isAwaitedOrReturned(node) && insideAsync(node)) {
        // started on purpose and observed next: page.goto(x); then wait for a request/event it triggers.
        // Awaiting it would change what the test checks, so it's reported as deliberate and never auto-fixed.
        const stmt = statementOf(node);
        const next = stmt ? codeAfter(stmt, sf, 1) : "";
        const lead = stmt ? code.slice(Math.max(0, code.lastIndexOf("\n", Math.max(0, code.lastIndexOf("\n", stmt.getStart(sf) - 1) - 1))), stmt.getStart(sf)) : "";
        const deliberate = /intention|on purpose|deliberately|don't await|do not await|no await/i.test(lead) ||
          /\.on\s*\(\s*["'](request|requestfailed|response|console|dialog|popup|load|framenavigated|download)/.test(next);
        if (deliberate) add("missing-await", node, `${receiver}.${method}(...) is not awaited, apparently on purpose (the next step watches what it triggers); left alone`, { intentional: true, severity: "low", fixable: false });
        else add("missing-await", node, `${receiver}.${method}(...) is not awaited`, { fixable: true });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out.sort((a, b) => a.start - b.start);
}

/** retries > 0 in a playwright config (not behind process.env.CI ? x : 0, which is reported softer). */
export function scanConfig(code: string, file: string): Finding[] {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const out: Finding[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText(sf) === "retries") {
      const v = node.initializer;
      const text = v.getText(sf);
      const nums = (text.match(/\d+/g) || []).map(Number);
      if (nums.some((n) => n > 0)) {
        const start = node.getStart(sf);
        out.push({
          rule: "retries-mask", file, ...lineCol(sf, start), snippet: node.getText(sf).slice(0, 120), fixable: false,
          severity: "medium", start, end: node.getEnd(),
          message: `retries: ${text}; flaky tests pass on retry and stay hidden. Measure with \`antei verify\` (retries 0)`,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

export type FileReport = { file: string; findings: Finding[]; score: number };

const WEIGHT = { high: 10, medium: 5, low: 1 };

/** 0 (clean) to 100 (very flake-prone). */
export function riskScore(findings: Finding[]): number {
  const raw = findings.filter((f) => !f.intentional).reduce((s, f) => s + WEIGHT[f.severity], 0);
  return Math.min(100, raw);
}

export function scanFiles(files: string[], configFile: string | string[] | null): { files: FileReport[]; config: Finding[]; ms: number } {
  const t0 = Date.now();
  const reports = files.map((file) => {
    const findings = scanSource(fs.readFileSync(file, "utf8"), file);
    return { file, findings, score: riskScore(findings) };
  });
  const configs = configFile == null ? [] : Array.isArray(configFile) ? configFile : [configFile];
  const config = configs.flatMap((c) => scanConfig(fs.readFileSync(c, "utf8"), c));
  return { files: reports, config, ms: Date.now() - t0 };
}
