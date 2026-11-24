// 卖家雷达行业包：分类 key 会进入网址和公开接口，上线后不得改名。

export const CATEGORIES = [
  { key: "platform-account", label: "平台政策与账号", section: "平台政策与账号", guide: "Amazon 平台规则、卖家绩效、账号健康、权限、申诉、评价和账户安全变化。费用本身归费用与物流；税务及法定合规归合规与税务。" },
  { key: "fees-logistics", label: "费用与物流", section: "费用与物流", guide: "销售佣金、FBA 与仓储费用、配送、入库、退货、库存限制、承运与跨境物流变化。广告收费归广告与流量；税费归合规与税务。" },
  { key: "ads-traffic", label: "广告与流量", section: "广告与流量", guide: "Amazon Ads、促销、Deals、搜索流量、推荐、归因、受众、广告报表和流量入口变化。Listing 内容规范本身归 Listing 与品牌。" },
  { key: "listing-brand", label: "Listing 与品牌", section: "Listing 与品牌", guide: "商品详情页、类目、变体、图片与视频、A+、品牌注册、知识产权、评论展示及内容工具变化。法定产品合规归合规与税务。" },
  { key: "compliance-tax", label: "合规与税务", section: "合规与税务", guide: "产品安全、召回、包装与环保责任、消费者保护、海关、VAT、EPR、GPSR、DAC7 及各市场监管执法。仅有社区猜测不能写成法规已经生效。" },
  { key: "market-tools", label: "市场与工具", section: "市场与工具", guide: "Amazon 市场需求、竞争格局、行业数据、卖家软件、SP-API、服务商和经营方法变化。没有明确 Amazon 卖家经营联系的泛电商新闻不收。", commentary: true },
] as const satisfies ReadonlyArray<{ key: string; label: string; feedLabel?: string; section: string; guide: string; commentary?: true }>;

export const RELEASE: { category: string; tag: string; unit: string } | null = null;

export const PLAIN_TERMS: readonly string[] = [
  "amazon", "seller central", "fba", "fbm", "asin", "sku", "sp-api", "vat", "epr", "gpsr", "acos", "tacos", "cpc", "listing",
];

export const ITEM_TYPES = [
  "platform_account", "fees_logistics", "ads_traffic", "listing_brand", "compliance_tax", "market_tools",
] as const;

export const CATEGORY_TAGS = [
  "平台政策与账号", "费用与物流", "广告与流量", "Listing 与品牌", "合规与税务", "市场与工具",
] as const;

/** 市场、经营环节和证据属性标签。证据等级只能由来源元数据确认，模型不得自行抬级。 */
export const TOPIC_TAGS = [
  "美国站", "加拿大站", "墨西哥站", "英国站", "德国站", "法国站", "意大利站", "西班牙站", "荷兰站", "瑞典站", "波兰站", "比利时站",
  "北美", "欧洲", "账号健康", "FBA", "FBM", "库存", "退货", "Amazon Ads", "促销", "品牌注册", "知识产权", "产品安全", "VAT", "EPR", "GPSR", "SP-API", "卖家工具", "官方证据", "社区信号",
] as const;

export const ENTITY_TAGS = [
  "Amazon", "Amazon Ads", "Amazon SP-API", "FTC", "CPSC", "Competition Bureau Canada", "CMA", "European Commission", "EUIPO", "ECHA", "Bundeskartellamt", "DGCCRF", "AGCM", "CNMC", "ACM", "Konkurrensverket", "UOKiK", "FPS Economy Belgium",
] as const;

