import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { REPO_ROOT } from "@aihot/backend/config";
import { evaluateReadiness } from "../modules/seller-impact/readiness.ts";
import { MARKETPLACES, type Marketplace, type ReadinessMetrics } from "../modules/seller-impact/types.ts";

const calibrationRowSchema = z.object({
  caseId: z.string().trim().min(1),
  sourceFacts: z.object({ sourceTier: z.enum(["T1", "T1_5", "T2"]) }).passthrough(),
  samplingContext: z.object({ benchmarkSplit: z.enum(["development", "holdout"]) }).passthrough(),
  gold: z.object({ decision: z.enum(["select", "reject", "either"]) }).passthrough(),
  impactGold: z.object({
    regions: z.array(z.enum(["NA", "EU"])),
    highImpactOfficial: z.boolean(),
    marketplaces: z.array(z.enum(MARKETPLACES)).min(1),
  }).passthrough(),
  observed: z.object({
    selected: z.boolean(),
    marketplaces: z.array(z.enum(MARKETPLACES)).min(1),
    instantAlert: z.boolean(),
  }).passthrough(),
}).passthrough();

const soakSchema = z.object({
  soakDays: z.number().int().nonnegative(),
  duplicateAlerts: z.number().int().nonnegative(),
  secretLeaks: z.number().int().nonnegative(),
  unexplainedBacklog: z.number().int().nonnegative(),
}).strict();

export type CalibrationRow = z.infer<typeof calibrationRowSchema>;
export type SoakRecord = z.infer<typeof soakSchema>;

const exactSet = <T extends string>(left: T[], right: T[]) => {
  const a = [...new Set(left)].sort();
  const b = [...new Set(right)].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
};

export function calibrationMetrics(inputRows: unknown[], inputSoak: unknown): { metrics: ReadinessMetrics; errors: string[] } {
  const errors: string[] = [];
  const ids = new Set<string>();
  const rows: CalibrationRow[] = [];
  for (const [index, input] of inputRows.entries()) {
    const parsed = calibrationRowSchema.safeParse(input);
    if (!parsed.success) {
      errors.push(`第 ${index + 1} 条校准资料无效：${parsed.error.issues.map((issue) => `${issue.path.join(".") || "row"} ${issue.message}`).join("；")}`);
      continue;
    }
    const row = parsed.data;
    if (ids.has(row.caseId)) {
      errors.push(`第 ${index + 1} 条 caseId 重复：${row.caseId}。`);
      continue;
    }
    ids.add(row.caseId);
    rows.push(row);
  }
  const parsedSoak = soakSchema.safeParse(inputSoak);
  if (!parsedSoak.success) errors.push(`连续运行记录无效：${parsedSoak.error.issues.map((issue) => `${issue.path.join(".") || "soak"} ${issue.message}`).join("；")}`);
  const soak: SoakRecord = parsedSoak.success
    ? parsedSoak.data
    : { soakDays: 0, duplicateAlerts: 0, secretLeaks: 0, unexplainedBacklog: 0 };
  const development = rows.filter((row) => row.samplingContext?.benchmarkSplit === "development");
  const holdout = rows.filter((row) => row.samplingContext?.benchmarkSplit === "holdout");
  const officialHigh = holdout.filter((row) => row.sourceFacts.sourceTier === "T1" && row.impactGold.highImpactOfficial);
  const selected = holdout.filter((row) => row.observed.selected && row.gold.decision !== "either");
  const comparableMarkets = holdout.filter((row) => row.impactGold.marketplaces.length > 0);
  const metrics: ReadinessMetrics = {
    sampleCount: rows.length,
    developmentCount: development.length,
    holdoutCount: holdout.length,
    holdoutCoversNorthAmerica: holdout.some((row) => row.impactGold.regions.includes("NA")),
    holdoutCoversEurope: holdout.some((row) => row.impactGold.regions.includes("EU")),
    holdoutHighImpactOfficialCount: officialHigh.length,
    highImpactOfficialRecall: officialHigh.length ? officialHigh.filter((row) => row.observed.selected).length / officialHigh.length : 0,
    selectionPrecision: selected.length ? selected.filter((row) => row.gold.decision === "select").length / selected.length : 0,
    marketplaceAccuracy: comparableMarkets.length
      ? comparableMarkets.filter((row) => exactSet(row.impactGold.marketplaces, row.observed.marketplaces)).length / comparableMarkets.length
      : 0,
    secondaryInstantAlertFalsePositives: holdout.filter((row) => row.observed.instantAlert && row.sourceFacts.sourceTier !== "T1").length,
    soakDays: soak.soakDays,
    duplicateAlerts: soak.duplicateAlerts,
    secretLeaks: soak.secretLeaks,
    unexplainedBacklog: soak.unexplainedBacklog,
  };
  return { metrics, errors };
}

async function main() {
  const { values } = parseArgs({
    options: {
      input: { type: "string", default: ".data/seller-impact/calibration.jsonl" },
      soak: { type: "string", default: ".data/seller-impact/soak.json" },
      output: { type: "string", default: ".data/seller-impact/readiness.json" },
    },
  });
  const input = path.resolve(REPO_ROOT, values.input!);
  const soakFile = path.resolve(REPO_ROOT, values.soak!);
  const output = path.resolve(REPO_ROOT, values.output!);
  const parseErrors: string[] = [];
  const rows: unknown[] = [];
  if (!existsSync(input)) {
    parseErrors.push(`校准文件不存在：${values.input}。先复制 industry/seller-impact-calibration.example.jsonl。`);
  } else {
    for (const [index, line] of readFileSync(input, "utf8").split(/\r?\n/).entries()) {
      if (!line.trim() || line.trim().startsWith("//")) continue;
      try { rows.push(JSON.parse(line)); }
      catch { parseErrors.push(`校准文件第 ${index + 1} 行不是合法 JSON。`); }
    }
  }
  let soak: unknown = { soakDays: 0, duplicateAlerts: 0, secretLeaks: 0, unexplainedBacklog: 0 };
  if (existsSync(soakFile)) {
    try { soak = JSON.parse(readFileSync(soakFile, "utf8")); }
    catch { parseErrors.push(`连续运行记录不是合法 JSON：${values.soak}。`); soak = null; }
  }
  const evaluated = calibrationMetrics(rows, soak);
  const errors = [...parseErrors, ...evaluated.errors];
  const { metrics } = evaluated;
  const evaluatedAt = new Date().toISOString();
  const readiness = evaluateReadiness(metrics, evaluatedAt);
  const result = errors.length
    ? { ...readiness, status: "HOLD" as const, missing: ["校准输入校验失败，需修正后重新评估", ...readiness.missing] }
    : readiness;
  mkdirSync(path.dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify({ ...result, validationErrors: errors }, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ status: result.status, missing: result.missing, validationErrors: errors, output: path.relative(REPO_ROOT, output) }));
  if (errors.length) process.exitCode = 1;
}

if (import.meta.main) await main();
