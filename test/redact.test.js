const test = require("node:test");
const assert = require("node:assert");
const { redactUrl, redactHeaders, redactBody, findLeaks } = require("../dist/replay/redact");

const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJuYW5jeSJ9.c2lnbmF0dXJlLWZha2U";

test("URL: secret params scrubbed, normal params kept, same output every time", () => {
  const u = redactUrl("https://api.x.com/v1/rates?api_key=abc123&currency=INR&access_token=" + JWT);
  assert.match(u, /currency=INR/);
  assert.doesNotMatch(u, /abc123|eyJ/);
  assert.strictEqual(u, redactUrl("https://api.x.com/v1/rates?api_key=abc123&currency=INR&access_token=" + JWT));
});

test("headers: auth and cookies scrubbed, set-cookie dropped", () => {
  const c = {};
  const h = redactHeaders({ Authorization: "Bearer " + JWT, "content-type": "application/json", "set-cookie": "s=1", "x-api-key": "k" }, c);
  assert.strictEqual(h.Authorization, "[REDACTED]");
  assert.strictEqual(h["x-api-key"], "[REDACTED]");
  assert.strictEqual(h["set-cookie"], undefined);
  assert.strictEqual(h["content-type"], "application/json");
});

test("JSON body: secret fields, JWTs, emails, keys and real card numbers scrubbed; data kept", () => {
  const body = JSON.stringify({ price: 2499, user: { email: "a.b@example.com", password: "hunter2", note: "token " + JWT }, key: "sk_live_abcdefghijkl12", card: "4242 4242 4242 4242", order: "1234567890123" });
  const out = redactBody(body, "application/json");
  assert.match(out, /"price":2499/);
  assert.doesNotMatch(out, /example\.com|hunter2|eyJ|sk_live|4242 4242/);
  assert.match(out, /"order":"1234567890123"/); // fails the Luhn check, so it isn't a card number
});

test("findLeaks catches what slipped through", () => {
  assert.ok(Object.keys(findLeaks(`{"authorization":"Bearer abcdefghijklmnop"}`)).length);
  assert.deepStrictEqual(findLeaks(`{"authorization":"[REDACTED]","price":1}`), {});
});
