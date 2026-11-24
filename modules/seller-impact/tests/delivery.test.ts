import "../../../tests/setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { config } from "@aihot/backend/config";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { closeDb, sql } from "@aihot/backend/db";
import { BudgetExceededError, paidRequest } from "@aihot/backend/providers/receipts";
import { dailyModelBudgetStatus } from "@aihot/backend/providers/model-budget";
import { publishArticle } from "@aihot/backend/publication/publish";
import { stub, tag } from "../../../tests/setup.ts";
import { deliverUrgent, retryFailedDeliveries, sendDailyBrief } from "../delivery.ts";

const runTag = tag();
const webhook = await stub((hit) => hit === 1 ? { code: 19001, msg: "temporary test failure" } : { code: 0, msg: "ok" });
process.env.SELLER_IMPACT_FEISHU_MODE = "test";
process.env.FEISHU_SELLER_RADAR_TEST_WEBHOOK_URL = webhook.url;
config.modelCallsEnabled = false;

await sql`INSERT INTO sources (id, name, kind, tier) VALUES (${`delivery-source-${runTag}`}, 'Delivery source', 'rss', 'T1')`;
const article = await upsertMaterial({
  sourceId: `delivery-source-${runTag}`,
  url: `https://example.test/delivery-${runTag}`,
  title: "Official fee change",
  bodyText: "Official evidence for a material seller fee change.",
  bodyStatus: "ok",
  via: "fetch",
  publishedAt: new Date(),
});
await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
  VALUES (${article.articleId}, 1, 'rule', 'pass', 'fees-logistics', '官方费用变化', '官方费用变化的中文摘要。', '经营成本变化', 90, true)`;
await publishArticle(article.articleId, { releasedAt: new Date(Date.now() - 60_000) });
const scores = { profitCost: 5, accountCompliance: 5, trafficRevenue: 4, inventoryOperations: 4, scope: 4 };
const actions = [{ action: "核对费用表", deadline: "2026-10-10", rationale: "确认受影响项目" }];
const judge = {
  change: "费用上调", marketplaces: ["US"], effectiveDate: "2026-10-10", affectedSellers: "美国站 FBA 卖家",
  businessDimensions: ["fees_logistics"], scores, operatingImpact: "贡献利润下降。", actions,
  evidenceQuote: "Official evidence for a material seller fee change.",
};
const fingerprint = `delivery-fingerprint-${runTag}`;
const [assessment] = await sql<{ id: number }[]>`
  INSERT INTO seller_impact_assessments (
    target_kind, target_key, article_id, input_revision, event_key, title, change_summary, marketplaces,
    effective_date, affected_sellers, operating_impact, business_dimensions, evidence_level, evidence_quote,
    evidence_url, judge_a, judge_b, scores, impact_score, urgency, priority, actions, review_status,
    alert_eligible, alert_fingerprint
  ) VALUES (
    'public_article', ${article.articleId}, ${article.articleId}, 1, ${`event-${runTag}:US:2026-10-10`},
    'Official fee change', '费用上调', ARRAY['US'], '2026-10-10', '美国站 FBA 卖家', '贡献利润下降。',
    ARRAY['fees_logistics'], 'T1', 'Official evidence for a material seller fee change.',
    ${`https://example.test/delivery-${runTag}`}, ${sql.json(judge)}, ${sql.json(judge)}, ${sql.json(scores)},
    88, 90, 88.5, ${sql.json(actions)}, 'approved', true, ${fingerprint}
  ) RETURNING id`;

after(async () => {
  delete process.env.SELLER_IMPACT_FEISHU_MODE;
  delete process.env.FEISHU_SELLER_RADAR_TEST_WEBHOOK_URL;
  delete process.env.SELLER_RADAR_MODEL_DAILY_CNY;
  await webhook.close();
  await closeDb();
});

test("daily briefing waits until that day's 08:00 report exists", async () => {
  const pending = await sendDailyBrief(new Date("2099-12-31T00:05:00.000Z"));
  assert.equal(pending.status, "report_pending");
  assert.equal(webhook.hits(), 0);
});

test("failed Feishu delivery retries against a fake endpoint and duplicate alerts are suppressed", async () => {
  const first = await deliverUrgent(assessment!.id);
  assert.equal(first.status, "failed");
  assert.equal(webhook.hits(), 1);
  const duplicate = await deliverUrgent(assessment!.id);
  assert.equal(duplicate.status, "duplicate");
  assert.equal(webhook.hits(), 1);

  await sql`UPDATE seller_impact_deliveries SET retry_at = now() - interval '1 minute' WHERE fingerprint = ${fingerprint}`;
  const retried = await retryFailedDeliveries();
  assert.equal(retried.retried, 1);
  assert.equal(webhook.hits(), 2);
  const [row] = await sql<{ status: string; attempts: number; sent_at: Date | null; payload: unknown }[]>`
    SELECT status, attempts, sent_at, payload FROM seller_impact_deliveries WHERE fingerprint = ${fingerprint}`;
  assert.equal(row!.status, "sent");
  assert.equal(row!.attempts, 2);
  assert.ok(row!.sent_at);
  assert.match(JSON.stringify(row!.payload), /生效时间\*\*：2026-10-10/);
});

test("the daily CNY ceiling also blocks default and alternative model services", async () => {
  process.env.SELLER_RADAR_MODEL_DAILY_CNY = "0";
  let called = false;
  for (const service of ["dashscope", "llm", "deepseek", "zhipu", "mimo"]) await assert.rejects(
    paidRequest({
      service,
      model: "qwen-test",
      purpose: "seller_impact_budget_test",
      subject: runTag,
      identity: { runTag },
    }, async () => {
      called = true;
      return { response: { ok: true } };
    }),
    (error: unknown) => error instanceof BudgetExceededError && /daily CNY cap/.test(error.message),
  );
  assert.equal(called, false);
  delete process.env.SELLER_RADAR_MODEL_DAILY_CNY;
});

test("different model services share one CNY allowance including concurrent reservations", async () => {
  process.env.SELLER_RADAR_MODEL_DAILY_CNY = "10";
  process.env.SELLER_RADAR_MODEL_MIN_CNY_PER_CALL = "10";
  let called = 0;
  try {
    const outcomes = await Promise.allSettled(["dashscope", "llm"].map((service) => paidRequest({
      service, model: "fake-model", purpose: "shared-model-budget", identity: { runTag, service },
    }, async () => { called += 1; return { response: { fake: true } }; })));
    assert.equal(called, 1);
    assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);
    const denied = outcomes.find((outcome) => outcome.status === "rejected");
    assert.ok(denied?.status === "rejected" && denied.reason instanceof BudgetExceededError);
    const status = await dailyModelBudgetStatus();
    assert.equal(status.attempts, 1);
    assert.equal(status.stopped, true);
  } finally {
    delete process.env.SELLER_RADAR_MODEL_DAILY_CNY;
    delete process.env.SELLER_RADAR_MODEL_MIN_CNY_PER_CALL;
  }
});
