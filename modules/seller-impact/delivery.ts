import { credential } from "@aihot/backend/config";
import { sql } from "@aihot/backend/db";
import { beijingAt } from "@aihot/contracts/time";
import { EDITION_TIMES } from "@aihot/site";
import { dailyEdition } from "@aihot/backend/reports/edition";
import type { ModuleQueue } from "@aihot/backend/modules";
import type { Finding } from "@aihot/backend/notify/feishu";
import { postWebhook } from "@aihot/backend/notify/feishu";
import { beijingDate } from "./domain.ts";
import { currentReadiness } from "./readiness.ts";
import { assessmentById, currentAssessmentCondition, isoDate } from "./repository.ts";

type DeliveryMode = "off" | "test" | "live";

function deliveryMode(): DeliveryMode {
  const value = process.env.SELLER_IMPACT_FEISHU_MODE;
  return value === "test" || value === "live" ? value : "off";
}

function destination(mode: Exclude<DeliveryMode, "off">): string | null {
  return credential("integrations", mode === "live" ? "FEISHU_SELLER_RADAR_WEBHOOK_URL" : "FEISHU_SELLER_RADAR_TEST_WEBHOOK_URL");
}

function markdown(text: string) {
  return { tag: "markdown", content: text };
}

function urgentCard(row: NonNullable<Awaited<ReturnType<typeof assessmentById>>>, mode: Exclude<DeliveryMode, "off">) {
  const actions = row.actions.map((item, index) => `${index + 1}. ${item.action}${item.deadline ? `（${item.deadline} 前）` : ""}`).join("\n");
  return {
    header: { template: "red", title: { tag: "plain_text", content: `${mode === "test" ? "【测试】" : ""}卖家重大变化 · ${row.title}` } },
    elements: [
      markdown(`**变化**：${row.change_summary}\n**市场**：${row.marketplaces.join(" / ")}\n**生效时间**：${isoDate(row.effective_date) ?? "未知"}`),
      markdown(`**受影响对象**：${row.affected_sellers}\n**经营影响**：${row.operating_impact}\n**影响分 / 紧迫度 / 优先级**：${row.impact_score} / ${row.urgency} / ${row.priority}`),
      ...(actions ? [markdown(`**建议动作**\n${actions}`)] : []),
      markdown(`**原始证据**：${row.evidence_quote}${row.evidence_url ? `\n[查看原文](${row.evidence_url})` : ""}`),
    ],
  };
}

async function writeDelivery(input: { kind: "urgent" | "daily"; subjectKey: string; fingerprint: string; card: unknown }) {
  const mode = deliveryMode();
  if (mode === "off") return { status: "disabled" as const };
  const readiness = currentReadiness();
  if (mode === "live" && readiness.status !== "READY") return { status: "gated" as const, readiness: readiness.status };
  const url = destination(mode);
  if (!url) return { status: "unconfigured" as const };
  const [claimed] = await sql<{ id: number }[]>`
    INSERT INTO seller_impact_deliveries (kind, subject_key, fingerprint, mode, payload)
    VALUES (${input.kind}, ${input.subjectKey}, ${input.fingerprint}, ${mode}, ${sql.json(input.card as never)})
    ON CONFLICT (kind, fingerprint, mode) DO NOTHING RETURNING id`;
  if (!claimed) return { status: "duplicate" as const };
  return sendClaimed(claimed.id, url, input.card, 0);
}

async function sendClaimed(id: number, url: string, card: unknown, previousAttempts: number) {
  await sql`UPDATE seller_impact_deliveries SET status = 'sending', attempts = attempts + 1, updated_at = now() WHERE id = ${id}`;
  let result: Awaited<ReturnType<typeof postWebhook>>;
  try {
    result = await postWebhook(url, card);
  } catch (error) {
    result = { status: "unknown", body: String(error instanceof Error ? error.message : error).slice(0, 500) };
  }
  const attempts = previousAttempts + 1;
  const delayMinutes = [5, 30, 120, 360][Math.min(attempts - 1, 3)]!;
  const retryAt = result.status === "failed" && attempts < 5 ? new Date(Date.now() + delayMinutes * 60_000) : null;
  await sql`UPDATE seller_impact_deliveries SET status = ${result.status}, response = ${result.body.slice(0, 1000)},
            retry_at = ${retryAt}, sent_at = ${result.status === "sent" ? new Date() : null}, updated_at = now() WHERE id = ${id}`;
  return { status: result.status, id, retryAt };
}

export async function deliverUrgent(assessmentId: number) {
  const row = await assessmentById(assessmentId);
  if (!row || !row.alert_eligible || row.evidence_level !== "T1" || row.review_status !== "approved") return { status: "ineligible" as const };
  if (Number(row.impact_score) < 80 || !(row.urgency >= 75 || row.scores.accountCompliance === 5)) return { status: "ineligible" as const };
  const mode = deliveryMode();
  if (mode === "off") return { status: "disabled" as const };
  return writeDelivery({ kind: "urgent", subjectKey: `assessment:${row.id}`, fingerprint: row.alert_fingerprint, card: urgentCard(row, mode) });
}

