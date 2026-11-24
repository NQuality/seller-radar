import type {
  ActionItem, EvidenceLevel, ImpactScores, Marketplace, ModelImpactExtraction, ReviewStatus,
} from "./types.ts";

const DAY = 86_400_000;

export const SCORE_WEIGHTS: Readonly<Record<keyof ImpactScores, number>> = {
  profitCost: 0.30,
  accountCompliance: 0.25,
  trafficRevenue: 0.15,
  inventoryOperations: 0.15,
  scope: 0.15,
};

const SCORE_KEYS = Object.keys(SCORE_WEIGHTS) as Array<keyof ImpactScores>;

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function boundedScore(value: number): number {
  return Math.min(5, Math.max(0, Math.round(value)));
}

export function calculateImpactScore(scores: ImpactScores): number {
  const weighted = SCORE_KEYS.reduce((sum, key) => sum + boundedScore(scores[key]) * SCORE_WEIGHTS[key], 0);
  return round((weighted / 5) * 100);
}

export function beijingDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function isIsoCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

export function calculateUrgency(effectiveDate: string | null, now = new Date()): number {
  if (!effectiveDate || !isIsoCalendarDate(effectiveDate)) return 30;
  const today = Date.parse(`${beijingDate(now)}T00:00:00Z`);
  const target = Date.parse(`${effectiveDate}T00:00:00Z`);
  if (!Number.isFinite(target)) return 30;
  const days = Math.ceil((target - today) / DAY);
  if (days <= 3) return 100;
  if (days <= 7) return 90;
  if (days <= 14) return 75;
  if (days <= 30) return 60;
  return 40;
}

export function calculatePriority(impactScore: number, urgency: number): number {
  return round(impactScore * 0.75 + urgency * 0.25);
}

const compact = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase();

export function quoteIsContinuousEvidence(source: string, quote: string): boolean {
  const q = compact(quote);
  return q.length >= 12 && compact(source).includes(q);
}

function sameSet<T extends string>(a: readonly T[], b: readonly T[]): boolean {
  const aa = [...new Set(a)].sort();
  const bb = [...new Set(b)].sort();
  return aa.length === bb.length && aa.every((value, index) => value === bb[index]);
}

function union<T extends string>(a: readonly T[], b: readonly T[]): T[] {
  return [...new Set([...a, ...b])].sort() as T[];
}

export interface CombinedAssessment {
  change: string;
  marketplaces: Marketplace[];
  effectiveDate: string | null;
  affectedSellers: string;
  operatingImpact: string;
  businessDimensions: ModelImpactExtraction["businessDimensions"];
  evidenceQuote: string;
  scores: ImpactScores;
  impactScore: number;
  urgency: number;
  priority: number;
  actions: ActionItem[];
  reviewStatus: ReviewStatus;
  reviewReasons: string[];
  alertEligible: boolean;
}

/** Combines two deliberately independent judgements. Every score uses the lower value. */
export function combineIndependentAssessments(
  first: ModelImpactExtraction,
  second: ModelImpactExtraction,
  context: { evidenceLevel: EvidenceLevel; sourceText: string; now?: Date },
): CombinedAssessment {
  const scores = Object.fromEntries(SCORE_KEYS.map((key) => [key, Math.min(boundedScore(first.scores[key]), boundedScore(second.scores[key]))])) as unknown as ImpactScores;
  const reviewReasons: string[] = [];
  if (SCORE_KEYS.some((key) => Math.abs(first.scores[key] - second.scores[key]) > 2)) reviewReasons.push("SCORE_DISAGREEMENT");
  if (!sameSet(first.marketplaces, second.marketplaces)) reviewReasons.push("MARKETPLACE_CONFLICT");
  if (first.effectiveDate !== second.effectiveDate) reviewReasons.push("EFFECTIVE_DATE_CONFLICT");
  const firstEvidence = quoteIsContinuousEvidence(context.sourceText, first.evidenceQuote);
  const secondEvidence = quoteIsContinuousEvidence(context.sourceText, second.evidenceQuote);
  if (!firstEvidence || !secondEvidence) reviewReasons.push("UNSUPPORTED_CONTINUOUS_EVIDENCE");
  if (context.evidenceLevel === "COMMUNITY") reviewReasons.push("COMMUNITY_ONLY");
  if (context.evidenceLevel === "T2") reviewReasons.push("SINGLE_SECONDARY_SOURCE");

  const marketplaces = union(first.marketplaces, second.marketplaces);
  const effectiveDate = first.effectiveDate === second.effectiveDate
    ? first.effectiveDate
    : first.effectiveDate ?? second.effectiveDate;
  const impactScore = calculateImpactScore(scores);
  const urgency = calculateUrgency(effectiveDate, context.now);
  const priority = calculatePriority(impactScore, urgency);
  const actions = first.actions.length <= second.actions.length ? first.actions : second.actions;
  const alertEligible = context.evidenceLevel === "T1" && impactScore >= 80 &&
    (urgency >= 75 || scores.accountCompliance === 5) && reviewReasons.length === 0;

  return {
    change: first.change.length <= second.change.length ? first.change : second.change,
    marketplaces,
    effectiveDate,
    affectedSellers: first.affectedSellers.length <= second.affectedSellers.length ? first.affectedSellers : second.affectedSellers,
    operatingImpact: first.operatingImpact.length <= second.operatingImpact.length ? first.operatingImpact : second.operatingImpact,
    businessDimensions: union(first.businessDimensions, second.businessDimensions),
    evidenceQuote: firstEvidence ? first.evidenceQuote : second.evidenceQuote,
    scores,
    impactScore,
    urgency,
    priority,
    actions,
    reviewStatus: reviewReasons.length ? "pending" : "approved",
    reviewReasons,
    alertEligible,
  };
}

export function impactEventKey(eventBase: string, marketplaces: Marketplace[], effectiveDate: string | null): string {
  return `${eventBase}:${[...new Set(marketplaces)].sort().join(",")}:${effectiveDate ?? "unknown"}`;
}

export function impactEventBase(eventKey: string, marketplaces: Marketplace[], effectiveDate: string | null): string {
  const suffix = `:${[...new Set(marketplaces)].sort().join(",")}:${effectiveDate ?? "unknown"}`;
  return eventKey.endsWith(suffix) ? eventKey.slice(0, -suffix.length) : eventKey;
}

export function alertFingerprintInput(input: {
  eventKey: string;
  marketplaces: Marketplace[];
  effectiveDate: string | null;
  affectedSellers: string;
  actions: ActionItem[];
}): object {
  return {
    eventKey: input.eventKey,
    marketplaces: [...new Set(input.marketplaces)].sort(),
    effectiveDate: input.effectiveDate,
    affectedSellers: compact(input.affectedSellers),
    actions: input.actions.map((item) => ({
      action: compact(item.action),
      deadline: item.deadline,
      rationale: compact(item.rationale),
    })).sort((a, b) => a.action.localeCompare(b.action) || String(a.deadline).localeCompare(String(b.deadline)) || a.rationale.localeCompare(b.rationale)),
  };
}
