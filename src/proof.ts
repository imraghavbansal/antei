/**
 * A flake-proof receipt: what was run, on exactly which test code, and the result.
 *
 * - Every spec file is fingerprinted (sha256 of its contents), so the proof goes
 *   stale the moment someone edits the test: `antei prove --check` says so.
 * - The receipt itself is hashed. With ANTEI_SIGNING_KEY set (a CI secret), it is
 *   signed with HMAC-SHA256, so nobody without the key can edit a result and
 *   produce a valid receipt. Without a key it is a fingerprint, not a signature,
 *   and the receipt says so.
 */
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";

export interface Proof {
  antei: "proof";
  version: 1;
  when: string;
  specs: { file: string; sha256: string }[];
  burnIn: { runs: number; passed: number; repeat: number; stressMs: number; retries: 0 };
  races: { test: string; verdict: string; rule?: string }[];
  verdict: "flake-proof" | "not-proven";
  reasons: string[];
  id: string;
  signed: boolean;
  signature?: string;
}

export const sha256 = (s: string | Buffer) => crypto.createHash("sha256").update(s).digest("hex");

function body(p: Omit<Proof, "id" | "signed" | "signature">) {
  return JSON.stringify({ ...p, specs: [...p.specs].sort((a, b) => a.file.localeCompare(b.file)) });
}

export function makeProof(p: Omit<Proof, "id" | "signed" | "signature" | "antei" | "version">, key = process.env.ANTEI_SIGNING_KEY): Proof {
  const base = { antei: "proof" as const, version: 1 as const, ...p };
  const b = body(base);
  const id = sha256(b).slice(0, 16);
  return key ? { ...base, id, signed: true, signature: crypto.createHmac("sha256", key).update(b).digest("hex") } : { ...base, id, signed: false };
}

export function checkProof(proof: Proof, cwd: string, key = process.env.ANTEI_SIGNING_KEY) {
  const problems: string[] = [];
  const { id, signed, signature, ...rest } = proof;
  const b = body(rest);
  if (sha256(b).slice(0, 16) !== id) problems.push("the receipt was edited after it was made (id doesn't match its contents)");
  if (signed) {
    if (!key) problems.push("the receipt is signed but ANTEI_SIGNING_KEY isn't set here, so the signature can't be checked");
    else if (crypto.createHmac("sha256", key).update(b).digest("hex") !== signature) problems.push("the signature is invalid (edited, or signed with a different key)");
  }
  for (const s of proof.specs) {
    const f = path.join(cwd, s.file);
    if (!fs.existsSync(f)) problems.push(`${s.file} no longer exists`);
    else if (sha256(fs.readFileSync(f)) !== s.sha256) problems.push(`${s.file} changed after it was proven, so the proof is stale`);
  }
  return { ok: problems.length === 0, problems };
}

export function proofMarkdown(p: Proof): string {
  const ok = p.verdict === "flake-proof";
  const badge = `![flake-proof](https://img.shields.io/badge/flake--proof-${ok ? "proven-brightgreen" : "not%20proven-red"})`;
  const races = p.races.length ? `${p.races.filter((r) => r.verdict === "race-found").length} response-order race(s) in ${p.races.length} test(s)` : "race hunt skipped";
  return `${badge}\n\n**${ok ? "Flake-proof" : "Not proven"}**: ${p.burnIn.passed}/${p.burnIn.runs} runs passed with retries 0${p.burnIn.stressMs ? `, every API call slowed up to ${p.burnIn.stressMs} ms` : ""}; ${races}.` +
    (p.reasons.length ? `\n\n${p.reasons.map((r) => `- ${r}`).join("\n")}` : "") +
    `\n\nProof \`${p.id}\` (${p.signed ? "signed in CI" : "fingerprint, unsigned"}) covers ${p.specs.map((s) => `\`${s.file}\``).join(", ")}. Check it: \`npx antei prove --check\``;
}
