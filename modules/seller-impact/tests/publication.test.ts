import "../../../tests/setup.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { beijingAt, beijingDate } from "@aihot/contracts/time";
import { EDITION_TIMES } from "@aihot/site";
import { closeDb, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { publishArticle } from "@aihot/backend/publication/publish";
import { setVisibility } from "@aihot/backend/admin/content";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { stub, tag } from "../../../tests/setup.ts";
import { listAssessments } from "../repository.ts";
import { deliverUrgent, retryFailedDeliveries, sendDailyBrief } from "../delivery.ts";

const runTag = tag();
const cards: string[] = [];
const webhook = await stub((_hit, req) => { cards.push(req.body); return { code: 19001, msg: "explicit fake failure" }; });
process.env.SELLER_IMPACT_FEISHU_MODE = "test";
process.env.FEISHU_SELLER_RADAR_TEST_WEBHOOK_URL = webhook.url;
const filters = { marketplace: null, windowDays: 30, minimumPriority: 0, reviewStatus: null, businessDimension: null, evidenceLevel: null };

after(async () => {
  delete process.env.SELLER_IMPACT_FEISHU_MODE;
  delete process.env.FEISHU_SELLER_RADAR_TEST_WEBHOOK_URL;
  await webhook.close();
  await stopBoss();
  await closeDb();
});

async function assessment(target: { articleId?: string; noticeId?: number }, revision = 1, review = "approved") {
  const scores = { profitCost: 5, accountCompliance: 5, trafficRevenue: 4, inventoryOperations: 4, scope: 4 };
  const key = target.articleId ?? String(target.noticeId);
  const [row] = await sql<{ id: number; alert_fingerprint: string }[]>`
    INSERT INTO seller_impact_assessments (
      target_kind, target_key, article_id, notice_id, input_revision, event_key, title, change_summary,
      marketplaces, affected_sellers, operating_impact, business_dimensions, evidence_level, evidence_quote,
      judge_a, judge_b, scores, impact_score, urgency, priority, review_status, alert_eligible, alert_fingerprint
    ) VALUES (
      ${target.articleId ? "public_article" : "private_notice"}, ${key}, ${target.articleId ?? null}, ${target.noticeId ?? null},
      ${revision}, ${`event:${key}`}, ${`title:${key}:r${revision}`}, '官方费用变化', ARRAY['US'], 'FBA 卖家', '贡献利润下降',
      ARRAY['fees_logistics'], ${target.articleId ? "T1" : "PRIVATE"}, 'Continuous original evidence of the fee change.',
      '{}'::jsonb, '{}'::jsonb, ${sql.json(scores)}, 90, 100, 92.5, ${review}, ${!!target.articleId}, ${`fingerprint:${key}:r${revision}`}
    ) RETURNING id, alert_fingerprint`;
  return row!;
}

async function publicArticle(source: string) {
  const { articleId } = await upsertMaterial({ sourceId: source, url: `https://example.test/${tag()}`, title: "Official change",
    bodyText: "Continuous original evidence of the fee change.", bodyStatus: "ok", via: "fetch", publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected)
    VALUES (${articleId}, 1, 'rule', 'pass', 'fees-logistics', '官方费用变化', '官方费用变化摘要。', '经营成本变化', 90, true)`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) });
  return articleId;
}

test("withdrawal, isolation and missing publication remove derived impact content and cancel alert retries", async () => {
  const source = `impact-publication-${runTag}`;
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode) VALUES (${source}, 'Official source', 'rss', 'T1', 'editorial')`;
  const articleId = await publicArticle(source);
  const row = await assessment({ articleId });
  assert.ok((await listAssessments(filters, false)).some((item) => item.id === row.id));
  assert.equal((await deliverUrgent(row.id)).status, "failed");
  const hits = webhook.hits();
  await setVisibility(articleId, { visibility: "withdrawn", reason: "withdrawal test", version: 0 }, "test");
  assert.ok(!(await listAssessments(filters, false)).some((item) => item.id === row.id));
  assert.equal((await deliverUrgent(row.id)).status, "ineligible");
  await sql`UPDATE seller_impact_deliveries SET retry_at = now() - interval '1 minute' WHERE fingerprint = ${row.alert_fingerprint}`;
  assert.equal((await retryFailedDeliveries()).retried, 0);
  assert.equal(webhook.hits(), hits);

  const otherId = await publicArticle(source);
  const other = await assessment({ articleId: otherId });
  await sql`UPDATE sources SET participation_mode = 'isolated' WHERE id = ${source}`;
  assert.ok(!(await listAssessments(filters, false)).some((item) => item.id === other.id));
  await sql`UPDATE sources SET participation_mode = 'editorial' WHERE id = ${source}`;
  await sql`DELETE FROM publications WHERE article_id = ${otherId}`;
  assert.equal((await deliverUrgent(other.id)).status, "ineligible");
});

test("a private-only issue works, and newer pending or rejected revisions suppress old approvals", async () => {
  const day = "2099-11-02";
  const end = beijingAt(day, EDITION_TIMES.daily);
  const now = new Date(end.getTime() + 5 * 60_000);
  const [notice] = await sql<{ id: number }[]>`INSERT INTO seller_impact_private_notices
    (title, redacted_text, marketplaces, content_sha256, created_by)
    VALUES ('Private notice', 'Confirmed redacted internal evidence.', ARRAY['US'], ${`private-${runTag}`}, 'test') RETURNING id`;
  const old = await assessment({ noticeId: notice!.id });
  await sql`UPDATE seller_impact_assessments SET updated_at = ${new Date(end.getTime() - 60_000)} WHERE id = ${old.id}`;
  const newer = await assessment({ noticeId: notice!.id }, 2, "pending");
  await sql`UPDATE seller_impact_assessments SET updated_at = ${new Date(end.getTime() - 30_000)} WHERE id = ${newer.id}`;
  const hits = webhook.hits();
  assert.equal((await sendDailyBrief(now)).status, "report_pending");
  assert.equal(webhook.hits(), hits, "pending revision must not revive the old approved revision");
  await sql`UPDATE seller_impact_assessments SET review_status = 'rejected' WHERE id = ${newer.id}`;
  assert.equal((await sendDailyBrief(now)).status, "report_pending");
  assert.equal(webhook.hits(), hits);
  await sql`UPDATE seller_impact_assessments SET review_status = 'approved' WHERE id = ${newer.id}`;
  assert.equal((await sendDailyBrief(now)).status, "failed", "fake webhook receives a private-only daily issue");
  assert.equal(webhook.hits(), hits + 1);
  assert.ok(cards.at(-1)!.includes("本期仅含私有通知"));
  assert.ok(cards.at(-1)!.includes(`:r2`));
  assert.ok(!cards.at(-1)!.includes(`:r1`));
  const [delivery] = await sql<{ subject_key: string }[]>`SELECT subject_key FROM seller_impact_deliveries WHERE kind = 'daily'`;
  assert.equal(delivery!.subject_key, beijingDate(now));
});
