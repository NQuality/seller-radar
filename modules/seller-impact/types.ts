export const MARKETPLACES = [
  "US", "CA", "MX", "UK", "DE", "FR", "IT", "ES", "NL", "SE", "PL", "BE", "NA", "EU", "GLOBAL", "UNKNOWN",
] as const;

export type Marketplace = (typeof MARKETPLACES)[number];

export const EVIDENCE_LEVELS = ["T1", "T1_5", "T2", "COMMUNITY", "PRIVATE"] as const;
export type EvidenceLevel = (typeof EVIDENCE_LEVELS)[number];

export const BUSINESS_DIMENSIONS = [
  "platform_account", "fees_logistics", "ads_traffic", "listing_brand", "compliance_tax", "market_tools",
] as const;
export type BusinessDimension = (typeof BUSINESS_DIMENSIONS)[number];

export const REVIEW_STATUSES = ["pending", "approved", "corrected", "rejected"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const READINESS_STATUSES = ["PROVISIONAL", "READY", "HOLD"] as const;
export type ReadinessStatus = (typeof READINESS_STATUSES)[number];

export interface ImpactScores {
  profitCost: number;
  accountCompliance: number;
  trafficRevenue: number;
  inventoryOperations: number;
  scope: number;
}

export interface ActionItem {
  action: string;
  deadline: string | null;
  rationale: string;
}

export interface ModelImpactExtraction {
  change: string;
  marketplaces: Marketplace[];
  effectiveDate: string | null;
  affectedSellers: string;
  operatingImpact: string;
  businessDimensions: BusinessDimension[];
  scores: ImpactScores;
  actions: ActionItem[];
  evidenceQuote: string;
}

export interface ImpactAssessment {
  id: number;
  targetKind: "public_article" | "private_notice";
  title: string;
  change: string;
  marketplaces: Marketplace[];
  effectiveDate: string | null;
  affectedSellers: string;
  operatingImpact: string;
  businessDimensions: BusinessDimension[];
  evidenceLevel: EvidenceLevel;
  evidenceQuote: string;
  evidenceUrl: string | null;
  scores: ImpactScores;
  impactScore: number;
  urgency: number;
  priority: number;
  actions: ActionItem[];
  reviewStatus: ReviewStatus;
  reviewReasons: string[];
  alertEligible: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ReadinessMetrics {
  sampleCount: number;
  developmentCount: number;
  holdoutCount: number;
  holdoutCoversNorthAmerica: boolean;
  holdoutCoversEurope: boolean;
  holdoutHighImpactOfficialCount: number;
  highImpactOfficialRecall: number;
  selectionPrecision: number;
  marketplaceAccuracy: number;
  secondaryInstantAlertFalsePositives: number;
  soakDays: number;
  duplicateAlerts: number;
  secretLeaks: number;
  unexplainedBacklog: number;
}

export interface ReadinessResult {
  status: ReadinessStatus;
  missing: string[];
  metrics: ReadinessMetrics | null;
  evaluatedAt: string | null;
}

export interface SellerImpactResponse {
  status: ReadinessStatus;
  notice: string;
  privateIncluded: boolean;
  items: ImpactAssessment[];
  filters: {
    marketplace: Marketplace | null;
    windowDays: number;
    minimumPriority: number;
    reviewStatus: ReviewStatus | null;
    businessDimension: BusinessDimension | null;
    evidenceLevel: EvidenceLevel | null;
  };
}

export interface SellerImpactAdminResponse {
  readiness: ReadinessResult;
  counts: Record<string, number>;
  assessments: ImpactAssessment[];
  notices: Array<{
    id: number;
    title: string;
    marketplaces: Marketplace[];
    status: string;
    createdAt: string;
  }>;
}
