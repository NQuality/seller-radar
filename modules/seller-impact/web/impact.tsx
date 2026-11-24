import { Form } from "react-router";
import { SITE } from "@aihot/site";
import { apiGet } from "@aihot/web/lib/api.server";
import { pageMeta } from "@aihot/web/lib/seo";
import type { ComponentProps, LoaderArgs } from "@aihot/web/lib/route-types";
import type { Screen } from "@aihot/web/components/shell/screens";
import { Badge } from "@aihot/web/components/ui/Badge";
import { EmptyState } from "@aihot/web/components/ui/Page";
import {
  BUSINESS_DIMENSIONS, EVIDENCE_LEVELS, MARKETPLACES,
  type BusinessDimension, type SellerImpactResponse,
} from "../types.ts";

export const handle: Screen = { tab: "impact", name: "影响" };

export async function loader({ request }: LoaderArgs) {
  const url = new URL(request.url);
  const params = new URLSearchParams(url.searchParams);
  params.set("includePrivate", "1");
  const gate = request.headers.get("x-seller-radar-gate");
  return apiGet<SellerImpactResponse>(`/api/site/seller-impact?${params}`, {
    signal: request.signal,
    headers: {
      cookie: request.headers.get("cookie") ?? "",
      "user-agent": request.headers.get("user-agent") ?? "",
      ...(gate ? { "x-seller-radar-gate": gate } : {}),
    },
  });
}

export const meta = () => pageMeta({
  title: `卖家影响榜 · ${SITE.name}`,
  description: "按经营影响、紧迫度、市场和证据等级整理的 Amazon 卖家行动清单。",
  path: "/impact",
});

