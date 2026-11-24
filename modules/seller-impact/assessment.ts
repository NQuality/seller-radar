import { z } from "zod";
import { config } from "@aihot/backend/config";
import { sql, type Db } from "@aihot/backend/db";
import { modelFor } from "@aihot/backend/editorial/models";
import { enqueueOn } from "@aihot/backend/jobs/queue";
import { sha256, stableJson } from "@aihot/backend/lib/ids";
import { chatJson } from "@aihot/backend/providers/llm";
import { completeReceipt } from "@aihot/backend/providers/receipts";
import { listedArticleCondition } from "@aihot/backend/publication/scope";
import { assertDailyModelBudget } from "./budget.ts";
import { alertFingerprintInput, beijingDate, combineIndependentAssessments, impactEventKey, isIsoCalendarDate } from "./domain.ts";
import { IMPACT_PROMPT_VERSION, impactSystemPrompt, impactUserPrompt } from "./prompt.ts";
import { BUSINESS_DIMENSIONS, MARKETPLACES, type EvidenceLevel, type Marketplace } from "./types.ts";
import type { ModuleQueue } from "@aihot/backend/modules";

const date = z.string().refine(isIsoCalendarDate, "must be a real YYYY-MM-DD calendar date").nullable();
export const impactExtractionSchema = z.object({
  change: z.string().trim().min(5).max(500),
  marketplaces: z.array(z.enum(MARKETPLACES)).min(1).max(MARKETPLACES.length),
  effectiveDate: date,
  affectedSellers: z.string().trim().min(2).max(500),
  businessDimensions: z.array(z.enum(BUSINESS_DIMENSIONS)).min(1).max(BUSINESS_DIMENSIONS.length),
  scores: z.object({
    profitCost: z.number().int().min(0).max(5),
    accountCompliance: z.number().int().min(0).max(5),
    trafficRevenue: z.number().int().min(0).max(5),
    inventoryOperations: z.number().int().min(0).max(5),
    scope: z.number().int().min(0).max(5),
  }).strict(),
  operatingImpact: z.string().trim().min(2).max(1000),
  actions: z.array(z.object({ action: z.string().trim().min(2).max(300), deadline: date, rationale: z.string().trim().min(2).max(300) }).strict()).max(6),
  evidenceQuote: z.string().trim().min(1).max(1200),
}).strict();

export type AssessmentJob = { kind: "article"; id: string } | { kind: "private"; id: number };

interface AssessmentInput {
  kind: "public_article" | "private_notice";
  targetKey: string;
  articleId: string | null;
  noticeId: number | null;
  revision: number;
  title: string;
  sourceTitle: string;
  text: string;
  sourceName: string;
  evidenceLevel: EvidenceLevel;
  url: string | null;
  marketHints: Marketplace[];
  factId: number | null;
}

function evidenceLevel(tier: string, participation: string): EvidenceLevel {
  if (participation === "hot_signal") return "COMMUNITY";
  if (tier === "T1") return "T1";
  if (tier === "T1_5") return "T1_5";
  return "T2";
}

function marketHints(tags: string[]): Marketplace[] {
  return tags.flatMap((tag) => {
    const value = tag.startsWith("市场:") ? tag.slice(3) : "";
    return MARKETPLACES.includes(value as Marketplace) ? [value as Marketplace] : [];
  });
}

