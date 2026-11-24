import { stub } from "./setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { z } from "zod";
import { closeDb, sql } from "@aihot/backend/db";
import { registry, saveRegistry, publicRegistry } from "@aihot/backend/providers/model-registry";
import { chatJson } from "@aihot/backend/providers/llm";
import { switchModel } from "@aihot/backend/admin/models";
import { modelFor, invalidateModelCache } from "@aihot/backend/editorial/models";
import { vectorsFor } from "@aihot/backend/events/recall";
import { dailyModelBudgetStatus } from "@aihot/backend/providers/model-budget";
import { BudgetExceededError, paidRequest } from "@aihot/backend/providers/receipts";
import { config } from "@aihot/backend/config";
import { buildApp } from "../apps/api/src/app.ts";

const provider = await stub((_hit, req) => {
  const body = JSON.parse(req.body);
  if (req.url.endsWith("/embeddings")) return { data: body.input.map((_: string, index: number) => ({ index, embedding: body.model === "embed-a" ? [1, 0] : [0, 1] })), usage: { prompt_tokens: 1000 } };
  return { choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 1000, completion_tokens: 500 } };
});
after(async () => { await provider.close(); await closeDb(); });
const base = { id: "chat", connectionId: "local", name: "Local model", model: "chat-model", kind: "chat" as const, enabled: true, vision: true, jsonMode: true, dimensions: 0, reasoningTokens: 0, inputCny: 2, outputCny: 8, extra: {} };
test("custom models route through encrypted registry, task selection, receipts and shared budget", async () => {
  await saveRegistry({ action: "connection", value: { id: "local", name: "Local", baseUrl: `${provider.url}/v1`, apiKey: "test-provider-key" } }, "test", []);
  await saveRegistry({ action: "model", value: base }, "test", []);
  await switchModel("summarize", "custom:chat", "test selection", "test");
  assert.equal(await modelFor("summarize"), "custom:chat");
  const result = await chatJson({ model: "custom:chat", purpose: "model_connection_test", subject: "registry-test", promptVersion: "1", system: "test", user: "test", schema: z.object({ ok: z.boolean() }) });
  assert.equal(result.data.ok, true);
  assert.ok(!JSON.stringify(publicRegistry(await registry())).includes("test-provider-key"));
  const audit = await sql`SELECT before, after FROM audit_log WHERE action = 'models.configure'`;
  assert.ok(!JSON.stringify(audit).includes("test-provider-key"));
  const [attempt] = await sql`SELECT service, cost, cost_basis FROM receipt_attempts WHERE receipt_id = ${result.receiptId}`;
  assert.equal(attempt!.service, "model:chat"); assert.equal(attempt!.cost, 0.006); assert.equal(attempt!.cost_basis, "estimated");
  await assert.rejects(saveRegistry({ action: "model", value: { ...base, enabled: false } }, "test", ["custom:chat"]), /任务/);
  const previousLimit = process.env.SELLER_RADAR_MODEL_DAILY_CNY;
  const previousMinimum = process.env.SELLER_RADAR_MODEL_MIN_CNY_PER_CALL;
  process.env.SELLER_RADAR_MODEL_DAILY_CNY = "0.012";
  process.env.SELLER_RADAR_MODEL_MIN_CNY_PER_CALL = "0.005";
  try {
    // An edit affects future calls. The completed call retains its recorded CNY 0.006.
    await saveRegistry({ action: "model", value: { ...base, inputCny: 200 } }, "test", []);
    assert.equal((await dailyModelBudgetStatus()).estimatedCny, 0.006);
    // A second call without a reported price reserves another 0.005, even on the same model.
    await paidRequest({ service: "model:chat", model: base.model, purpose: "test", identity: "no-usage" }, async () => ({ response: {} }));
    assert.deepEqual(await dailyModelBudgetStatus(), { limitCny: 0.012, estimatedCny: 0.011, attempts: 2, stopped: true });
    const hits = provider.hits();
    await assert.rejects(chatJson({ model: "custom:chat", purpose: "test", subject: "budget-stop", promptVersion: "1", system: "test", user: "test", schema: z.object({ ok: z.boolean() }) }), BudgetExceededError);
    assert.equal(provider.hits(), hits);
  } finally {
    if (previousLimit === undefined) delete process.env.SELLER_RADAR_MODEL_DAILY_CNY;
    else process.env.SELLER_RADAR_MODEL_DAILY_CNY = previousLimit;
    if (previousMinimum === undefined) delete process.env.SELLER_RADAR_MODEL_MIN_CNY_PER_CALL;
    else process.env.SELLER_RADAR_MODEL_MIN_CNY_PER_CALL = previousMinimum;
  }
});
test("each new manual model check reaches the provider and resubmitting it reuses its receipt", async (t) => {
  const app = await buildApp();
  t.after(() => app.close());
  t.mock.property(config, "devAdmin", { displayName: "Test" });
  await saveRegistry({ action: "connection", value: { id: "checks", name: "Checks", baseUrl: provider.url, apiKey: "test-check-key" } }, "test", []);
  for (const kind of ["chat", "embedding"]) {
    const id = `check-${kind}`;
    await saveRegistry({ action: "model", value: { ...base, id, connectionId: "checks", kind } }, "test", []);
    const before = provider.hits();
    for (const requestId of ["first", "first", "second"]) {
      const response = await app.inject({ method: "POST", url: `/api/admin/model-registry/${id}/test`,
        headers: { "x-csrf-token": "dev", "idempotency-key": requestId } });
      assert.equal(response.statusCode, 200, response.body);
    }
    assert.equal(provider.hits() - before, 2);
  }
});
test("switching equal-sized embedding models invalidates memory and stored vector reuse", async () => {
  for (const id of ["embed-a", "embed-b"]) await saveRegistry({ action: "model", value: { ...base, id, model: id, kind: "embedding", vision: false, dimensions: 2, outputCny: 0 } }, "test", []);
  await saveRegistry({ action: "embedding", value: "embed-a" }, "test", []);
  const items = [{ id: "registry-vector", text: "same text" }];
  assert.deepEqual(Array.from((await vectorsFor(items)).get(items[0]!.id)!), [1, 0]);
  const calls = provider.hits();
  await vectorsFor(items); assert.equal(provider.hits(), calls);
  await saveRegistry({ action: "embedding", value: "embed-b" }, "test", []);
  assert.deepEqual(Array.from((await vectorsFor(items)).get(items[0]!.id)!), [0, 1]);
  const stored = await sql`SELECT DISTINCT model FROM embeddings WHERE ref_id = 'registry-vector'`;
  assert.equal(stored.length, 2);
  config.modelCallsEnabled = false;
  await assert.rejects(chatJson({ model: "custom:chat", purpose: "test", subject: "disabled", promptVersion: "1", system: "test", user: "test", schema: z.object({ ok: z.boolean() }) }), /disabled/);
  invalidateModelCache();
});