export const headers = () => ({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" });

const MARKET_LABELS: Record<string, string> = {
  US: "美国", CA: "加拿大", MX: "墨西哥", UK: "英国", DE: "德国", FR: "法国", IT: "意大利", ES: "西班牙",
  NL: "荷兰", SE: "瑞典", PL: "波兰", BE: "比利时", NA: "北美", EU: "欧盟", GLOBAL: "全球", UNKNOWN: "待确认",
};

const DIMENSION_LABELS: Record<BusinessDimension, string> = {
  platform_account: "平台政策与账号", fees_logistics: "费用与物流", ads_traffic: "广告与流量",
  listing_brand: "Listing 与品牌", compliance_tax: "合规与税务", market_tools: "市场与工具",
};

function tone(priority: number): "hot" | "amber" | "accent" | "neutral" {
  return priority >= 80 ? "hot" : priority >= 65 ? "amber" : priority >= 45 ? "accent" : "neutral";
}

export default function ImpactPage({ loaderData }: ComponentProps<typeof loader>) {
  const data = loaderData;
  return (
    <div className="pb-14">
      <header className="pb-5 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[24px] font-bold tracking-[-0.02em] text-ink lg:text-[27px]">卖家影响与行动榜</h1>
          <Badge tone={data.status === "READY" ? "ok" : "amber"}>{data.status}</Badge>
        </div>
        <p className="mt-2 max-w-3xl text-[13.5px] leading-relaxed text-ink-3">{data.notice} 影响分与紧迫度分开计算，优先级不等于事实已被确认。</p>
        {!data.privateIncluded && <p className="mt-1 text-[12px] text-ink-4">登录后台后，这里才会合并显示经脱敏的 Seller Central 私有通知。</p>}
      </header>

      <Form method="get" className="card mb-5 grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-7">
        <label className="text-[12px] text-ink-3">市场
          <select name="marketplace" defaultValue={data.filters.marketplace ?? ""} className="mt-1 w-full rounded-control bg-surface px-3 py-2 text-[13px] ring-1 ring-line-strong">
            <option value="">全部</option>
            {MARKETPLACES.map((market) => <option key={market} value={market}>{MARKET_LABELS[market]}</option>)}
          </select>
        </label>
        <label className="text-[12px] text-ink-3">时间窗
          <select name="windowDays" defaultValue={String(data.filters.windowDays)} className="mt-1 w-full rounded-control bg-surface px-3 py-2 text-[13px] ring-1 ring-line-strong">
            <option value="7">7 天</option><option value="30">30 天</option><option value="90">90 天</option><option value="365">365 天</option>
          </select>
        </label>
        <label className="text-[12px] text-ink-3">最低优先级
          <input name="minimumPriority" type="number" min="0" max="100" defaultValue={data.filters.minimumPriority} className="mt-1 w-full rounded-control bg-surface px-3 py-2 text-[13px] ring-1 ring-line-strong" />
        </label>
        <label className="text-[12px] text-ink-3">审核状态
          <select name="reviewStatus" defaultValue={data.filters.reviewStatus ?? ""} className="mt-1 w-full rounded-control bg-surface px-3 py-2 text-[13px] ring-1 ring-line-strong">
            <option value="">除驳回外全部</option><option value="approved">已通过</option><option value="corrected">已修正</option><option value="pending">待审核</option>
          </select>
        </label>
        <label className="text-[12px] text-ink-3">经营维度
          <select name="businessDimension" defaultValue={data.filters.businessDimension ?? ""} className="mt-1 w-full rounded-control bg-surface px-3 py-2 text-[13px] ring-1 ring-line-strong">
            <option value="">全部</option>
            {BUSINESS_DIMENSIONS.map((dimension) => <option key={dimension} value={dimension}>{DIMENSION_LABELS[dimension]}</option>)}
          </select>
        </label>
        <label className="text-[12px] text-ink-3">证据等级
          <select name="evidenceLevel" defaultValue={data.filters.evidenceLevel ?? ""} className="mt-1 w-full rounded-control bg-surface px-3 py-2 text-[13px] ring-1 ring-line-strong">
            <option value="">全部</option>
            {EVIDENCE_LEVELS.map((level) => <option key={level} value={level}>{level}</option>)}
          </select>
        </label>
        <button type="submit" className="self-end rounded-control bg-ink px-4 py-2 text-[13px] font-medium text-bg">筛选</button>
      </Form>

      {!data.items.length ? (
        <div className="card"><EmptyState title="还没有影响评估">模型调用默认关闭；完成基线检查并启用后才会产生评估。</EmptyState></div>
      ) : (
        <ol className="space-y-3">
          {data.items.map((item, index) => (
            <li key={item.id} className="card p-4 sm:p-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="mono text-[12px] font-bold text-ink-4">#{String(index + 1).padStart(2, "0")}</span>
                <Badge tone={tone(item.priority)}>优先级 {item.priority.toFixed(1)}</Badge>
                <Badge>{item.evidenceLevel}</Badge>
                <Badge tone={item.reviewStatus === "pending" ? "amber" : item.reviewStatus === "approved" || item.reviewStatus === "corrected" ? "ok" : "neutral"}>{item.reviewStatus}</Badge>
                {item.targetKind === "private_notice" && <Badge tone="accent">私有通知</Badge>}
              </div>
              <h2 className="mt-3 text-[18px] font-semibold leading-snug text-ink">{item.title}</h2>
              <p className="mt-2 text-[14px] leading-relaxed text-ink-2">{item.change}</p>
              <div className="mt-3 grid gap-2 text-[12.5px] text-ink-3 sm:grid-cols-3">
                <p><span className="text-ink-4">适用市场：</span>{item.marketplaces.map((m) => MARKET_LABELS[m]).join("、")}</p>
                <p><span className="text-ink-4">生效时间：</span>{item.effectiveDate ?? "未知"}</p>
                <p><span className="text-ink-4">影响 / 紧迫：</span>{item.impactScore.toFixed(1)} / {item.urgency}</p>
              </div>
              <p className="mt-2 text-[13px] text-ink-3"><span className="text-ink-4">受影响对象：</span>{item.affectedSellers}</p>
              <p className="mt-2 text-[13px] leading-relaxed text-ink-3"><span className="text-ink-4">经营影响：</span>{item.operatingImpact}</p>
              <div className="mt-3 flex flex-wrap gap-1.5">{item.businessDimensions.map((dimension) => <Badge key={dimension}>{DIMENSION_LABELS[dimension]}</Badge>)}</div>
              {!!item.actions.length && (
                <div className="mt-4 rounded-panel bg-bg-sunk/70 p-3.5">
                  <h3 className="text-[12px] font-semibold text-ink-3">建议动作</h3>
                  <ol className="mt-2 space-y-1.5 text-[13px] leading-relaxed text-ink-2">
                    {item.actions.map((action, i) => <li key={`${action.action}-${i}`}>{i + 1}. {action.action}{action.deadline ? `（${action.deadline} 前）` : ""}<span className="text-ink-4"> — {action.rationale}</span></li>)}
                  </ol>
                </div>
              )}
              <blockquote className="mt-3 border-l-2 border-line-strong pl-3 text-[12.5px] leading-relaxed text-ink-4">{item.evidenceQuote}</blockquote>
              {item.evidenceUrl && <a href={item.evidenceUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block text-[12.5px] font-medium text-accent">查看原始证据 →</a>}
              {!!item.reviewReasons.length && <p className="mt-3 text-[12px] text-amber">需人工审核：{item.reviewReasons.join(" / ")}</p>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
