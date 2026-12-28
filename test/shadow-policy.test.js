const test = require("node:test");
const assert = require("node:assert");
const { RequestInterceptor } = require("../dist/guard/interceptor");
const { DEFAULT_FIREWALL_CONFIG } = require("../dist/guard/types");
const { DEFAULT_SHADOW_BLOCK } = require("../dist/shadow/fixture");

// Pins the documented shadow policy so the README's limits stay true.
const guard = new RequestInterceptor({ ...DEFAULT_FIREWALL_CONFIG, mode: "shadow", unmatched: "allow", checkSecrets: false, blockForms: false, verbose: false, blocklist: DEFAULT_SHADOW_BLOCK, allowlist: [] });
const decide = (method, url) => guard["decide"]({ method, url, requestId: "1", headers: {} }).action;

test("shadow fakes mutating requests to risky URLs", () => {
  assert.strictEqual(decide("POST", "https://shop.test/api/checkout"), "block");
  assert.strictEqual(decide("DELETE", "https://app.test/api/delete/7"), "block");
  assert.strictEqual(decide("POST", "https://app.test/api/orders"), "block");
});

test("shadow lets through what the README says it doesn't cover", () => {
  assert.strictEqual(decide("GET", "https://shop.test/api/checkout"), "allow");          // reads
  assert.strictEqual(decide("POST", "https://app.test/graphql"), "allow");               // GraphQL mutation by URL
  assert.strictEqual(decide("POST", "https://app.test/api/v2/commit-basket"), "allow");  // unusual name
});
