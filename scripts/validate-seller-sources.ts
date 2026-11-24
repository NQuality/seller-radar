import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT } from "@aihot/backend/config";
import { assertSupportedConfig } from "@aihot/backend/sources/config-keys";
import { fetchRss } from "@aihot/backend/sources/rss";
import type { Candidate, SourceRow } from "@aihot/backend/sources/types";
import { fetchDetail, fetchWebList } from "@aihot/backend/sources/web-list";

interface CatalogSource {
  id: string;
  name: string;
  kind: SourceRow["kind"];
  config: Record<string, unknown>;
  tier?: string;
  participation_mode?: SourceRow["participation_mode"];
  interval_minutes?: number;
  tags?: string[];
  site_fulltext?: boolean;
  syndicate_fulltext?: boolean;
  enabled?: boolean;
  homepage?: string;
  hold_reason?: string;
}

interface SourceResult {
  id: string;
  name: string;
  enabled: boolean;
  state: "PASS" | "FAIL" | "HOLD";
  tier: string;
  markets: string[];
  endpoint: string | null;
  itemCount: number | null;
  elapsedMs: number | null;
  sample: null | {
    title: string;
    url: string;
    publishedAt: string;
    contentBasis: "feed_body" | "feed_excerpt" | "detail_body" | "detail_summary";
    contentCharacters: number;
  };
  detail: string | null;
}

export interface SourceValidationReport {
  schemaVersion: 1;
  generatedAt: string;
  status: "PASS" | "FAIL";
  policy: {
    candidateRange: [35, 50];
    minimumEnabledPassing: 30;
    paidRenderingAllowed: false;
    fullTextPublishingAllowed: false;
  };
  counts: {
    candidates: number;
    configuredEnabled: number;
    passingEnabled: number;
    failingEnabled: number;
    hold: number;
  };
  catalogErrors: string[];
  results: SourceResult[];
}

const textLength = (value: string | null | undefined) => value?.trim().length ?? 0;

function effectiveItemUrl(url: string, source: SourceRow): string {
  const rewrite = source.config.itemUrlPrefixRewrite as { from?: unknown; to?: unknown } | undefined;
  return typeof rewrite?.from === "string" && typeof rewrite.to === "string" && url.startsWith(rewrite.from)
    ? `${rewrite.to}${url.slice(rewrite.from.length)}`
    : url;
}

function asSourceRow(source: CatalogSource): SourceRow {
  return {
    id: source.id,
    name: source.name,
    kind: source.kind,
    config: source.config,
    tier: source.tier ?? "T2",
    participation_mode: source.participation_mode ?? "editorial",
    first_party: source.tier === "T1",
    interval_minutes: source.interval_minutes ?? 60,
    enabled: source.enabled !== false,
    cursor: null,
    fail_count: 0,
  };
}

function endpointOf(source: CatalogSource): string | null {
  const value = (source.kind === "rss" ? source.config.feedUrl : source.config.url) ?? source.homepage;
  return typeof value === "string" ? value : null;
}

function inspectCatalog(sources: CatalogSource[]) {
  const catalogErrors: string[] = [];
  const invalid = new Map<CatalogSource, string>();
  if (sources.length < 35 || sources.length > 50) catalogErrors.push(`候选信源应为 35–50 个，当前为 ${sources.length} 个。`);
  const ids = new Set<string>();
  for (const source of sources) {
    const errors: string[] = [];
    if (ids.has(source.id)) errors.push(`信源 id 重复：${source.id}`);
    ids.add(source.id);
    try {
      assertSupportedConfig(source.kind, source.config);
    } catch (error) {
      errors.push(`${source.id} 配置不受解析器支持：${String((error as Error).message)}`);
    }
    if (source.site_fulltext === true || source.syndicate_fulltext === true) errors.push(`${source.id} 不得启用全文站内展示或全文 RSS。`);
    const endpoint = endpointOf(source) ?? "";
    if (/r\.jina\.ai|socialdata/i.test(endpoint) || source.kind === "x_search" || source.kind === "mp_account") {
      errors.push(`${source.id} 使用了 V1 明确禁用的付费或社交采集通道。`);
    }
    if (!(source.tags ?? []).some((tag) => tag.startsWith("市场:"))) errors.push(`${source.id} 缺少固定市场标签。`);
    if (source.enabled === false) {
      if (!(source.tags ?? []).includes("HOLD")) errors.push(`${source.id} 已停用但没有 HOLD 标签。`);
      if (!source.hold_reason?.trim()) errors.push(`${source.id} 已停用但没有 hold_reason。`);
    } else if (!["rss", "web_list"].includes(source.kind)) {
      errors.push(`${source.id} 当前启用，但没有 V1 联网校验器：${source.kind}`);
    }
    if (errors.length) {
      invalid.set(source, errors.join("；"));
      catalogErrors.push(...errors);
    }
  }
  return { catalogErrors, invalid };
}

export function catalogErrors(sources: CatalogSource[]): string[] {
  return inspectCatalog(sources).catalogErrors;
}

async function candidatesFor(source: SourceRow): Promise<Candidate[]> {
  let last: unknown;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      if (source.kind === "rss") return (await fetchRss(source, { force: true })).candidates;
      if (source.kind === "web_list") return await fetchWebList(source);
      throw new Error(`unsupported enabled source kind: ${source.kind}`);
    } catch (error) {
      last = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  throw last;
}

