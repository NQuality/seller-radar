import { useMemo, useState } from "react";
import { SITE } from "@aihot/site";
import { adminGet } from "@aihot/web/lib/admin.server";
import type { ComponentProps, LoaderArgs, MetaFunction } from "@aihot/web/lib/route-types";
import { useAdminAction } from "@aihot/web/features/admin/action";
import { AdminPage, Badge, Button, Card, Field, Input, Textarea } from "@aihot/web/features/admin/ui";
import { redactSellerNotice } from "../redaction.ts";
import { MARKETPLACES, type ImpactAssessment, type Marketplace, type SellerImpactAdminResponse } from "../types.ts";

export async function loader({ request }: LoaderArgs) {
  return adminGet<SellerImpactAdminResponse>(request, "/api/admin/seller-impact");
}

export const meta: MetaFunction = () => [{ title: `影响审核 · ${SITE.name} 后台` }];
export const headers = () => ({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" });

const MARKET_LABELS: Record<Marketplace, string> = {
  US: "美国", CA: "加拿大", MX: "墨西哥", UK: "英国", DE: "德国", FR: "法国", IT: "意大利", ES: "西班牙",
  NL: "荷兰", SE: "瑞典", PL: "波兰", BE: "比利时", NA: "北美", EU: "欧盟", GLOBAL: "全球", UNKNOWN: "待确认",
};

function NoticeForm() {
  const { run, pending } = useAdminAction();
  const [title, setTitle] = useState("");
  const [raw, setRaw] = useState("");
  const [preview, setPreview] = useState("");
  const [names, setNames] = useState("");
  const [markets, setMarkets] = useState<Marketplace[]>(["UNKNOWN"]);
  const redacted = useMemo(() => redactSellerNotice(raw, names.split(/[、,\n]/)), [raw, names]);
  const redactedTitle = useMemo(() => redactSellerNotice(title, names.split(/[、,\n]/)), [title, names]);
  const toggle = (market: Marketplace) => setMarkets((current) => current.includes(market) ? current.filter((item) => item !== market) : [...current, market]);
  const submit = async () => {
    if (!preview.trim() || !title.trim() || !markets.length) return;
    const result = await run("POST", "/api/admin/seller-impact/notices", { title, redactedText: preview, marketplaces: markets }, { label: "private-notice", success: "脱敏通知已提交" });
    if (result) { setRaw(""); setPreview(""); setNames(""); setTitle(""); setMarkets(["UNKNOWN"]); }
  };
  return (
    <Card title="录入 Seller Central 私有通知" right={<Badge tone="warn">原文只在当前浏览器内处理</Badge>}>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          <Field label="内部标题" hint="生成预览时也会在浏览器内按相同规则脱敏。"><Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="例如：美国站 FBA 入库配置费调整" /></Field>
          <Field label="通知原文" hint="这里的内容不随网络请求发送；点击生成预览后，只有右侧文本可提交。">
            <Textarea value={raw} onChange={(event) => setRaw(event.target.value)} rows={12} autoComplete="off" spellCheck={false} />
          </Field>
          <Field label="需额外遮盖的人名（可选）" hint="用逗号、顿号或换行分隔。"><Input value={names} onChange={(event) => setNames(event.target.value)} /></Field>
          <Button tone="primary" onClick={() => { setTitle(redactedTitle.text); setPreview(redacted.text); }} disabled={!raw.trim()}>生成脱敏预览</Button>
        </div>
        <div className="space-y-3">
          <Field label="脱敏预览（提交前可继续编辑）" hint="默认遮盖卖家 ID、Merchant Token、订单/货件/Case ID、邮箱、电话、地址、SKU、ASIN 和带标签的人名。">
            <Textarea value={preview} onChange={(event) => setPreview(event.target.value)} rows={12} autoComplete="off" spellCheck={false} />
          </Field>
          <div>
            <div className="mb-1.5 text-[12.5px] font-medium text-ink-2">适用市场</div>
            <div className="flex flex-wrap gap-1.5">{MARKETPLACES.map((market) => <label key={market} className={`cursor-pointer rounded-full px-2.5 py-1 text-[12px] ring-1 ${markets.includes(market) ? "bg-accent-soft text-accent ring-accent/25" : "bg-surface text-ink-3 ring-line"}`}><input type="checkbox" checked={markets.includes(market)} onChange={() => toggle(market)} className="sr-only" />{MARKET_LABELS[market]}</label>)}</div>
          </div>
          {Object.keys(redacted.replacements).length > 0 && <p className="text-[12px] text-ink-4">本地替换：{Object.entries(redacted.replacements).map(([key, value]) => `${key} ${value}`).join("、")}</p>}
          {!!redacted.remainingWarnings.length && <p className="text-[12px] text-hot">仍可能包含：{redacted.remainingWarnings.join("、")}</p>}
          <Button tone="primary" busy={pending === "private-notice"} disabled={!preview.trim() || !title.trim() || !markets.length} onClick={submit}>确认仅提交脱敏文本</Button>
        </div>
      </div>
    </Card>
  );
}

function ReviewCard({ item }: { item: ImpactAssessment }) {
  const { run, pending } = useAdminAction();
  const [reason, setReason] = useState("");
  const [change, setChange] = useState(item.change);
  const [affected, setAffected] = useState(item.affectedSellers);
  const [operatingImpact, setOperatingImpact] = useState(item.operatingImpact);
  const [marketplaces, setMarketplaces] = useState(item.marketplaces.join(","));
  const [effectiveDate, setEffectiveDate] = useState(item.effectiveDate ?? "");
  const [scores, setScores] = useState(item.scores);
  const base = `/api/admin/seller-impact/assessments/${item.id}`;
  const decide = (decision: "approve" | "reject") => run("PATCH", base, { decision, reason }, { label: `${decision}-${item.id}`, success: decision === "approve" ? "已批准" : "已驳回" });
  const correct = () => {
    const parsedMarkets = marketplaces.split(/[,，\s]+/).filter((value): value is Marketplace => MARKETPLACES.includes(value as Marketplace));
    return run("PATCH", base, {
      decision: "correct",
      reason,
      correction: { change, affectedSellers: affected, operatingImpact, marketplaces: parsedMarkets, effectiveDate: effectiveDate || null, scores },
    }, { label: `correct-${item.id}`, success: "修正已保存" });
  };
  return (
    <Card className="mb-3" title={<span>#{item.id} · {item.title}</span>} right={<><Badge tone={item.reviewStatus === "pending" ? "warn" : "ok"}>{item.reviewStatus}</Badge><Badge>{item.evidenceLevel}</Badge></>}>
      <p className="text-[13px] leading-relaxed text-ink-2">{item.change}</p>
      <p className="mt-2 text-[12px] text-ink-4">优先级 {item.priority.toFixed(1)} · 影响 {item.impactScore.toFixed(1)} · 紧迫 {item.urgency} · {item.marketplaces.join("/")} · 生效 {item.effectiveDate ?? "未知"}</p>
      {!!item.reviewReasons.length && <p className="mt-2 text-[12px] text-amber">{item.reviewReasons.join(" / ")}</p>}
      <blockquote className="mt-2 border-l-2 border-line pl-3 text-[12px] leading-relaxed text-ink-4">{item.evidenceQuote}</blockquote>
      <details className="mt-4 rounded-control bg-bg-sunk/60 p-3">
        <summary className="cursor-pointer text-[12.5px] font-medium text-ink-2">审核与修正</summary>
        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <Field label="变化"><Textarea rows={3} value={change} onChange={(event) => setChange(event.target.value)} /></Field>
          <Field label="受影响对象"><Textarea rows={3} value={affected} onChange={(event) => setAffected(event.target.value)} /></Field>
          <Field label="经营影响"><Textarea rows={3} value={operatingImpact} onChange={(event) => setOperatingImpact(event.target.value)} /></Field>
          <Field label="市场代码（逗号分隔）"><Input value={marketplaces} onChange={(event) => setMarketplaces(event.target.value.toUpperCase())} /></Field>
          <Field label="生效日期"><Input type="date" value={effectiveDate} onChange={(event) => setEffectiveDate(event.target.value)} /></Field>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">{(Object.keys(scores) as Array<keyof typeof scores>).map((key) => <Field key={key} label={key}><Input type="number" min="0" max="5" value={scores[key]} onChange={(event) => setScores((current) => ({ ...current, [key]: Number(event.target.value) }))} /></Field>)}</div>
        <div className="mt-3"><Field label="审核原因（写入审计记录）"><Input value={reason} onChange={(event) => setReason(event.target.value)} /></Field></div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button tone="primary" disabled={!reason.trim()} busy={pending === `approve-${item.id}`} onClick={() => decide("approve")}>批准原评估</Button>
          <Button disabled={!reason.trim()} busy={pending === `correct-${item.id}`} onClick={correct}>保存修正</Button>
          <Button tone="danger" disabled={!reason.trim()} busy={pending === `reject-${item.id}`} onClick={() => decide("reject")}>驳回</Button>
        </div>
      </details>
    </Card>
  );
}

export default function SellerImpactAdmin({ loaderData }: ComponentProps<typeof loader>) {
  return (
    <AdminPage title="卖家影响审核" subtitle="私有通知只保存已确认的脱敏文本；任何人工批准、修正或驳回都会写入审计记录。">
      <div className="mb-5 grid gap-3 sm:grid-cols-4">
        <Card><div className="text-[12px] text-ink-4">状态</div><div className="mt-1 text-[20px] font-semibold text-ink">{loaderData.readiness.status}</div></Card>
        {(["pending", "approved", "corrected"] as const).map((key) => <Card key={key}><div className="text-[12px] text-ink-4">{key}</div><div className="num mt-1 text-[20px] font-semibold text-ink">{loaderData.counts[key] ?? 0}</div></Card>)}
      </div>
      <NoticeForm />
      <div className="mb-3 mt-7 flex items-end justify-between"><h2 className="text-[17px] font-semibold text-ink">最近评估</h2><span className="text-[12px] text-ink-4">待审核项目不会触发即时提醒</span></div>
      {loaderData.assessments.length ? loaderData.assessments.map((item) => <ReviewCard key={item.id} item={item} />) : <Card><p className="py-8 text-center text-[13px] text-ink-4">暂无评估。模型调用默认关闭。</p></Card>}
    </AdminPage>
  );
}
