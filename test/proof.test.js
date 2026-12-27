const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { makeProof, checkProof, sha256, proofMarkdown } = require("../dist/proof");

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "antei-proof-"));
  fs.writeFileSync(path.join(dir, "a.spec.ts"), "test('a', ...)");
  const p = { when: "2026-12-27T00:00:00Z", specs: [{ file: "a.spec.ts", sha256: sha256("test('a', ...)") }], burnIn: { runs: 10, passed: 10, repeat: 10, stressMs: 1500, retries: 0 }, races: [], verdict: "flake-proof", reasons: [] };
  return { dir, p };
}

test("valid proof checks out; editing the test makes it stale", () => {
  const { dir, p } = setup();
  const proof = makeProof(p, "");
  assert.strictEqual(checkProof(proof, dir, "").ok, true);
  fs.appendFileSync(path.join(dir, "a.spec.ts"), "// changed");
  assert.match(checkProof(proof, dir, "").problems.join(), /stale/);
});

test("editing a result breaks the id; a signed proof needs the right key", () => {
  const { dir, p } = setup();
  const edited = { ...makeProof(p, ""), burnIn: { ...p.burnIn, passed: 9 } };
  assert.match(checkProof(edited, dir, "").problems.join(), /edited/);
  const signed = makeProof(p, "ci-secret");
  assert.strictEqual(signed.signed, true);
  assert.strictEqual(checkProof(signed, dir, "ci-secret").ok, true);
  assert.match(checkProof(signed, dir, "wrong").problems.join(), /signature/);
  assert.match(proofMarkdown(signed), /signed in CI/);
});
