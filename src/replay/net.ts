/**
 * Record and replay a test's API traffic (from Saisei). Recording scrubs secrets and
 * personal data before anything touches disk; replay serves the saved responses so a
 * flaky third-party API (payments, auth, rate limits) can't fail the test.
 */
import * as fs from "fs";
import * as path from "path";
import type { BrowserContext, Request, Response, Route } from "@playwright/test";
import { Counts, redactBody, redactHeaders, redactUrl } from "./redact";

export interface RecordedResponse {
  method: string;
  url: string; // already redacted
  status: number;
  headers: Record<string, string>;
  body: string;
  encoding?: "utf8" | "base64";
  latencyMs: number;
}
export interface Recording {
  antei: "recording";
  version: 1;
  test: string;
  recordedAt: string;
  redacted: Counts;
  entries: RecordedResponse[];
}

const TEXT = /json|text|javascript|xml|html|csv|urlencoded|graphql/i;
const API = new Set(["xhr", "fetch"]);
const keyOf = (method: string, url: string) => `${method.toUpperCase()} ${url}`;

export function loadRecording(file: string): Recording {
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!d || d.antei !== "recording") throw new Error(`${file} is not an antei recording`);
  return d;
}

export function recorder(context: BrowserContext, test: string) {
  const started = new WeakMap<Request, number>();
  const entries: RecordedResponse[] = [];
  const pending: Promise<void>[] = [];
  const counts: Counts = {};
  const onRequest = (r: Request) => started.set(r, Date.now());
  const onResponse = (res: Response) => {
    const req = res.request();
    if (!API.has(req.resourceType())) return;
    const latencyMs = Date.now() - (started.get(req) ?? Date.now());
    pending.push(res.body().then((buf) => {
      const headers = res.headers();
      const ct = headers["content-type"] ?? "";
      const text = TEXT.test(ct);
      entries.push({
        method: req.method(),
        url: redactUrl(res.url(), counts),
        status: res.status(),
        headers: redactHeaders(headers, counts),
        body: text ? redactBody(buf.toString("utf8"), ct, counts) : buf.toString("base64"),
        encoding: text ? "utf8" : "base64",
        latencyMs,
      });
    }).catch(() => {}));
  };
  // the auth header the page SENT is a secret too: count it so the summary is honest
  const onSent = (req: Request) => {
    if (!API.has(req.resourceType())) return;
    const h = req.headers();
    if (h["authorization"] || h["cookie"] || h["x-api-key"]) counts["request auth (never saved)"] = (counts["request auth (never saved)"] || 0) + 1;
  };
  context.on("request", onRequest);
  context.on("request", onSent);
  context.on("response", onResponse);
  return {
    async save(file: string) {
      context.off("request", onRequest);
      context.off("request", onSent);
      context.off("response", onResponse);
      await Promise.all(pending);
      const rec: Recording = { antei: "recording", version: 1, test, recordedAt: new Date().toISOString(), redacted: counts, entries };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(rec, null, 2) + "\n");
      return rec;
    },
    discard() {
      context.off("request", onRequest);
      context.off("request", onSent);
      context.off("response", onResponse);
    },
  };
}

export async function replayer(context: BrowserContext, file: string) {
  const rec = loadRecording(file);
  const queues = new Map<string, RecordedResponse[]>();
  for (const e of rec.entries) queues.set(keyOf(e.method, e.url), [...(queues.get(keyOf(e.method, e.url)) || []), e]);
  const served = new Map<string, number>();
  const misses: string[] = [];
  let hits = 0;
  const handler = async (route: Route) => {
    const req = route.request();
    if (!API.has(req.resourceType())) return route.continue();
    const k = keyOf(req.method(), redactUrl(req.url()));
    const q = queues.get(k);
    if (!q) { misses.push(k); return route.continue(); }
    const n = served.get(k) ?? 0;
    served.set(k, n + 1);
    const e = q[Math.min(n, q.length - 1)];
    hits++;
    await route.fulfill({ status: e.status, headers: e.headers, body: e.encoding === "base64" ? Buffer.from(e.body, "base64") : e.body });
  };
  await context.route("**/*", handler);
  return {
    get hits() { return hits; },
    misses,
    async stop() { await context.unroute("**/*", handler).catch(() => {}); },
  };
}

/** Where a test's recording lives: next to the spec, so it is committed with it. */
export function recordingPath(specFile: string, titlePath: string[]): string {
  const slug = titlePath.join(" ").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "test";
  return path.join(path.dirname(specFile), "__recordings__", `${path.basename(specFile).replace(/\.(spec|test|e2e)\.\w+$/, "")}--${slug}.json`);
}
