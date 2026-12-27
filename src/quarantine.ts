/**
 * Quarantine with expiry. A flaky test can be parked so it stops blocking
 * merges, but only with an owner, a reason and an end date. When the date
 * passes, `antei quarantine check` fails CI until someone fixes or re-parks it,
 * so a quarantined test can't be forgotten. Stored in .antei/quarantine.json.
 */
import * as fs from "fs";
import * as path from "path";

export type QuarantineEntry = { test: string; reason: string; owner?: string; added: string; expires: string };

export function findQuarantineFile(fromDir: string): string | null {
  let d = path.resolve(fromDir);
  for (let i = 0; i < 8; i++) {
    const p = path.join(d, ".antei", "quarantine.json");
    if (fs.existsSync(p)) return p;
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return null;
}

export function load(file: string): QuarantineEntry[] {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
}

export function save(file: string, entries: QuarantineEntry[]) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(entries, null, 2) + "\n");
}

const day = (d: Date) => d.toISOString().slice(0, 10);

export function add(entries: QuarantineEntry[], test: string, opts: { days: number; reason: string; owner?: string; now?: Date }): QuarantineEntry[] {
  const now = opts.now || new Date();
  const expires = new Date(now.getTime() + opts.days * 86400000);
  const rest = entries.filter((e) => e.test !== test);
  return [...rest, { test, reason: opts.reason, owner: opts.owner, added: day(now), expires: day(expires) }];
}

export function isExpired(e: QuarantineEntry, now: Date): boolean {
  return day(now) > e.expires;
}

/** The active (not expired) entry whose name is contained in the test's title path, if any. */
export function activeQuarantine(file: string, title: string, now: Date): QuarantineEntry | null {
  return load(file).find((e) => title.includes(e.test) && !isExpired(e, now)) || null;
}