async function validateEnabled(source: CatalogSource, configError?: string): Promise<SourceResult> {
  const started = Date.now();
  const row = asSourceRow(source);
  try {
    if (configError) throw new Error(configError);
    const candidates = await candidatesFor(row);
    const eligible = candidates.filter((item) => item.title.trim() && /^https?:\/\//.test(item.url)).slice(0, 5);
    if (!eligible.length) throw new Error("解析器没有返回带标题和原文链接的条目");
    const rejected: string[] = [];
    for (const sample of eligible) {
      const sampleUrl = effectiveItemUrl(sample.url, row);
      let publishedAt = sample.publishedAt;
      let contentBasis: "feed_body" | "feed_excerpt" | "detail_body" | "detail_summary" = "feed_body";
      let contentCharacters = textLength(sample.bodyText);
      if (contentCharacters < 40) {
        contentCharacters = textLength(sample.excerpt);
        contentBasis = "feed_excerpt";
      }

      let detailError: string | null = null;
      if (!publishedAt || contentCharacters < 40) {
        try {
          const detail = await fetchDetail(sampleUrl, row, {
            date: !publishedAt,
            title: false,
            summary: true,
            body: true,
          });
          publishedAt ??= detail.publishedAt;
          if (contentCharacters < 40 && textLength(detail.body?.text) >= 40) {
            contentCharacters = textLength(detail.body?.text);
            contentBasis = "detail_body";
          } else if (contentCharacters < 40 && textLength(detail.summary) >= 40) {
            contentCharacters = textLength(detail.summary);
            contentBasis = "detail_summary";
          }
        } catch (error) {
          detailError = String((error as Error).message).slice(0, 200);
        }
      }
      if (!publishedAt || !Number.isFinite(publishedAt.getTime())) {
        rejected.push(`无日期${detailError ? `（${detailError}）` : ""}`);
        continue;
      }
      if (contentCharacters < 40) {
        rejected.push(`无正文或摘要（${contentCharacters} 字符）${detailError ? `（${detailError}）` : ""}`);
        continue;
      }
      return {
        id: source.id,
        name: source.name,
        enabled: true,
        state: "PASS",
        tier: source.tier ?? "T2",
        markets: (source.tags ?? []).filter((tag) => tag.startsWith("市场:")).map((tag) => tag.slice(3)),
        endpoint: endpointOf(source),
        itemCount: candidates.length,
        elapsedMs: Date.now() - started,
        sample: {
          title: sample.title.slice(0, 300),
          url: sampleUrl,
          publishedAt: publishedAt.toISOString(),
          contentBasis,
          contentCharacters,
        },
        detail: detailError ? `列表通过；详情补取失败但 feed 内容完整：${detailError}` : null,
      };
    }
    throw new Error(`前 ${eligible.length} 条均不完整：${[...new Set(rejected)].join("；")}`);
  } catch (error) {
    return {
      id: source.id,
      name: source.name,
      enabled: true,
      state: "FAIL",
      tier: source.tier ?? "T2",
      markets: (source.tags ?? []).filter((tag) => tag.startsWith("市场:")).map((tag) => tag.slice(3)),
      endpoint: endpointOf(source),
      itemCount: null,
      elapsedMs: Date.now() - started,
      sample: null,
      detail: String((error as Error).message).slice(0, 500),
    };
  }
}

async function inBatches<T, R>(items: T[], width: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let index = 0; index < items.length; index += width) {
    results.push(...await Promise.all(items.slice(index, index + width).map(fn)));
  }
  return results;
}

export async function validateCatalog(sources: CatalogSource[]): Promise<SourceValidationReport> {
  const { catalogErrors: errors, invalid } = inspectCatalog(sources);
  const enabled = sources.filter((source) => source.enabled !== false);
  const holds: SourceResult[] = sources.filter((source) => source.enabled === false).map((source) => ({
    id: source.id,
    name: source.name,
    enabled: false,
    state: "HOLD",
    tier: source.tier ?? "T2",
    markets: (source.tags ?? []).filter((tag) => tag.startsWith("市场:")).map((tag) => tag.slice(3)),
    endpoint: endpointOf(source),
    itemCount: null,
    elapsedMs: null,
    sample: null,
    detail: source.hold_reason ?? "未记录 HOLD 原因",
  }));
  const checked = await inBatches(enabled, 4, (source) => validateEnabled(source, invalid.get(source)));
  const passing = checked.filter((result) => result.state === "PASS").length;
  const failing = checked.length - passing;
  if (passing < 30) errors.push(`联网读取通过的启用信源不足 30 个：${passing} 个。`);
  if (failing) errors.push(`有 ${failing} 个已启用信源未通过联网读取，必须修复或改为 HOLD。`);
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    status: errors.length ? "FAIL" : "PASS",
    policy: {
      candidateRange: [35, 50],
      minimumEnabledPassing: 30,
      paidRenderingAllowed: false,
      fullTextPublishingAllowed: false,
    },
    counts: {
      candidates: sources.length,
      configuredEnabled: enabled.length,
      passingEnabled: passing,
      failingEnabled: failing,
      hold: holds.length,
    },
    catalogErrors: errors,
    results: [...checked, ...holds],
  };
}

async function main() {
  const catalogPath = path.join(REPO_ROOT, "industry", "sources.json");
  const reportPath = path.join(REPO_ROOT, "research", "source-validation.json");
  const parsed = JSON.parse(readFileSync(catalogPath, "utf8")) as { sources: CatalogSource[] };
  const report = await validateCatalog(parsed.sources);
  mkdirSync(path.dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ status: report.status, ...report.counts, report: path.relative(REPO_ROOT, reportPath) }));
  for (const result of report.results.filter((item) => item.state === "FAIL")) console.error(`${result.id}: ${result.detail}`);
  if (report.catalogErrors.length) for (const error of report.catalogErrors) console.error(error);
  process.exitCode = report.status === "PASS" ? 0 : 1;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) await main();
