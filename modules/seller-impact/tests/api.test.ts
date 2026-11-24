import "../../../tests/setup.ts";
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { config } from "@aihot/backend/config";
import { closeDb, sql } from "@aihot/backend/db";
import { stopBoss } from "@aihot/backend/jobs/queue";
import { sha256 } from "@aihot/backend/lib/ids";
import { installModules } from "@aihot/backend/modules";
import { buildApp } from "../../../apps/api/src/app.ts";
import { tag } from "../../../tests/setup.ts";
import { redactSellerNotice } from "../redaction.ts";
import { sellerImpactServer } from "../server.ts";

installModules([sellerImpactServer]);

const runTag = tag();
const gate = `gate-${runTag}-0123456789`;
process.env.SELLER_RADAR_REQUIRE_GATE = "true";
process.env.SELLER_RADAR_GATE_TOKEN = gate;
config.modelCallsEnabled = false;

const claims = { appId: `seller-impact-app-${runTag}`, unionId: `seller-impact-user-${runTag}`, email: null };
process.env.FEISHU_LOGIN_APP_ID = claims.appId;
process.env.FEISHU_LOGIN_APP_SECRET = "test-app-secret";
config.adminUnionIds = [claims.unionId];

const token = `seller-impact-session-${runTag}`;
const csrf = `seller-impact-csrf-${runTag}`;
const [user] = await sql<{ id: number }[]>`INSERT INTO admin_users (display_name) VALUES ('Seller reviewer') RETURNING id`;
const binding = createHmac("sha256", process.env.SESSION_SECRET!)
  .update(JSON.stringify(["admin-session-v1", "feishu", claims]))
  .digest("hex");
await sql`
  INSERT INTO admin_sessions (id_hash, user_id, csrf_token, expires_at, auth_method, auth_binding, auth_claims)
  VALUES (${sha256(token)}, ${user!.id}, ${csrf}, now() + interval '1 hour', 'feishu', ${binding}, ${sql.json(claims)})`;

const [seedNotice] = await sql<{ id: number }[]>`
  INSERT INTO seller_impact_private_notices (title, redacted_text, marketplaces, content_sha256, created_by)
  VALUES ('Private seed', 'This is already redacted private notice content for filtering.', ARRAY['US'], ${`seed-${runTag}`}, 'test')
  RETURNING id`;
const scores = { profitCost: 4, accountCompliance: 4, trafficRevenue: 3, inventoryOperations: 4, scope: 3 };
const actions = [{ action: "核对库存", deadline: null, rationale: "确认费用范围" }];
const judge = {
  change: "费用变化", marketplaces: ["US"], effectiveDate: "2026-10-15",
  affectedSellers: "美国站 FBA 卖家", businessDimensions: ["fees_logistics"], scores,
  operatingImpact: "库存持有成本增加。", actions, evidenceQuote: "already redacted private notice",
};
const [seedAssessment] = await sql<{ id: number }[]>`
  INSERT INTO seller_impact_assessments (
    target_kind, target_key, notice_id, input_revision, event_key, title, change_summary, marketplaces,
    effective_date, affected_sellers, operating_impact, business_dimensions, evidence_level, evidence_quote,
    judge_a, judge_b, scores, impact_score, urgency, priority, actions, review_status, alert_fingerprint
  ) VALUES (
    'private_notice', ${String(seedNotice!.id)}, ${seedNotice!.id}, 1, ${`private:${runTag}:US:2026-10-15`},
    'Private seed', '费用变化', ARRAY['US'], '2026-10-15', '美国站 FBA 卖家', '库存持有成本增加。',
    ARRAY['fees_logistics'], 'PRIVATE', 'already redacted private notice', ${sql.json(judge)}, ${sql.json(judge)},
    ${sql.json(scores)}, 72, 75, 72.75, ${sql.json(actions)}, 'approved', ${`fingerprint-${runTag}`}
  ) RETURNING id`;

const app = await buildApp();
const cookie = `aihot_admin=${token}`;
const auth = { cookie, "x-seller-radar-gate": gate };

after(async () => {
  delete process.env.SELLER_RADAR_REQUIRE_GATE;
  delete process.env.SELLER_RADAR_GATE_TOKEN;
  await app.close();
  await stopBoss();
  await closeDb();
});

test("private impact data stays out of the anonymous internal read endpoint", async () => {
  const anonymous = await app.inject("/api/site/seller-impact?includePrivate=1");
  assert.equal(anonymous.statusCode, 200);
  assert.equal(anonymous.json().privateIncluded, false);
  assert.equal(anonymous.json().items.length, 0);

  const outsideGate = await app.inject({
    url: "/api/site/seller-impact?includePrivate=1",
    headers: { cookie },
  });
  assert.equal(outsideGate.json().privateIncluded, false);
  assert.equal(outsideGate.json().items.length, 0);

  const privateView = await app.inject({
    url: "/api/site/seller-impact?includePrivate=1&marketplace=&reviewStatus=&businessDimension=fees_logistics&evidenceLevel=PRIVATE",
    headers: auth,
  });
  assert.equal(privateView.statusCode, 200);
  assert.equal(privateView.json().privateIncluded, true);
  assert.equal(privateView.json().items.length, 1);
  assert.equal(privateView.json().items[0].operatingImpact, "库存持有成本增加。");

  const filtered = await app.inject({
    url: "/api/site/seller-impact?includePrivate=1&businessDimension=ads_traffic",
    headers: auth,
  });
  assert.equal(filtered.json().items.length, 0);
});