export const TAG_SYNONYMS: Readonly<Record<string, string>> = {
  "平台政策": "平台政策与账号", 账号: "平台政策与账号", 账户: "平台政策与账号", 申诉: "平台政策与账号",
  费用: "费用与物流", 仓储: "费用与物流", 物流: "费用与物流", 入库: "费用与物流", 配送: "费用与物流",
  广告: "广告与流量", 流量: "广告与流量", 促销: "广告与流量", PPC: "广告与流量",
  Listing: "Listing 与品牌", listing: "Listing 与品牌", 品牌: "Listing 与品牌", 详情页: "Listing 与品牌",
  合规: "合规与税务", 税务: "合规与税务", VAT: "VAT", EPR: "EPR", GPSR: "GPSR", 召回: "产品安全",
  市场: "市场与工具", 工具: "市场与工具", API: "SP-API", "Selling Partner API": "SP-API",
  US: "美国站", USA: "美国站", CA: "加拿大站", MX: "墨西哥站", UK: "英国站", DE: "德国站", FR: "法国站", IT: "意大利站", ES: "西班牙站", NL: "荷兰站", SE: "瑞典站", PL: "波兰站", BE: "比利时站",
};

export const ENTITIES: Record<string, { name: string; displayTag: string | null; aliases: string[]; otherNames?: string[] }> = {
  amazon: { name: "Amazon", displayTag: "Amazon", aliases: ["Amazon", "亚马逊", "Seller Central"], otherNames: ["Amazon Services", "Amazon Seller"] },
  "amazon-ads": { name: "Amazon Ads", displayTag: "Amazon Ads", aliases: ["Amazon Ads", "Amazon Advertising"] },
  "amazon-sp-api": { name: "Amazon Selling Partner API", displayTag: "Amazon SP-API", aliases: ["SP-API", "Selling Partner API"], otherNames: ["Amazon Selling Partner Developer Services"] },
  ftc: { name: "U.S. Federal Trade Commission", displayTag: "FTC", aliases: ["FTC", "Federal Trade Commission"] },
  cpsc: { name: "U.S. Consumer Product Safety Commission", displayTag: "CPSC", aliases: ["CPSC", "Consumer Product Safety Commission"] },
  "competition-bureau-ca": { name: "Competition Bureau Canada", displayTag: "Competition Bureau Canada", aliases: ["Competition Bureau Canada", "Bureau de la concurrence"] },
  cma: { name: "UK Competition and Markets Authority", displayTag: "CMA", aliases: ["CMA", "Competition and Markets Authority"] },
  "eu-commission": { name: "European Commission", displayTag: "European Commission", aliases: ["European Commission", "欧盟委员会"] },
  euipo: { name: "European Union Intellectual Property Office", displayTag: "EUIPO", aliases: ["EUIPO", "European Union Intellectual Property Office"] },
  echa: { name: "European Chemicals Agency", displayTag: "ECHA", aliases: ["ECHA", "European Chemicals Agency"] },
  bundeskartellamt: { name: "Bundeskartellamt", displayTag: "Bundeskartellamt", aliases: ["Bundeskartellamt", "German Federal Cartel Office"] },
  dgccrf: { name: "DGCCRF", displayTag: "DGCCRF", aliases: ["DGCCRF", "Direction générale de la concurrence"] },
  agcm: { name: "AGCM", displayTag: "AGCM", aliases: ["AGCM", "Autorità Garante della Concorrenza"] },
  cnmc: { name: "CNMC", displayTag: "CNMC", aliases: ["CNMC", "Comisión Nacional de los Mercados"] },
  acm: { name: "Netherlands Authority for Consumers and Markets", displayTag: "ACM", aliases: ["ACM", "Autoriteit Consument & Markt"] },
  konkurrensverket: { name: "Konkurrensverket", displayTag: "Konkurrensverket", aliases: ["Konkurrensverket", "Swedish Competition Authority"] },
  uokik: { name: "UOKiK", displayTag: "UOKiK", aliases: ["UOKiK", "Urząd Ochrony Konkurencji i Konsumentów"] },
  "fps-economy-be": { name: "FPS Economy Belgium", displayTag: "FPS Economy Belgium", aliases: ["FPS Economy", "SPF Economie", "FOD Economie"] },
};

