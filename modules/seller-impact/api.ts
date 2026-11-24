import { timingSafeEqual } from "node:crypto";
import { z, ZodError } from "zod";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { actorOf, sessionPrincipal, type AdminPrincipal } from "@aihot/backend/admin/auth";
import { audit } from "@aihot/backend/audit";
import { config, credential } from "@aihot/backend/config";
import { sql } from "@aihot/backend/db";
import { enqueueOn } from "@aihot/backend/jobs/queue";
import { sha256, stableJson } from "@aihot/backend/lib/ids";
import { assessmentQueue } from "./assessment.ts";
import { alertFingerprintInput, calculateImpactScore, calculatePriority, calculateUrgency, impactEventBase, impactEventKey, isIsoCalendarDate } from "./domain.ts";
import { currentReadiness } from "./readiness.ts";
import { adminOverview, assessmentById, isoDate, listAssessments } from "./repository.ts";
import { sensitiveWarnings } from "./redaction.ts";
import {
  BUSINESS_DIMENSIONS, EVIDENCE_LEVELS, MARKETPLACES, REVIEW_STATUSES,
  type BusinessDimension, type EvidenceLevel, type Marketplace, type ReviewStatus,
} from "./types.ts";

type AdminFn = (req: FastifyRequest, reply: FastifyReply, admin: AdminPrincipal) => Promise<unknown>;

function gateAccepted(req: FastifyRequest): boolean {
  if (process.env.SELLER_RADAR_REQUIRE_GATE !== "true") return true;
  const expected = credential("auth", "SELLER_RADAR_GATE_TOKEN");
  const given = req.headers["x-seller-radar-gate"];
  if (!expected || typeof given !== "string") return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

function adminRoute(fn: AdminFn) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "no-store");
    const admin = await sessionPrincipal(req.headers.cookie);
    if (!admin) return reply.code(401).send({ code: "unauthorized", detail: "Sign in to the admin first." });
    if (!gateAccepted(req)) return reply.code(403).send({ code: "site_gate_required", detail: "The full-site authentication gate is required." });
    if (req.method !== "GET" && req.method !== "HEAD" && req.headers["x-csrf-token"] !== admin.csrf) {
      return reply.code(403).send({ code: "forbidden", detail: "Missing or stale CSRF token." });
    }
    try {
      return await fn(req, reply, admin);
    } catch (error) {
      if (error instanceof ZodError) return reply.code(400).send({ code: "invalid_request", detail: error.issues.map((issue) => `${issue.path.join(".") || "请求"}: ${issue.message}`).join("; ").slice(0, 300) });
      if ((error as { code?: string }).code === "23505") return reply.code(409).send({ code: "conflict", detail: "这份脱敏通知已经提交过。" });
      req.log.error({ err: error, path: req.url.split("?")[0] }, "seller impact admin error");
      return reply.code(503).send({ code: "temporarily_unavailable", detail: "暂时不可用，请稍后重试。" });
    }
  };
}

function query(req: FastifyRequest): URLSearchParams {
  const raw = req.raw.url ?? "";
  const index = raw.indexOf("?");
  return new URLSearchParams(index >= 0 ? raw.slice(index + 1) : "");
}

function filters(req: FastifyRequest) {
  const q = query(req);
  const marketplace = q.get("marketplace") || null;
  const reviewStatus = q.get("reviewStatus") || null;
  const businessDimension = q.get("businessDimension") || null;
  const evidenceLevel = q.get("evidenceLevel") || null;
  if (marketplace && !MARKETPLACES.includes(marketplace as Marketplace)) throw new Error("invalid marketplace");
  if (reviewStatus && !REVIEW_STATUSES.includes(reviewStatus as ReviewStatus)) throw new Error("invalid review status");
  if (businessDimension && !BUSINESS_DIMENSIONS.includes(businessDimension as BusinessDimension)) throw new Error("invalid business dimension");
  if (evidenceLevel && !EVIDENCE_LEVELS.includes(evidenceLevel as EvidenceLevel)) throw new Error("invalid evidence level");
  return {
    marketplace: marketplace as Marketplace | null,
    windowDays: Math.min(Math.max(Number(q.get("windowDays")) || 30, 1), 365),
    minimumPriority: Math.min(Math.max(Number(q.get("minimumPriority")) || 0, 0), 100),
    reviewStatus: reviewStatus as ReviewStatus | null,
    businessDimension: businessDimension as BusinessDimension | null,
    evidenceLevel: evidenceLevel as EvidenceLevel | null,
  };
}

