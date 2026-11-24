import { sql, type Db } from "@aihot/backend/db";
import { listedArticleCondition } from "@aihot/backend/publication/scope";
import type {
  ActionItem, BusinessDimension, EvidenceLevel, ImpactAssessment, ImpactScores, Marketplace, ReviewStatus,
} from "./types.ts";

interface AssessmentRow {
  id: number;
  target_kind: "public_article" | "private_notice";
  title: string;
  change_summary: string;
  marketplaces: Marketplace[];
  effective_date: string | Date | null;
  affected_sellers: string;
  operating_impact: string;
  business_dimensions: BusinessDimension[];
  evidence_level: EvidenceLevel;
  evidence_quote: string;
  evidence_url: string | null;
  scores: ImpactScores;
  impact_score: number;
  urgency: number;
  priority: number;
  actions: ActionItem[];
  review_status: ReviewStatus;
  review_reasons: string[];
  alert_eligible: boolean;
  created_at: Date;
  updated_at: Date;
}

export const isoDate = (value: string | Date | null): string | null => {
  if (!value) return null;
  if (typeof value === "string") return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
};

export function assessmentView(row: AssessmentRow): ImpactAssessment {
  return {
    id: row.id,
    targetKind: row.target_kind,
    title: row.title,
    change: row.change_summary,
    marketplaces: row.marketplaces,
    effectiveDate: isoDate(row.effective_date),
    affectedSellers: row.affected_sellers,
    operatingImpact: row.operating_impact,
    businessDimensions: row.business_dimensions,
    evidenceLevel: row.evidence_level,
    evidenceQuote: row.evidence_quote,
    evidenceUrl: row.evidence_url,
    scores: row.scores,
    impactScore: Number(row.impact_score),
    urgency: row.urgency,
    priority: Number(row.priority),
    actions: row.actions,
    reviewStatus: row.review_status,
    reviewReasons: row.review_reasons,
    alertEligible: row.alert_eligible,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export interface ImpactFilters {
  marketplace: Marketplace | null;
  windowDays: number;
  minimumPriority: number;
  reviewStatus: ReviewStatus | null;
  businessDimension: BusinessDimension | null;
  evidenceLevel: EvidenceLevel | null;
}

/** Alias a: newest assessment of a still-available target, before filtering its review status. */
export function currentAssessmentCondition(now = new Date()) {
  return sql`NOT EXISTS (
    SELECT 1 FROM seller_impact_assessments newer
    WHERE newer.target_kind = a.target_kind AND newer.target_key = a.target_key
      AND (newer.input_revision, newer.id) > (a.input_revision, a.id)
  ) AND (
    (a.target_kind = 'public_article' AND ${listedArticleCondition(sql`a.article_id`, now)})
    OR (a.target_kind = 'private_notice' AND EXISTS (
      SELECT 1 FROM seller_impact_private_notices n WHERE n.id = a.notice_id AND n.status <> 'rejected'
    ))
  )`;
}

export async function listAssessments(filters: ImpactFilters, includePrivate: boolean, limit = 100, deduplicateEvents = true): Promise<ImpactAssessment[]> {
  const since = new Date(Date.now() - filters.windowDays * 86_400_000);
  const rows = await sql<AssessmentRow[]>`
    WITH current_target AS (
      SELECT a.* FROM seller_impact_assessments a
      WHERE ${currentAssessmentCondition()} AND (${includePrivate} OR a.target_kind = 'public_article')
    ), current_event AS (
      SELECT current_target.*,
             row_number() OVER (
               PARTITION BY event_key
               ORDER BY CASE review_status WHEN 'corrected' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
                        CASE evidence_level WHEN 'T1' THEN 0 WHEN 'T1_5' THEN 1 WHEN 'T2' THEN 2 WHEN 'COMMUNITY' THEN 3 ELSE 4 END,
                        priority DESC, updated_at DESC, id DESC
             ) AS event_rank
      FROM current_target WHERE review_status <> 'rejected'
    )
    SELECT id, target_kind, title, change_summary, marketplaces, effective_date, affected_sellers, operating_impact,
           business_dimensions, evidence_level, evidence_quote, evidence_url, scores, impact_score,
           urgency, priority, actions, review_status, review_reasons, alert_eligible, created_at, updated_at
    FROM current_event
    WHERE (${deduplicateEvents} = false OR event_rank = 1)
      AND (${includePrivate} OR target_kind = 'public_article')
      AND updated_at >= ${since}
      AND priority >= ${filters.minimumPriority}
      AND (${filters.marketplace}::text IS NULL OR ${filters.marketplace} = ANY(marketplaces))
      AND (${filters.reviewStatus}::text IS NULL OR review_status = ${filters.reviewStatus})
      AND (${filters.businessDimension}::text IS NULL OR ${filters.businessDimension} = ANY(business_dimensions))
      AND (${filters.evidenceLevel}::text IS NULL OR evidence_level = ${filters.evidenceLevel})
    ORDER BY priority DESC, effective_date NULLS LAST, updated_at DESC, id DESC
    LIMIT ${Math.min(Math.max(limit, 1), 200)}`;
  return rows.map(assessmentView);
}

export async function adminOverview(): Promise<{
  counts: Record<string, number>;
  assessments: ImpactAssessment[];
  notices: Array<{ id: number; title: string; marketplaces: Marketplace[]; status: string; createdAt: string }>;
}> {
  const [counts, assessments, notices] = await Promise.all([
    sql<{ review_status: string; count: number }[]>`
      WITH current_target AS (
        SELECT DISTINCT ON (target_kind, target_key) review_status
        FROM seller_impact_assessments
        ORDER BY target_kind, target_key, input_revision DESC, id DESC
      )
      SELECT review_status, count(*)::int AS count FROM current_target GROUP BY review_status`,
    listAssessments({
      marketplace: null, windowDays: 90, minimumPriority: 0, reviewStatus: null,
      businessDimension: null, evidenceLevel: null,
    }, true, 100, false),
    sql<{ id: number; title: string; marketplaces: Marketplace[]; status: string; created_at: Date }[]>`
      SELECT id, title, marketplaces, status, created_at FROM seller_impact_private_notices ORDER BY id DESC LIMIT 50`,
  ]);
  return {
    counts: Object.fromEntries(counts.map((row) => [row.review_status, row.count])),
    assessments,
    notices: notices.map((row) => ({ id: row.id, title: row.title, marketplaces: row.marketplaces, status: row.status, createdAt: row.created_at.toISOString() })),
  };
}

export async function pendingReviewCount(): Promise<number> {
  const [row] = await sql<{ count: number }[]>`
    WITH current_target AS (
      SELECT DISTINCT ON (target_kind, target_key) review_status
      FROM seller_impact_assessments
      ORDER BY target_kind, target_key, input_revision DESC, id DESC
    )
    SELECT count(*)::int AS count FROM current_target WHERE review_status = 'pending'`;
  return row?.count ?? 0;
}

export async function assessmentById(id: number, db: Db = sql): Promise<(AssessmentRow & { event_key: string; alert_fingerprint: string }) | null> {
  const [row] = await db<(AssessmentRow & { event_key: string; alert_fingerprint: string })[]>`
    SELECT id, target_kind, title, change_summary, marketplaces, effective_date, affected_sellers, operating_impact,
           business_dimensions, evidence_level, evidence_quote, evidence_url, scores, impact_score,
           urgency, priority, actions, review_status, review_reasons, alert_eligible, created_at, updated_at,
           event_key, alert_fingerprint
    FROM seller_impact_assessments a WHERE id = ${id} AND ${currentAssessmentCondition()}`;
  return row ?? null;
}
