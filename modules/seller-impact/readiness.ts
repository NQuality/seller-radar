import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { REPO_ROOT } from "@aihot/backend/config";
import type { ReadinessMetrics, ReadinessResult } from "./types.ts";

const nonnegativeInteger = z.number().int().nonnegative();
const ratio = z.number().min(0).max(1);
const readinessMetricsSchema = z.object({
  sampleCount: nonnegativeInteger,
  developmentCount: nonnegativeInteger,
  holdoutCount: nonnegativeInteger,
  holdoutCoversNorthAmerica: z.boolean(),
  holdoutCoversEurope: z.boolean(),
  holdoutHighImpactOfficialCount: nonnegativeInteger,
  highImpactOfficialRecall: ratio,
  selectionPrecision: ratio,
  marketplaceAccuracy: ratio,
  secondaryInstantAlertFalsePositives: nonnegativeInteger,
  soakDays: nonnegativeInteger,
  duplicateAlerts: nonnegativeInteger,
  secretLeaks: nonnegativeInteger,
  unexplainedBacklog: nonnegativeInteger,
}).strict();

const readinessFileSchema = z.object({
  metrics: readinessMetricsSchema,
  evaluatedAt: z.string().datetime({ offset: true }).nullable(),
  validationErrors: z.array(z.unknown()).optional(),
}).passthrough();

export function evaluateReadiness(metrics: ReadinessMetrics, evaluatedAt: string | null = new Date().toISOString()): ReadinessResult {
  const missing: string[] = [];
  if (metrics.sampleCount < 120 || metrics.developmentCount < 90 || metrics.holdoutCount < 30) missing.push("120 条样本（90 开发集、30 留出集）");
  if (!metrics.holdoutCoversNorthAmerica || !metrics.holdoutCoversEurope) missing.push("留出集同时覆盖北美和欧洲");
  if (metrics.holdoutHighImpactOfficialCount < 10) missing.push("留出集至少 10 条高影响官方材料");
  if (metrics.highImpactOfficialRecall < 1) missing.push("高影响 T1 官方材料召回率 100%");
  if (metrics.selectionPrecision < 0.9) missing.push("精选准确率不低于 90%");
  if (metrics.marketplaceAccuracy < 0.95) missing.push("市场标签准确率不低于 95%");
  if (metrics.secondaryInstantAlertFalsePositives > 0) missing.push("即时提醒无二手消息误报");
  if (metrics.soakDays < 7) missing.push("本地连续运行 7 天");
  if (metrics.duplicateAlerts > 0) missing.push("连续运行无重复提醒");
  if (metrics.secretLeaks > 0) missing.push("连续运行无密钥泄露");
  if (metrics.unexplainedBacklog > 0) missing.push("连续运行无未解释任务堆积");
  return { status: missing.length ? "PROVISIONAL" : "READY", missing, metrics, evaluatedAt };
}

export function readinessFile(): string {
  return path.resolve(REPO_ROOT, process.env.SELLER_IMPACT_READINESS_FILE || ".data/seller-impact/readiness.json");
}

export function currentReadiness(): ReadinessResult {
  const file = readinessFile();
  if (!existsSync(file)) return { status: "PROVISIONAL", missing: ["尚未生成校准与连续运行验收记录"], metrics: null, evaluatedAt: null };
  try {
    const parsed = readinessFileSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    if (Array.isArray(parsed.validationErrors) && parsed.validationErrors.length > 0) {
      return { status: "HOLD", missing: ["校准输入校验失败，需修正后重新生成验收记录"], metrics: parsed.metrics, evaluatedAt: parsed.evaluatedAt };
    }
    return evaluateReadiness(parsed.metrics, parsed.evaluatedAt);
  } catch {
    return { status: "HOLD", missing: ["验收记录格式无效，需人工检查"], metrics: null, evaluatedAt: null };
  }
}