async function loadInput(job: AssessmentJob): Promise<AssessmentInput | null> {
  if (job.kind === "private") {
    const [row] = await sql<{ id: number; title: string; redacted_text: string; marketplaces: Marketplace[]; revision: number }[]>`
      SELECT id, title, redacted_text, marketplaces, revision FROM seller_impact_private_notices
      WHERE id = ${job.id} AND status <> 'rejected'`;
    return row ? {
      kind: "private_notice", targetKey: String(row.id), articleId: null, noticeId: row.id, revision: row.revision,
      title: row.title, sourceTitle: row.title, text: row.redacted_text, sourceName: "Seller Central 私有通知", evidenceLevel: "PRIVATE",
      url: null, marketHints: row.marketplaces, factId: null,
    } : null;
  }
  const [row] = await sql<{
    id: string; revision: number; original_title: string; public_title: string; body_text: string | null; excerpt: string | null;
    url: string; fact_id: number | null; source_name: string; tier: string; participation_mode: string; source_tags: string[];
  }[]>`
    SELECT a.id, a.revision, a.title AS original_title, p.title AS public_title, a.body_text, a.excerpt,
           p.url, p.fact_id, s.name AS source_name, s.tier, s.participation_mode, s.tags AS source_tags
    FROM articles a JOIN publications p ON p.article_id = a.id JOIN sources s ON s.id = a.source_id
    WHERE a.id = ${job.id} AND ${listedArticleCondition(sql`a.id`, new Date())}`;
  if (!row) return null;
  return {
    kind: "public_article", targetKey: row.id, articleId: row.id, noticeId: null, revision: row.revision,
    title: row.public_title || row.original_title,
    sourceTitle: row.original_title,
    // Evidence quotes must come from source material. `p.summary` is model-written publication copy,
    // so including it here would let a generated sentence pass the continuous-original-evidence gate.
    text: [row.original_title, row.excerpt, row.body_text].filter(Boolean).join("\n\n").slice(0, 24_000),
    sourceName: row.source_name, evidenceLevel: evidenceLevel(row.tier, row.participation_mode), url: row.url,
    marketHints: marketHints(row.source_tags), factId: row.fact_id,
  };
}

async function extract(input: AssessmentInput, judge: "a" | "b") {
  await assertDailyModelBudget();
  const model = await modelFor("sellerImpact");
  return chatJson({
    model,
    purpose: `seller_impact_extract_${judge}`,
    subject: `${input.kind}:${input.targetKey}:r${input.revision}`,
    promptVersion: IMPACT_PROMPT_VERSION,
    system: impactSystemPrompt(),
    user: impactUserPrompt({
      title: input.sourceTitle, text: input.text, sourceName: input.sourceName, evidenceLevel: input.evidenceLevel,
      url: input.url, marketHints: input.marketHints, today: beijingDate(),
    }),
    schema: impactExtractionSchema,
    temperature: 0.2,
    maxTokens: 1800,
    attemptTag: `judge-${judge}`,
  });
}

export async function assess(job: AssessmentJob): Promise<{ id: number; alertEligible: boolean } | { skipped: string }> {
  if (!config.modelCallsEnabled) return { skipped: "model calls disabled" };
  const input = await loadInput(job);
  if (!input || !input.text.trim()) return { skipped: "input unavailable" };
  const [existing] = await sql<{ id: number }[]>`
    SELECT id FROM seller_impact_assessments
    WHERE target_kind = ${input.kind} AND target_key = ${input.targetKey} AND input_revision = ${input.revision}`;
  if (existing) return { skipped: "revision already assessed" };
  if (input.noticeId) await sql`UPDATE seller_impact_private_notices SET status = 'assessing', updated_at = now() WHERE id = ${input.noticeId}`;
  const first = await extract(input, "a");
  const second = await extract(input, "b");
  const combined = combineIndependentAssessments(first.data, second.data, { evidenceLevel: input.evidenceLevel, sourceText: input.text });
  const eventBase = input.factId ? `fact:${input.factId}` : `${input.kind}:${input.targetKey}`;
  const eventKey = impactEventKey(eventBase, combined.marketplaces, combined.effectiveDate);
  const fingerprint = sha256(stableJson(alertFingerprintInput({
    eventKey,
    marketplaces: combined.marketplaces,
    effectiveDate: combined.effectiveDate,
    affectedSellers: combined.affectedSellers,
    actions: combined.actions,
  })));
  const id = await sql.begin(async (tx) => {
    const [row] = await tx<{ id: number }[]>`
      INSERT INTO seller_impact_assessments (
        target_kind, target_key, article_id, notice_id, input_revision, event_key, title, change_summary,
        marketplaces, effective_date, affected_sellers, operating_impact, business_dimensions, evidence_level, evidence_quote,
        evidence_url, judge_a, judge_b, scores, impact_score, urgency, priority, actions, review_status,
        review_reasons, alert_eligible, alert_fingerprint
      ) VALUES (
        ${input.kind}, ${input.targetKey}, ${input.articleId}, ${input.noticeId}, ${input.revision}, ${eventKey}, ${input.title}, ${combined.change},
        ${combined.marketplaces}, ${combined.effectiveDate}, ${combined.affectedSellers}, ${combined.operatingImpact}, ${combined.businessDimensions}, ${input.evidenceLevel},
        ${combined.evidenceQuote}, ${input.url}, ${tx.json(first.data)}, ${tx.json(second.data)}, ${tx.json(combined.scores as never)},
        ${combined.impactScore}, ${combined.urgency}, ${combined.priority}, ${tx.json(combined.actions as never)}, ${combined.reviewStatus},
        ${combined.reviewReasons}, ${combined.alertEligible}, ${fingerprint}
      )
      ON CONFLICT (target_kind, target_key, input_revision) DO UPDATE SET
        event_key = EXCLUDED.event_key, title = EXCLUDED.title, change_summary = EXCLUDED.change_summary,
        marketplaces = EXCLUDED.marketplaces, effective_date = EXCLUDED.effective_date, affected_sellers = EXCLUDED.affected_sellers,
        operating_impact = EXCLUDED.operating_impact,
        business_dimensions = EXCLUDED.business_dimensions, evidence_level = EXCLUDED.evidence_level, evidence_quote = EXCLUDED.evidence_quote,
        evidence_url = EXCLUDED.evidence_url, judge_a = EXCLUDED.judge_a, judge_b = EXCLUDED.judge_b, scores = EXCLUDED.scores,
        impact_score = EXCLUDED.impact_score, urgency = EXCLUDED.urgency, priority = EXCLUDED.priority, actions = EXCLUDED.actions,
        review_status = EXCLUDED.review_status, review_reasons = EXCLUDED.review_reasons, alert_eligible = EXCLUDED.alert_eligible,
        alert_fingerprint = EXCLUDED.alert_fingerprint, updated_at = now()
      RETURNING id`;
    if (input.noticeId) await tx`UPDATE seller_impact_private_notices SET status = 'assessed', updated_at = now() WHERE id = ${input.noticeId}`;
    await completeReceipt(tx, first.receiptId);
    await completeReceipt(tx, second.receiptId);
    if (combined.alertEligible) await enqueueOn(deliveryQueue, { assessmentId: row!.id }, {}, tx);
    return row!.id;
  }) as number;
  return { id, alertEligible: combined.alertEligible };
}

