/**
 * Scrubs secrets and personal data from recorded traffic BEFORE it is written to disk,
 * so recordings can be committed to git and pass a security review.
 *
 * The same function runs on request URLs at replay time, so a request whose URL carried
 * a token still matches its (scrubbed) recording.
 */
export const R = "[REDACTED]";

const SECRET_HEADERS = new Set([
  "authorization", "proxy-authorization", "cookie", "set-cookie", "x-api-key", "api-key", "x-auth-token",
  "x-access-token", "x-csrf-token", "x-xsrf-token", "x-amz-security-token", "x-goog-api-key", "x-session-id",
]);
const SECRET_PARAM = /^(access_?token|refresh_?token|id_?token|token|api_?key|apikey|key|secret|client_?secret|password|passwd|pwd|signature|sig|code|session|sessionid|auth|jwt|otp|x-amz-signature|x-amz-credential)$/i;
const SECRET_FIELD = /^(password|passwd|pwd|secret|client_?secret|token|access_?token|refresh_?token|id_?token|api_?key|apikey|private_?key|authorization|auth|jwt|session|sessionid|cookie|otp|pin|cvv|cvc|card_?number|cardnumber|ssn|aadhaar|pan)$/i;

/** [name, pattern] pairs for secrets that can appear anywhere in a body. */
const PATTERNS: [string, RegExp][] = [
  ["jwt", /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g],
  ["bearer token", /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/g],
  ["stripe key", /\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{10,}\b/g],
  ["aws key", /\bAKIA[0-9A-Z]{16}\b/g],
  ["github token", /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g],
  ["openai/anthropic key", /\bsk-(ant-)?[A-Za-z0-9_-]{20,}\b/g],
  ["google api key", /\bAIza[0-9A-Za-z_-]{30,}\b/g],
  ["slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g],
  ["email", /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g],
  ["card number", /\b(?:\d[ -]?){13,19}\b/g],
];

export type Counts = Record<string, number>;
const bump = (c: Counts, k: string, n = 1) => { if (n) c[k] = (c[k] || 0) + n; };

function luhn(digits: string) {
  const d = digits.replace(/\D/g, "");
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let x = Number(d[d.length - 1 - i]);
    if (i % 2) { x *= 2; if (x > 9) x -= 9; }
    sum += x;
  }
  return sum % 10 === 0;
}

export function redactText(s: string, c: Counts = {}): string {
  for (const [name, re] of PATTERNS) {
    s = s.replace(re, (m) => {
      if (name === "card number" && !luhn(m)) return m;
      bump(c, name);
      return name === "bearer token" ? `Bearer ${R}` : R;
    });
  }
  return s;
}

export function redactUrl(raw: string, c: Counts = {}): string {
  let u: URL;
  try { u = new URL(raw); } catch { return redactText(raw, c); }
  if (u.username || u.password) { u.username = ""; u.password = ""; bump(c, "url credentials"); }
  for (const k of [...u.searchParams.keys()]) {
    if (SECRET_PARAM.test(k)) { u.searchParams.set(k, R); bump(c, "url secret param"); }
    else {
      const v = u.searchParams.get(k)!;
      const red = redactText(v, c);
      if (red !== v) u.searchParams.set(k, red);
    }
  }
  return u.toString();
}

export function redactHeaders(h: Record<string, string>, c: Counts = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) {
    const lk = k.toLowerCase();
    if (lk === "set-cookie" || lk === "content-length" || lk === "content-encoding" || lk === "transfer-encoding") {
      if (lk === "set-cookie") bump(c, "cookie");
      continue; // dropped: cookies are secrets; length/encoding no longer match a rewritten body
    }
    if (SECRET_HEADERS.has(lk)) { out[k] = R; bump(c, lk === "cookie" ? "cookie" : "auth header"); continue; }
    out[k] = redactText(v, c);
  }
  return out;
}

function redactJson(v: unknown, c: Counts): unknown {
  if (Array.isArray(v)) return v.map((x) => redactJson(x, c));
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (SECRET_FIELD.test(k) && x !== null && x !== "" && typeof x !== "object" && typeof x !== "boolean") { o[k] = R; bump(c, "secret field"); }
      else o[k] = redactJson(x, c);
    }
    return o;
  }
  if (typeof v === "string") return redactText(v, c);
  return v;
}

export function redactBody(body: string, contentType: string, c: Counts = {}): string {
  if (/json/i.test(contentType) || /^\s*[[{]/.test(body)) {
    try { return JSON.stringify(redactJson(JSON.parse(body), c)); } catch { /* not JSON after all */ }
  }
  return redactText(body, c);
}

/** Finds secrets that are still present (for `antei replay check` in CI). */
export function findLeaks(text: string): Counts {
  const c: Counts = {};
  redactText(text, c);
  const authHeader = /"(authorization|cookie|x-api-key)"\s*:\s*"(?!\[REDACTED\])[^"]{6,}"/gi;
  bump(c, "auth header", (text.match(authHeader) || []).length);
  return c;
}
