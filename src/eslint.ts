/**
 * ESLint plugin: antei's flaky-test checks while you type.
 *
 *   // eslint.config.js
 *   import antei from "@nancys6549/antei/eslint";
 *   export default [antei.configs.recommended];
 *
 * Each antei rule is an ESLint rule. `missing-await` comes with an autofix
 * (eslint --fix adds the await); the others explain what to use instead.
 */
import { RULES, Rule, scanSource } from "./scan";
import { suggestionFor } from "./fix";

type Ctx = {
  filename?: string; getFilename?: () => string;
  sourceCode?: { text: string; getLocFromIndex(i: number): { line: number; column: number } };
  getSourceCode?: () => { text: string; getLocFromIndex(i: number): { line: number; column: number } };
  report(d: { loc: { start: { line: number; column: number }; end: { line: number; column: number } }; message: string; fix?: (f: any) => any }): void;
};

const cache = new WeakMap<object, ReturnType<typeof scanSource>>();

function makeRule(rule: Rule) {
  return {
    meta: {
      type: "problem" as const,
      docs: { description: RULES[rule].title, url: "https://github.com/nancy6547/antei#what-it-finds" },
      fixable: rule === "missing-await" ? ("code" as const) : undefined,
      schema: [],
    },
    create(context: Ctx) {
      const sc = context.sourceCode ?? context.getSourceCode!();
      const file = context.filename ?? context.getFilename?.() ?? "spec.ts";
      return {
        Program() {
          let findings = cache.get(sc as object);
          if (!findings) {
            try { findings = scanSource(sc.text, file); } catch { findings = []; }
            cache.set(sc as object, findings);
          }
          for (const f of findings) {
            if (f.rule !== rule || f.intentional) continue;
            const hint = suggestionFor(f)?.split("\n")[0];
            context.report({
              loc: { start: sc.getLocFromIndex(f.start), end: sc.getLocFromIndex(f.end) },
              message: `${f.message}${hint && rule === "force-click" ? ` (${hint})` : ""}`,
              ...(f.fixable && rule === "missing-await" ? { fix: (fixer: any) => fixer.insertTextBeforeRange([f.start, f.start], "await ") } : {}),
            });
          }
        },
      };
    },
  };
}

const ruleNames = Object.keys(RULES) as Rule[];
const rules = Object.fromEntries(ruleNames.filter((r) => r !== "retries-mask").map((r) => [r, makeRule(r)]));

const plugin: any = {
  meta: { name: "antei", version: "0.2.0" },
  rules,
  configs: {},
};
// .ts specs need a TypeScript parser; use the project's own if it has one
let tsParser: unknown;
try { tsParser = require(require.resolve("@typescript-eslint/parser", { paths: [process.cwd()] })); } catch { /* JS-only project, or a parser is set elsewhere */ }

plugin.configs.recommended = {
  name: "antei/recommended",
  ...(tsParser ? { languageOptions: { parser: tsParser } } : {}),
  files: ["**/*.spec.{ts,tsx,js,mjs}", "**/*.test.{ts,tsx,js,mjs}", "**/*.e2e.{ts,tsx,js,mjs}", "**/e2e/**/*.{ts,js}", "**/playwright/**/*.{ts,js}"],
  plugins: { antei: plugin },
  rules: Object.fromEntries(Object.keys(rules).map((r) => [`antei/${r}`, ["missing-await", "hard-sleep", "non-retrying-assert"].includes(r) ? "error" : "warn"])),
};

export = plugin;
