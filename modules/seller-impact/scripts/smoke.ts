// Read-only module checks plus a temporary real admin login. No notification or assessment is created.
import assert from "node:assert/strict";
import { z } from "zod";
import { credential } from "@aihot/backend/config";

const at = process.argv.indexOf("--base");
const base = new URL(at >= 0 ? process.argv[at + 1]! : "http://127.0.0.1:3000");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(base.hostname), "this credentialed smoke test is local-only");
const password = credential("auth", "ADMIN_PASSWORD");
assert.ok(password, "configure the local admin password first");
let cookie = "";
const readSchema = z.object({ privateIncluded: z.boolean() });
async function get(path: string, authenticated = false) {
  return fetch(new URL(path, base), {
    redirect: "manual", signal: AbortSignal.timeout(30_000),
    headers: { ...(authenticated ? { cookie } : {}), "user-agent": "seller-radar-local-smoke" },
  });
}
try {
  const page = await get("/impact");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /卖家雷达/);
  const anonymous = await get("/api/site/seller-impact?includePrivate=1");
  assert.equal(anonymous.status, 200);
  assert.equal(readSchema.parse(await anonymous.json()).privateIncluded, false);
  assert.equal((await get("/api/admin/seller-impact")).status, 401);
  console.log("PASS impact page, anonymous privacy boundary and admin protection");
  const login = await fetch(new URL("/api/auth/password", base), {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(30_000),
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "seller-radar-local-smoke", origin: base.origin },
    body: new URLSearchParams({ password, return: "/admin/seller-impact" }),
  });
  assert.equal(login.status, 303);
  cookie = (login.headers.get("set-cookie") ?? "").split(";")[0]!;
  assert.ok(cookie.startsWith("aihot_admin="), "local admin authentication must establish a session");
  const review = await get("/api/admin/seller-impact", true);
  assert.equal(review.status, 200);
  assert.match(review.headers.get("cache-control") ?? "", /no-store/);
  const overview = z.object({ readiness: z.object({ status: z.enum(["PROVISIONAL", "HOLD", "READY"]) }) }).parse(await review.json());
  const adminPage = await get("/admin/seller-impact", true);
  assert.equal(adminPage.status, 200);
  assert.match(await adminPage.text(), /脱敏/);
  const privateView = await get("/api/site/seller-impact?includePrivate=1", true);
  assert.equal(privateView.status, 200);
  assert.equal(readSchema.parse(await privateView.json()).privateIncluded, true);
  assert.match(privateView.headers.get("cache-control") ?? "", /no-store/);
  console.log(`PASS real admin login, review page and private read (status=${overview.readiness.status})`);
} finally {
  if (cookie) await fetch(new URL("/api/auth/logout", base), {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(30_000),
    headers: { cookie, origin: base.origin, "user-agent": "seller-radar-local-smoke" },
  });
}