export async function enqueuePending(): Promise<{ articles: number; notices: number }> {
  if (!config.modelCallsEnabled) return { articles: 0, notices: 0 };
  const [articles, notices] = await Promise.all([
    sql<{ id: string }[]>`
      SELECT p.article_id AS id FROM publications p JOIN articles a ON a.id = p.article_id
      WHERE ${listedArticleCondition(sql`a.id`, new Date())} AND NOT EXISTS (
        SELECT 1 FROM seller_impact_assessments s WHERE s.target_kind = 'public_article' AND s.target_key = p.article_id AND s.input_revision = a.revision
      ) ORDER BY p.timeline_at DESC LIMIT 100`,
    sql<{ id: number }[]>`
      SELECT n.id FROM seller_impact_private_notices n WHERE n.status IN ('pending', 'assessing') AND NOT EXISTS (
        SELECT 1 FROM seller_impact_assessments s WHERE s.target_kind = 'private_notice' AND s.notice_id = n.id AND s.input_revision = n.revision
      ) ORDER BY n.id LIMIT 50`,
  ]);
  for (const row of articles) await enqueueOn(assessmentQueue, { kind: "article", id: row.id }, { singletonKey: `article:${row.id}` });
  for (const row of notices) await enqueueOn(assessmentQueue, { kind: "private", id: row.id }, { singletonKey: `private:${row.id}` });
  return { articles: articles.length, notices: notices.length };
}

export const assessmentQueue: ModuleQueue<AssessmentJob> = {
  name: "seller-impact.assess",
  options: { policy: "short", retryLimit: 4, retryDelay: 60, retryBackoff: true, expireInSeconds: 600 },
  worker: { batchSize: 1, localConcurrency: 1, pollingIntervalSeconds: 5 },
  run: async (jobs) => Promise.all(jobs.map(assess)),
};

// Assigned by delivery.ts after both modules initialize; avoids a cycle through queue declarations.
export let deliveryQueue: ModuleQueue<{ assessmentId: number }>;
export function bindDeliveryQueue(queue: ModuleQueue<{ assessmentId: number }>): void {
  deliveryQueue = queue;
}

export async function enqueueArticle(articleId: string, tx?: Db): Promise<void> {
  if (config.modelCallsEnabled) await enqueueOn(assessmentQueue, { kind: "article", id: articleId }, { singletonKey: `article:${articleId}` }, tx);
}
