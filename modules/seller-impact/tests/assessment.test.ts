import "../../../tests/setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { closeDb, sql } from "@aihot/backend/db";
import { config } from "@aihot/backend/config";
import { installModules } from "@aihot/backend/modules";
import { pointModels, stub, tag } from "../../../tests/setup.ts";
import { assess } from "../assessment.ts";
import { sellerImpactServer } from "../server.ts";

installModules([sellerImpactServer]);

const evidence = "Effective October 15, 2026, the FBA storage fee will increase for standard-size inventory.";
const answer = (score: number) => ({
  change: "美国站标准尺寸库存的 FBA 仓储费将上调",
  marketplaces: ["US"],
  effectiveDate: "2026-10-15",
  affectedSellers: "美国站使用 FBA 标准尺寸库存的卖家",
  businessDimensions: ["fees_logistics"],
  scores: { profitCost: score, accountCompliance: 4, trafficRevenue: 4, inventoryOperations: 4, scope: 4 },
  operatingImpact: "单位库存成本增加，需要重新核算毛利与补货周期。",
  actions: [{ action: "核对标准尺寸库存", deadline: "2026-10-14", rationale: "在生效前确认成本" }],
  evidenceQuote: evidence,
});

const provider = await stub((hit) => ({
  id: `seller-impact-${hit}`,
  choices: [{ message: { content: JSON.stringify(answer(hit === 1 ? 5 : 4)) } }],
  usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
}));
pointModels(provider.url, ["qwen3.8-flash"]);
config.modelCallsEnabled = true;

after(async () => {
  await provider.close();
  await closeDb();
});

test("a private notice is extracted twice with a fake model and stores every lower score", async () => {
  const [notice] = await sql<{ id: number }[]>`
    INSERT INTO seller_impact_private_notices (title, redacted_text, marketplaces, content_sha256, created_by)
    VALUES ('FBA fee notice', ${`Notice for US sellers. ${evidence} Review inventory before the effective date.`}, ARRAY['US'], ${`hash-${tag()}`}, 'test')
    RETURNING id`;
  const result = await assess({ kind: "private", id: notice!.id });
  assert.equal("id" in result, true);
  assert.equal(provider.hits(), 2);
  const [row] = await sql<{
    marketplaces: string[];
    effective_date: string | Date;
    scores: Record<string, number>;
    operating_impact: string;
    review_status: string;
    alert_eligible: boolean;
    judge_a: { scores: { profitCost: number } };
    judge_b: { scores: { profitCost: number } };
  }[]>`
    SELECT marketplaces, effective_date, scores, operating_impact, review_status, alert_eligible, judge_a, judge_b
    FROM seller_impact_assessments WHERE notice_id = ${notice!.id}`;
  assert.deepEqual(row!.marketplaces, ["US"]);
  assert.equal(row!.effective_date instanceof Date ? row!.effective_date.toISOString().slice(0, 10) : String(row!.effective_date).slice(0, 10), "2026-10-15");
  assert.equal(row!.judge_a.scores.profitCost, 5);
  assert.equal(row!.judge_b.scores.profitCost, 4);
  assert.deepEqual(row!.scores, { profitCost: 4, accountCompliance: 4, trafficRevenue: 4, inventoryOperations: 4, scope: 4 });
  assert.match(row!.operating_impact, /成本增加/);
  assert.equal(row!.review_status, "approved");
  assert.equal(row!.alert_eligible, false, "private evidence can never trigger an official instant alert");
});