const noticeSchema = z.object({
  title: z.string().trim().min(3).max(200),
  redactedText: z.string().trim().min(20).max(30_000),
  marketplaces: z.array(z.enum(MARKETPLACES)).min(1).max(12),
}).strict();

const scoresSchema = z.object({
  profitCost: z.number().int().min(0).max(5), accountCompliance: z.number().int().min(0).max(5),
  trafficRevenue: z.number().int().min(0).max(5), inventoryOperations: z.number().int().min(0).max(5), scope: z.number().int().min(0).max(5),
}).strict();

const calendarDateSchema = z.string().refine(isIsoCalendarDate, "必须是真实的 YYYY-MM-DD 日期");
const actionSchema = z.object({ action: z.string().trim().min(2).max(300), deadline: calendarDateSchema.nullable(), rationale: z.string().trim().min(2).max(300) }).strict();
const reviewSchema = z.object({
  decision: z.enum(["approve", "correct", "reject"]),
  reason: z.string().trim().min(2).max(500),
  correction: z.object({
    change: z.string().trim().min(5).max(500).optional(),
    marketplaces: z.array(z.enum(MARKETPLACES)).min(1).max(12).optional(),
    effectiveDate: calendarDateSchema.nullable().optional(),
    affectedSellers: z.string().trim().min(2).max(500).optional(),
    operatingImpact: z.string().trim().min(2).max(1000).optional(),
    businessDimensions: z.array(z.enum(BUSINESS_DIMENSIONS)).min(1).max(6).optional(),
    scores: scoresSchema.optional(),
    actions: z.array(actionSchema).max(6).optional(),
  }).strict().optional(),
}).strict();

