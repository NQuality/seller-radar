import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alertFingerprintInput, calculateImpactScore, calculatePriority, calculateUrgency,
  combineIndependentAssessments, impactEventBase, impactEventKey,
} from "../domain.ts";
import type { Marketplace, ModelImpactExtraction } from "../types.ts";

const quote = "Effective October 12, storage fees will increase for standard-size inventory.";
const sourceText = `Amazon notice. ${quote} Sellers should review affected inventory.`;

function extraction(patch: Partial<ModelImpactExtraction> = {}): ModelImpactExtraction {
  return {
    change: "标准尺寸库存的仓储费将上调",
    marketplaces: ["US"],
    effectiveDate: "2026-10-12",
    affectedSellers: "使用美国站 FBA 标准尺寸库存的卖家",
    businessDimensions: ["fees_logistics"],
    scores: { profitCost: 5, accountCompliance: 4, trafficRevenue: 4, inventoryOperations: 4, scope: 4 },
    operatingImpact: "单位库存成本增加，需要重算毛利和补货节奏。",
    actions: [{ action: "核对受影响库存", deadline: "2026-10-11", rationale: "在生效前确认成本变化" }],
    evidenceQuote: quote,
    ...patch,
  };
}

test("impact and priority use the fixed weighted formula", () => {
  assert.equal(calculateImpactScore({ profitCost: 5, accountCompliance: 4, trafficRevenue: 3, inventoryOperations: 2, scope: 1 }), 68);
  assert.equal(calculatePriority(80, 75), 78.75);
});

test("urgency follows the verified effective-date buckets", () => {
  const now = new Date("2026-10-05T01:00:00Z");
  assert.equal(calculateUrgency("2026-10-05", now), 100);
  assert.equal(calculateUrgency("2026-10-08", now), 100);
  assert.equal(calculateUrgency("2026-10-12", now), 90);
  assert.equal(calculateUrgency("2026-10-19", now), 75);
  assert.equal(calculateUrgency("2026-11-04", now), 60);
  assert.equal(calculateUrgency("2026-11-05", now), 40);
  assert.equal(calculateUrgency(null, now), 30);
});

test("two judgements use every lower score and only consistent T1 evidence can alert", () => {
  const first = extraction();
  const second = extraction({ scores: { profitCost: 4, accountCompliance: 4, trafficRevenue: 4, inventoryOperations: 4, scope: 4 } });
  const result = combineIndependentAssessments(first, second, {
    evidenceLevel: "T1",
    sourceText,
    now: new Date("2026-10-05T01:00:00Z"),
  });
  assert.deepEqual(result.scores, second.scores);
  assert.equal(result.impactScore, 80);
  assert.equal(result.urgency, 90);
  assert.equal(result.priority, 82.5);
  assert.equal(result.reviewStatus, "approved");
  assert.equal(result.alertEligible, true);
});

test("score, market, date and evidence disagreements fail closed to review", () => {
  const result = combineIndependentAssessments(
    extraction({ scores: { profitCost: 5, accountCompliance: 5, trafficRevenue: 5, inventoryOperations: 5, scope: 5 } }),
    extraction({
      marketplaces: ["CA"],
      effectiveDate: null,
      scores: { profitCost: 2, accountCompliance: 5, trafficRevenue: 5, inventoryOperations: 5, scope: 5 },
      evidenceQuote: "This sentence is not in the source material.",
    }),
    { evidenceLevel: "T1", sourceText, now: new Date("2026-10-05T01:00:00Z") },
  );
  assert.deepEqual(result.reviewReasons.sort(), [
    "EFFECTIVE_DATE_CONFLICT", "MARKETPLACE_CONFLICT", "SCORE_DISAGREEMENT", "UNSUPPORTED_CONTINUOUS_EVIDENCE",
  ]);
  assert.equal(result.reviewStatus, "pending");
  assert.equal(result.alertEligible, false);
});

test("community and single-secondary evidence never trigger an instant alert", () => {
  for (const evidenceLevel of ["COMMUNITY", "T2"] as const) {
    const result = combineIndependentAssessments(extraction(), extraction(), { evidenceLevel, sourceText });
    assert.equal(result.alertEligible, false);
    assert.ok(result.reviewReasons.length > 0);
  }
});

test("event identity separates markets and effective dates while staying order-stable", () => {
  const key = impactEventKey("fact:8", ["US", "CA"], "2026-10-12");
  assert.equal(key, impactEventKey("fact:8", ["CA", "US"], "2026-10-12"));
  assert.equal(impactEventBase(key, ["CA", "US"], "2026-10-12"), "fact:8");
  assert.notEqual(impactEventKey("fact:8", ["US"], "2026-10-12"), impactEventKey("fact:8", ["CA"], "2026-10-12"));
  assert.notEqual(impactEventKey("fact:8", ["US"], "2026-10-12"), impactEventKey("fact:8", ["US"], "2026-11-01"));
});

test("alert fingerprint material changes include scope, date and action", () => {
  const base = {
    eventKey: "fact:8:US:2026-10-12",
    marketplaces: ["US"] as Marketplace[],
    effectiveDate: "2026-10-12",
    affectedSellers: "美国站 FBA 卖家",
    actions: extraction().actions,
  };
  assert.notDeepEqual(alertFingerprintInput(base), alertFingerprintInput({ ...base, affectedSellers: "美国站全部卖家" }));
  assert.notDeepEqual(alertFingerprintInput(base), alertFingerprintInput({ ...base, effectiveDate: "2026-11-01" }));
  assert.notDeepEqual(alertFingerprintInput(base), alertFingerprintInput({
    ...base,
    actions: [{ action: "重新计算成本", deadline: null, rationale: "费用变化" }],
  }));
  assert.deepEqual(
    alertFingerprintInput({ ...base, actions: [
      ...base.actions,
      { action: "检查入库计划", deadline: null, rationale: "避免额外费用" },
    ] }),
    alertFingerprintInput({ ...base, actions: [
      { action: "检查入库计划", deadline: null, rationale: "避免额外费用" },
      ...base.actions,
    ] }),
    "action order alone is not a material change",
  );
});