export const IDENTITY_LEXICON: ReadonlyArray<{ id: string; name: string; patterns: RegExp[] }> = [
  { id: "amazon", name: "Amazon", patterns: [/amazon|亚马逊|seller\s*central/i] },
  { id: "amazon-ads", name: "Amazon Ads", patterns: [/amazon\s+(?:ads|advertising)|sponsored\s+(?:products|brands|display)/i] },
  { id: "amazon-sp-api", name: "Amazon SP-API", patterns: [/sp-?api|selling\s+partner\s+api/i] },
  { id: "ftc", name: "FTC", patterns: [/\bFTC\b|federal\s+trade\s+commission/i] },
  { id: "cpsc", name: "CPSC", patterns: [/\bCPSC\b|consumer\s+product\s+safety\s+commission/i] },
  { id: "cma", name: "CMA", patterns: [/\bCMA\b|competition\s+and\s+markets\s+authority/i] },
  { id: "eu-commission", name: "European Commission", patterns: [/european\s+commission|欧盟委员会/i] },
  { id: "euipo", name: "EUIPO", patterns: [/\bEUIPO\b/i] },
  { id: "echa", name: "ECHA", patterns: [/\bECHA\b|european\s+chemicals\s+agency/i] },
  { id: "bundeskartellamt", name: "Bundeskartellamt", patterns: [/bundeskartellamt|federal\s+cartel\s+office/i] },
  { id: "dgccrf", name: "DGCCRF", patterns: [/\bDGCCRF\b/i] },
  { id: "agcm", name: "AGCM", patterns: [/\bAGCM\b/i] },
  { id: "cnmc", name: "CNMC", patterns: [/\bCNMC\b/i] },
  { id: "acm", name: "ACM", patterns: [/autoriteit\s+consument|authority\s+for\s+consumers\s+and\s+markets/i] },
  { id: "konkurrensverket", name: "Konkurrensverket", patterns: [/konkurrensverket|swedish\s+competition\s+authority/i] },
  { id: "uokik", name: "UOKiK", patterns: [/\bUOKiK\b/i] },
];

export const PUBLISHER_DOMAINS: ReadonlyArray<{ entityId: string; domains: readonly string[] }> = [
  { entityId: "amazon", domains: ["amazon.com", "amazon.co.uk", "amazon.de", "amazon.fr", "amazon.it", "amazon.es", "amazon.nl", "amazon.se", "amazon.pl", "amazon.com.be", "aboutamazon.com", "sellercentral.amazon.com"] },
  { entityId: "amazon-ads", domains: ["advertising.amazon.com"] },
  { entityId: "amazon-sp-api", domains: ["developer-docs.amazon.com", "github.com"] },
  { entityId: "ftc", domains: ["ftc.gov"] },
  { entityId: "cpsc", domains: ["cpsc.gov"] },
  { entityId: "competition-bureau-ca", domains: ["competition-bureau.canada.ca"] },
  { entityId: "cma", domains: ["gov.uk"] },
  { entityId: "eu-commission", domains: ["ec.europa.eu", "commission.europa.eu"] },
  { entityId: "euipo", domains: ["euipo.europa.eu"] },
  { entityId: "echa", domains: ["echa.europa.eu"] },
  { entityId: "bundeskartellamt", domains: ["bundeskartellamt.de"] },
  { entityId: "dgccrf", domains: ["economie.gouv.fr"] },
  { entityId: "agcm", domains: ["agcm.it"] },
  { entityId: "cnmc", domains: ["cnmc.es"] },
  { entityId: "acm", domains: ["acm.nl"] },
  { entityId: "konkurrensverket", domains: ["konkurrensverket.se"] },
  { entityId: "uokik", domains: ["uokik.gov.pl"] },
  { entityId: "fps-economy-be", domains: ["economie.fgov.be"] },
];

export const IDENTITY_CONTEXT_ALIASES: ReadonlyArray<{ entityId: string; pattern: RegExp }> = [
  { entityId: "amazon", pattern: /seller\s+news|卖家平台|卖家论坛/i },
  { entityId: "amazon-sp-api", pattern: /sellingpartnerapi|selling-partner-api/i },
];