export function registerImpactApi(app: FastifyInstance): void {
  app.get("/api/site/seller-impact", async (req, reply) => {
    try {
      const parsed = filters(req);
      const wantsPrivate = query(req).get("includePrivate") === "1";
      const admin = wantsPrivate && gateAccepted(req) ? await sessionPrincipal(req.headers.cookie) : null;
      const includePrivate = !!admin;
      const readiness = currentReadiness();
      const body = {
        status: readiness.status,
        notice: readiness.status === "READY" ? "已通过样本校准与连续运行验收。" : `校准中：${readiness.missing.join("；")}`,
        privateIncluded: includePrivate,
        items: await listAssessments(parsed, includePrivate),
        filters: parsed,
      };
      return reply.header("Cache-Control", includePrivate ? "private, no-store" : "private, max-age=30").send(body);
    } catch (error) {
      return reply.code(400).send({ code: "invalid_request", detail: String((error as Error).message).slice(0, 200) });
    }
  });

  app.get("/api/admin/seller-impact", adminRoute(async () => ({ readiness: currentReadiness(), ...(await adminOverview()) })));

  app.post("/api/admin/seller-impact/notices", adminRoute(async (req, reply, admin) => {
    const input = noticeSchema.parse(req.body);
    const warnings = [...new Set([...sensitiveWarnings(input.title), ...sensitiveWarnings(input.redactedText)])];
    if (warnings.length) return reply.code(400).send({ code: "redaction_required", detail: `仍检测到可能的敏感字段：${warnings.join("、")}。请在浏览器预览中继续脱敏。` });
    const marketplaces = [...new Set(input.marketplaces)].sort() as Marketplace[];
    const digest = sha256(stableJson({ redactedText: input.redactedText, marketplaces }));
    const [row] = await sql<{ id: number }[]>`
      INSERT INTO seller_impact_private_notices (title, redacted_text, marketplaces, content_sha256, created_by)
      VALUES (${input.title}, ${input.redactedText}, ${marketplaces}, ${digest}, ${actorOf(admin)}) RETURNING id`;
    await audit(actorOf(admin), "seller-impact.notice.create", `seller-impact-notice:${row!.id}`, "提交经浏览器确认的脱敏通知", null,
      { id: row!.id, title: input.title, marketplaces, contentSha256: digest, characters: input.redactedText.length }, { requestId: req.id });
    if (config.modelCallsEnabled) await enqueueOn(assessmentQueue, { kind: "private", id: row!.id }, { singletonKey: `private:${row!.id}` });
    return reply.code(201).send({ id: row!.id, status: config.modelCallsEnabled ? "queued" : "pending_model_enable" });
  }));

  app.patch("/api/admin/seller-impact/assessments/:id", adminRoute(async (req, reply, admin) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isSafeInteger(id) || id <= 0) return reply.code(404).send({ code: "not_found", detail: "评估不存在。" });
    const input = reviewSchema.parse(req.body);
    const before = await assessmentById(id);
    if (!before) return reply.code(404).send({ code: "not_found", detail: "评估不存在。" });
    if (input.decision === "correct" && !input.correction) return reply.code(400).send({ code: "invalid_request", detail: "修正时必须提供 correction。" });
    const c = input.correction;
    const scores = c?.scores ?? before.scores;
    const impact = calculateImpactScore(scores);
    const oldDate = isoDate(before.effective_date);
    const effectiveDate = c && "effectiveDate" in c ? c.effectiveDate ?? null : oldDate;
    const marketplaces = c?.marketplaces ? [...new Set(c.marketplaces)].sort() as Marketplace[] : before.marketplaces;
    const actions = c?.actions ?? before.actions;
    const eventBase = impactEventBase(before.event_key, before.marketplaces, oldDate);
    const eventKey = impactEventKey(eventBase, marketplaces, effectiveDate);
    const affectedSellers = c?.affectedSellers ?? before.affected_sellers;
    const alertFingerprint = sha256(stableJson(alertFingerprintInput({ eventKey, marketplaces, effectiveDate, affectedSellers, actions })));
    const urgency = calculateUrgency(effectiveDate);
    const status: ReviewStatus = input.decision === "approve" ? "approved" : input.decision === "reject" ? "rejected" : "corrected";
    const [after] = await sql.begin(async (tx) => {
      const rows = await tx<{ id: number; review_status: ReviewStatus; updated_at: Date }[]>`
        UPDATE seller_impact_assessments SET
          change_summary = ${c?.change ?? before.change_summary}, marketplaces = ${marketplaces},
          effective_date = ${effectiveDate}, affected_sellers = ${affectedSellers}, event_key = ${eventKey},
          operating_impact = ${c?.operatingImpact ?? before.operating_impact},
          business_dimensions = ${c?.businessDimensions ?? before.business_dimensions}, scores = ${tx.json(scores as never)},
          impact_score = ${impact}, urgency = ${urgency}, priority = ${calculatePriority(impact, urgency)},
          actions = ${tx.json(actions as never)}, review_status = ${status}, alert_fingerprint = ${alertFingerprint},
          review_reasons = ${status === "approved" ? [] : before.review_reasons}, alert_eligible = false,
          reviewed_by = ${actorOf(admin)}, reviewed_at = now(), updated_at = now()
        WHERE id = ${id} RETURNING id, review_status, updated_at`;
      await audit(actorOf(admin), `seller-impact.assessment.${input.decision}`, `seller-impact-assessment:${id}`, input.reason,
        { id: before.id, reviewStatus: before.review_status, priority: before.priority, marketplaces: before.marketplaces, effectiveDate: before.effective_date },
        { id, reviewStatus: status, impactScore: impact, urgency, priority: calculatePriority(impact, urgency), marketplaces, effectiveDate, eventKey },
        { requestId: req.id, db: tx });
      return rows;
    });
    return reply.send({ id: after!.id, reviewStatus: after!.review_status, updatedAt: after!.updated_at.toISOString() });
  }));
}
