import assert from "node:assert/strict";
import { test } from "node:test";
process.env.AIHOT_CREDENTIALS_DIR = "/nonexistent-test-credentials";
process.env.SESSION_SECRET = "registry-test-secret-0123456789";
const { sealKey, openKey, publicRegistry, connectionSchema, registeredModelSchema, estimateModelCost } = await import("../packages/backend/src/providers/model-registry.ts");

test("keys are encrypted with unique nonces and never returned by the public projection", () => {
  const secret = "fake-provider-secret";
  const a = sealKey(secret), b = sealKey(secret);
  assert.notEqual(a, b); assert.equal(openKey(a), secret);
  assert.ok(!a.includes(secret));
  const exposed = publicRegistry({ connections: [{ id: "test", name: "Test", baseUrl: "https://example.invalid/v1", sealedKey: a }], models: [], embedding: null });
  assert.equal(exposed.connections[0]!.hasKey, true);
  assert.ok(!JSON.stringify(exposed).includes(a));
  const changed = Buffer.from(a, "base64"); changed[13] = changed[13]! ^ 1;
  assert.throws(() => openKey(changed.toString("base64")));
});
test("connection validation rejects embedded credentials and unsafe protocols", () => {
  for (const baseUrl of ["invalid address", "file:///tmp/key", "https://user:pass@example.com/v1", "https://example.com/v1?key=secret"]) {
    assert.equal(connectionSchema.safeParse({ id: "test", name: "Test", baseUrl }).success, false);
  }
});
test("model schema rejects negative prices and protected request overrides", () => {
  const m = { id: "test", connectionId: "test", name: "Test", model: "arbitrary-model", kind: "chat", enabled: true, vision: true, jsonMode: true, dimensions: 0, reasoningTokens: 0, inputCny: 2, outputCny: 8, extra: {} };
  assert.equal(registeredModelSchema.safeParse(m).success, true);
  assert.equal(registeredModelSchema.safeParse({ ...m, inputCny: -1 }).success, false);
  assert.equal(registeredModelSchema.safeParse({ ...m, extra: { messages: [] } }).success, false);
});
test("model prices are independent and unknown prices stay unknown", () => {
  assert.deepEqual(estimateModelCost({ inputCny: 2, outputCny: 8 }, { prompt_tokens: 1000, completion_tokens: 500 }), { amount: 0.006, currency: "CNY", basis: "estimated" });
  assert.equal(estimateModelCost({ inputCny: null, outputCny: 0 }, { prompt_tokens: 1000 }), null);
  assert.equal(estimateModelCost({ inputCny: 0, outputCny: 0 }, { prompt_tokens: 1000 })?.amount, 0);
});
