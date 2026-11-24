// Local browser verification. Uses fictional canaries, intercepts notice submission before the
// server, and leaves no business rows, screenshots, browser profiles or credentials on disk.
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { credential } from "@aihot/backend/config";

const at = process.argv.indexOf("--base");
const base = new URL(at >= 0 ? process.argv[at + 1]! : "http://127.0.0.1:3000");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(base.hostname), "credentialed browser smoke is local-only");
const password = credential("auth", "ADMIN_PASSWORD");
assert.ok(password, "configure the local admin password first");
const browser = await chromium.launch({ channel: "chromium" });
const context = await browser.newContext({ baseURL: base.origin, userAgent: "seller-radar-browser-smoke" });
let loggedIn = false;
try {
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // Page requests never leave the local site, even if a third-party resource is later introduced.
  await context.route("**/*", (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  await page.goto("/impact");
  await expect(page.getByRole("heading", { name: "卖家影响与行动榜" })).toBeVisible();
  await page.getByRole("combobox", { name: "市场", exact: true }).selectOption("DE");
  await page.getByRole("combobox", { name: "经营维度" }).selectOption("fees_logistics");
  await page.getByRole("combobox", { name: "证据等级" }).selectOption("T1");
  await page.getByRole("button", { name: "筛选", exact: true }).click();
  await expect(page).toHaveURL(/marketplace=DE.*businessDimension=fees_logistics.*evidenceLevel=T1/);
  await expect(page.getByRole("heading", { name: "卖家影响与行动榜" })).toBeVisible();
  console.log("PASS browser impact page and market/dimension/evidence filters");

  const login = await context.request.post("/api/auth/password", {
    form: { password, return: "/admin/seller-impact" }, headers: { origin: base.origin }, maxRedirects: 0,
  });
  assert.equal(login.status(), 303);
  loggedIn = true;
  await page.goto("/admin/seller-impact");
  await expect(page.getByRole("heading", { name: "卖家影响审核", exact: true })).toBeVisible();
  const form = page.locator("section").filter({ has: page.getByRole("heading", { name: "录入 Seller Central 私有通知" }) });
  const field = (label: string, input: "input" | "textarea") => form.locator("label").filter({ has: page.getByText(label, { exact: true }) }).locator(input);
  const title = field("内部标题", "input");
  const raw = field("通知原文", "textarea");
  const preview = field("脱敏预览（提交前可继续编辑）", "textarea");
  const names = field("需额外遮盖的人名（可选）", "input");
  const canaries = ["audit-fixture@example.invalid", "111-1234567-7654321", "B0TEST1234", "A1234567890123", "Canary Redwood"];
  const original = `Fictional test only\nEmail: ${canaries[0]}\nOrder: ${canaries[1]}\nASIN: ${canaries[2]}\nSeller: ${canaries[3]}\n${canaries[4]}\nEffective: 2027-01-01`;
  const outgoing: string[] = [];
  const submissions: Array<{ title: string; redactedText: string; marketplaces: string[] }> = [];
  page.on("request", (request) => outgoing.push(request.url() + (request.postData() ?? "")));
  await page.route("**/api/admin/seller-impact/notices", async (route) => {
    assert.equal(route.request().method(), "POST");
    submissions.push(JSON.parse(route.request().postData()!));
    // No test notice reaches the real server or triggers an assessment job.
    await route.fulfill({ status: 202, contentType: "application/json", body: '{"id":0}' });
  });
  await title.fill(`Fictional order ${canaries[1]}`);
  await raw.fill(original);
  await names.fill(canaries[4]!);
  await expect(form.getByRole("button", { name: "确认仅提交脱敏文本" })).toBeDisabled();
  await form.getByRole("button", { name: "生成脱敏预览" }).click();
  const redacted = await preview.inputValue();
  assert.ok(redacted.includes("2027-01-01"));
  for (const canary of canaries) assert.ok(!redacted.includes(canary));
  assert.equal(await raw.inputValue(), original);
  assert.equal(submissions.length, 0, "previewing never submits a notice");
  const confirmed = `${redacted}\n人工补充：请核实适用市场。`;
  await preview.fill(confirmed);
  await form.getByRole("button", { name: "确认仅提交脱敏文本" }).click();
  await expect.poll(() => submissions.length).toBe(1);
  const submitted = submissions[0]!;
  assert.deepEqual(Object.keys(submitted).sort(), ["marketplaces", "redactedText", "title"]);
  assert.equal(submitted.redactedText, confirmed);
  for (const canary of canaries) assert.ok(outgoing.every((request) => !request.includes(canary)), "raw canaries cannot leave the browser");
  await expect(raw).toHaveValue("");
  await expect(preview).toHaveValue("");
  const storage = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
  for (const canary of canaries) assert.ok(!storage.includes(canary), "raw canaries cannot persist in browser storage");
  assert.deepEqual(errors, []);
  console.log("PASS local redaction, editable confirmation and redacted-only intercepted payload; no notice stored");
} finally {
  try {
    if (loggedIn) await context.request.post("/api/auth/logout", { headers: { origin: base.origin }, maxRedirects: 0 });
  } finally {
    await context.close();
    await browser.close();
  }
}