export async function sendDailyBrief(now = new Date()) {
  const day = beijingDate(now);
  const mode = deliveryMode();
  if (mode === "off") return { status: "disabled", count: 0 };
  const [report] = await sql<{ generated_at: Date }[]>`
    SELECT generated_at FROM reports WHERE kind = 'daily' AND key = ${day}`;
  const end = beijingAt(day, EDITION_TIMES.daily);
  const start = new Date(end.getTime() - 86_400_000);
  if (now < end) return { status: "report_pending", count: 0 };
  // Empty public editions intentionally have no report. They must not block reviewed private
  // notices, but a nonempty public edition still waits for its completed report.
  if (!report && (await dailyEdition(day, start, end)).entries.length) return { status: "report_pending", count: 0 };
  const rows = await sql<Array<{
    id: number; title: string; change_summary: string; marketplaces: string[]; priority: number; evidence_level: string; target_kind: string;
  }>>`
    SELECT id, title, change_summary, marketplaces, priority, evidence_level, target_kind
    FROM seller_impact_assessments a
    WHERE ${currentAssessmentCondition(now)} AND review_status IN ('approved', 'corrected')
      AND updated_at >= ${start} AND updated_at <= ${end}
      AND (${!!report} OR target_kind = 'private_notice')
    ORDER BY priority DESC, id DESC LIMIT 12`;
  if (!report && !rows.length) return { status: "report_pending", count: 0 };
  const readiness = currentReadiness();
  const lines = rows.length
    ? rows.map((row, index) => `${index + 1}. **${row.title}**（${Number(row.priority).toFixed(1)} · ${row.marketplaces.join("/")} · ${row.evidence_level}${row.target_kind === "private_notice" ? " · 私有" : ""}）\n${row.change_summary}`).join("\n\n")
    : "过去 24 小时没有已通过审核的新变化。";
  const card = {
    header: { template: "turquoise", title: { tag: "plain_text", content: `${mode === "test" ? "【测试】" : ""}卖家雷达早报 · ${day}` } },
    elements: [markdown(`**状态**：${readiness.status}${report ? "" : " · 本期仅含私有通知"}\n${lines}`), markdown("仅供内部经营判断，关键动作请回到原始证据核对。")],
  };
  return writeDelivery({ kind: "daily", subjectKey: day, fingerprint: `daily:${day}`, card });
}

export async function retryFailedDeliveries() {
  const mode = deliveryMode();
  if (mode === "off") return { retried: 0 };
  const readiness = currentReadiness();
  if (mode === "live" && readiness.status !== "READY") return { retried: 0, gated: readiness.status };
  const url = destination(mode);
  if (!url) return { retried: 0, unconfigured: true };
  const rows = await sql<{ id: number; kind: string; subject_key: string; fingerprint: string; payload: unknown; attempts: number }[]>`
    SELECT id, kind, subject_key, fingerprint, payload, attempts FROM seller_impact_deliveries
    WHERE mode = ${mode} AND status = 'failed' AND retry_at <= now() AND attempts < 5
    ORDER BY retry_at, id LIMIT 20`;
  let retried = 0;
  for (const row of rows) {
    if (row.kind === "urgent") {
      const assessment = await assessmentById(Number(row.subject_key.replace(/^assessment:/, "")));
      if (!assessment || !assessment.alert_eligible || assessment.review_status !== "approved" || assessment.alert_fingerprint !== row.fingerprint) {
        await sql`UPDATE seller_impact_deliveries SET status = 'skipped', retry_at = NULL,
          response = 'Assessment withdrawn, superseded or changed before retry', updated_at = now() WHERE id = ${row.id}`;
        continue;
      }
    }
    await sendClaimed(row.id, url, row.payload, row.attempts);
    retried += 1;
  }
  return { retried };
}

export async function deliveryFindings(): Promise<Finding[]> {
  const [row] = await sql<{ failed: number; unknown: number }[]>`
    SELECT count(*) FILTER (WHERE status = 'failed' AND attempts >= 5)::int AS failed,
           count(*) FILTER (WHERE status = 'unknown')::int AS unknown
    FROM seller_impact_deliveries WHERE created_at > now() - interval '7 days'`;
  const findings: Finding[] = [];
  if ((row?.failed ?? 0) > 0) findings.push({ key: "seller-impact:delivery-failed", level: "today", title: "卖家雷达飞书投递连续失败", impact: `${row!.failed} 条消息达到重试上限。`, action: "核对测试群或正式群 webhook，并在后台检查投递记录。", owner: true });
  if ((row?.unknown ?? 0) > 0) findings.push({ key: "seller-impact:delivery-unknown", level: "today", title: "卖家雷达有送达状态未知的消息", impact: `${row!.unknown} 条消息可能已经送达，为防重复没有自动重试。`, action: "人工核对飞书群后再决定是否补发。", owner: true });
  return findings;
}

export const impactDeliveryQueue: ModuleQueue<{ assessmentId: number }> = {
  name: "seller-impact.deliver",
  options: { policy: "short", retryLimit: 0, expireInSeconds: 300 },
  worker: { batchSize: 1, localConcurrency: 1, pollingIntervalSeconds: 5 },
  run: async (jobs) => Promise.all(jobs.map((job) => deliverUrgent(job.assessmentId))),
};