test("admin endpoints require an app session, the full-site gate and CSRF", async () => {
  assert.equal((await app.inject("/api/admin/seller-impact")).statusCode, 401);
  assert.equal((await app.inject({ url: "/api/admin/seller-impact", headers: { cookie } })).statusCode, 403);
  assert.equal((await app.inject({ url: "/api/admin/seller-impact", headers: auth })).statusCode, 200);
  assert.equal((await app.inject({
    method: "POST",
    url: "/api/admin/seller-impact/notices",
    headers: auth,
    payload: { title: "Missing CSRF", redactedText: "This content is long enough and already redacted.", marketplaces: ["US"] },
  })).statusCode, 403);
});

test("approving a dated assessment preserves its calendar date and event identity", async () => {
  const response = await app.inject({
    method: "PATCH",
    url: `/api/admin/seller-impact/assessments/${seedAssessment!.id}`,
    headers: { ...auth, "x-csrf-token": csrf },
    payload: { decision: "approve", reason: "核对证据与生效日期" },
  });
  assert.equal(response.statusCode, 200);
  const [row] = await sql<{ effective_date: string; event_key: string }[]>`
    SELECT effective_date::text, event_key FROM seller_impact_assessments WHERE id = ${seedAssessment!.id}`;
  assert.equal(row!.effective_date, "2026-10-15");
  assert.equal(row!.event_key, `private:${runTag}:US:2026-10-15`);
});

test("unredacted input is rejected and only the confirmed preview reaches durable storage", async () => {
  const rawSecret = "Contact owner@example.com about order 123-1234567-1234567 and ASIN B0ABC12DEF before 2026-10-15.";
  const denied = await app.inject({
    method: "POST",
    url: "/api/admin/seller-impact/notices",
    headers: { ...auth, "x-csrf-token": csrf },
    payload: { title: "Raw notice must fail", redactedText: rawSecret, marketplaces: ["US"] },
  });
  assert.equal(denied.statusCode, 400);
  assert.equal(denied.json().code, "redaction_required");

  const unsafeTitle = await app.inject({
    method: "POST",
    url: "/api/admin/seller-impact/notices",
    headers: { ...auth, "x-csrf-token": csrf },
    payload: { title: "ASIN B0ABC12DEF fee notice", redactedText: "This content is long enough and already redacted.", marketplaces: ["US"] },
  });
  assert.equal(unsafeTitle.statusCode, 400);
  assert.equal(unsafeTitle.json().code, "redaction_required");

  const preview = redactSellerNotice(rawSecret).text;
  const accepted = await app.inject({
    method: "POST",
    url: "/api/admin/seller-impact/notices",
    headers: { ...auth, "x-csrf-token": csrf },
    payload: { title: "Confirmed redacted notice", redactedText: preview, marketplaces: ["US"] },
  });
  assert.equal(accepted.statusCode, 201);
  assert.equal(accepted.headers["cache-control"], "no-store");

  const [stored] = await sql<{ redacted_text: string }[]>`
    SELECT redacted_text FROM seller_impact_private_notices WHERE id = ${accepted.json().id}`;
  assert.equal(stored!.redacted_text, preview);
  for (const secret of ["owner@example.com", "123-1234567-1234567", "B0ABC12DEF"]) {
    assert.equal(stored!.redacted_text.includes(secret), false);
  }
  const auditRows = await sql<{ row: string }[]>`
    SELECT row_to_json(a)::text AS row FROM audit_log a WHERE subject = ${`seller-impact-notice:${accepted.json().id}`}`;
  assert.equal(auditRows.length, 1);
  for (const secret of ["owner@example.com", "123-1234567-1234567", "B0ABC12DEF"]) {
    assert.equal(auditRows[0]!.row.includes(secret), false);
  }

  const otherMarket = await app.inject({
    method: "POST",
    url: "/api/admin/seller-impact/notices",
    headers: { ...auth, "x-csrf-token": csrf },
    payload: { title: "Confirmed redacted notice", redactedText: preview, marketplaces: ["CA"] },
  });
  assert.equal(otherMarket.statusCode, 201, "the same redacted notice may legitimately have a different market scope");

  const exactDuplicate = await app.inject({
    method: "POST",
    url: "/api/admin/seller-impact/notices",
    headers: { ...auth, "x-csrf-token": csrf },
    payload: { title: "Confirmed redacted notice", redactedText: preview, marketplaces: ["US"] },
  });
  assert.equal(exactDuplicate.statusCode, 409);
});

test("invalid market, dimension and evidence filters are client errors", async () => {
  for (const query of ["marketplace=USA", "businessDimension=pricing", "evidenceLevel=OFFICIAL"]) {
    assert.equal((await app.inject(`/api/site/seller-impact?${query}`)).statusCode, 400, query);
  }
});
