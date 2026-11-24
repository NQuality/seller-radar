import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { currentReadiness, evaluateReadiness } from "../readiness.ts";
import type { ReadinessMetrics } from "../types.ts";
import { calibrationMetrics, type CalibrationRow } from "../../../scripts/eval-seller-impact.ts";

const ready: ReadinessMetrics = {
  sampleCount: 120,
  developmentCount: 90,
  holdoutCount: 30,
  holdoutCoversNorthAmerica: true,
  holdoutCoversEurope: true,
  holdoutHighImpactOfficialCount: 10,
  highImpactOfficialRecall: 1,
  selectionPrecision: 0.9,
  marketplaceAccuracy: 0.95,
  secondaryInstantAlertFalsePositives: 0,
  soakDays: 7,
  duplicateAlerts: 0,
  secretLeaks: 0,
  unexplainedBacklog: 0,
};

test("READY requires every calibration and seven-day soak threshold", () => {
  assert.equal(evaluateReadiness(ready, "2026-10-05T00:00:00.000Z").status, "READY");
  for (const patch of [
    { sampleCount: 119 },
    { holdoutHighImpactOfficialCount: 9 },
    { highImpactOfficialRecall: 0.99 },
    { selectionPrecision: 0.899 },
    { marketplaceAccuracy: 0.949 },
    { secondaryInstantAlertFalsePositives: 1 },
    { soakDays: 6 },
    { duplicateAlerts: 1 },
    { secretLeaks: 1 },
    { unexplainedBacklog: 1 },
  ] satisfies Array<Partial<ReadinessMetrics>>) {
    assert.equal(evaluateReadiness({ ...ready, ...patch }).status, "PROVISIONAL", JSON.stringify(patch));
  }
});

test("the 90/30 calibration evaluator derives READY metrics without real provider calls", () => {
  const rows: CalibrationRow[] = Array.from({ length: 120 }, (_, index) => {
    const holdout = index >= 90;
    const holdoutIndex = index - 90;
    const officialHigh = holdout && holdoutIndex < 10;
    const market = holdout && holdoutIndex >= 15 ? "DE" : "US";
    return {
      caseId: `case-${index}`,
      sourceFacts: { sourceTier: officialHigh ? "T1" : "T2" },
      samplingContext: { benchmarkSplit: holdout ? "holdout" : "development" },
      gold: { decision: "select" },
      impactGold: { regions: market === "US" ? ["NA"] : ["EU"], highImpactOfficial: officialHigh, marketplaces: [market] },
      observed: { selected: true, marketplaces: [market], instantAlert: false },
    };
  });
  const result = calibrationMetrics(rows, { soakDays: 7, duplicateAlerts: 0, secretLeaks: 0, unexplainedBacklog: 0 });
  assert.deepEqual(result.errors, []);
  assert.equal(evaluateReadiness(result.metrics).status, "READY");
});

test("malformed calibration and soak input fail closed without being counted", () => {
  const result = calibrationMetrics([
    { caseId: "missing-fields" },
    { caseId: "bad-market", sourceFacts: { sourceTier: "T1" }, samplingContext: { benchmarkSplit: "holdout" },
      gold: { decision: "select" }, impactGold: { regions: ["NA"], highImpactOfficial: true, marketplaces: ["USA"] },
      observed: { selected: true, marketplaces: ["US"], instantAlert: false } },
  ], { soakDays: -1 });
  assert.equal(result.metrics.sampleCount, 0);
  assert.ok(result.errors.length >= 3);
  assert.equal(evaluateReadiness(result.metrics).status, "PROVISIONAL");
});

test("validation errors in a readiness artifact fail closed to HOLD", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "seller-impact-readiness-"));
  const file = path.join(dir, "readiness.json");
  const previous = process.env.SELLER_IMPACT_READINESS_FILE;
  try {
    writeFileSync(file, JSON.stringify({ status: "READY", metrics: ready, evaluatedAt: "2026-10-05T00:00:00.000Z", validationErrors: ["duplicate caseId"] }));
    process.env.SELLER_IMPACT_READINESS_FILE = file;
    assert.equal(currentReadiness().status, "HOLD");
  } finally {
    if (previous === undefined) delete process.env.SELLER_IMPACT_READINESS_FILE;
    else process.env.SELLER_IMPACT_READINESS_FILE = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("incomplete or wrongly typed readiness metrics fail closed to HOLD", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "seller-impact-readiness-shape-"));
  const file = path.join(dir, "readiness.json");
  const previous = process.env.SELLER_IMPACT_READINESS_FILE;
  try {
    process.env.SELLER_IMPACT_READINESS_FILE = file;
    writeFileSync(file, JSON.stringify({ metrics: { ...ready, selectionPrecision: undefined }, evaluatedAt: "2026-10-05T00:00:00.000Z", validationErrors: [] }));
    assert.equal(currentReadiness().status, "HOLD");
    writeFileSync(file, JSON.stringify({ metrics: { ...ready, marketplaceAccuracy: "0.95" }, evaluatedAt: "2026-10-05T00:00:00.000Z", validationErrors: [] }));
    assert.equal(currentReadiness().status, "HOLD");
  } finally {
    if (previous === undefined) delete process.env.SELLER_IMPACT_READINESS_FILE;
    else process.env.SELLER_IMPACT_READINESS_FILE = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});
