import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { before, after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
let web: ChildProcess;
let origin = "", logs = "";
const writes: Array<{ body: any; csrf: string | string[] | undefined }> = [];
const registry = { connections: [] as any[], models: [] as any[], embedding: null };
const api = createServer(async (req, res) => {
  const path = new URL(req.url!, "http://local").pathname;
  res.setHeader("content-type", "application/json");
  if (req.method === "POST") {
    let text = ""; for await (const chunk of req) text += chunk;
    const body = JSON.parse(text); writes.push({ body, csrf: req.headers["x-csrf-token"] });
    if (body.action === "connection") { const { apiKey, ...value } = body.value; registry.connections = [{ ...value, hasKey: !!apiKey }]; }
    if (body.action === "model") registry.models = [body.value];
    return res.end(JSON.stringify(registry));
  }
  if (path === "/api/admin/me") return res.end(JSON.stringify({ name: "Test", csrf: "test-csrf", dev: true }));
  if (path === "/api/admin/models") return res.end(JSON.stringify({ days: 7, capabilities: [], choices: [], history: [], benches: [] }));
  if (path === "/api/admin/model-registry") return res.end(JSON.stringify(registry));
  res.end("{}");
});
before(async () => {
  api.listen(0, "127.0.0.1"); await once(api, "listening");
  web = spawn(process.execPath, [fileURLToPath(new URL("../server.ts", import.meta.url))], { env: { ...process.env, WEB_PORT: "0", API_BASE_URL: `http://127.0.0.1:${(api.address() as AddressInfo).port}` }, stdio: ["ignore", "pipe", "pipe"] });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(logs)), 15000);
    web.stderr!.on("data", (c) => { logs += c; });
    web.stdout!.on("data", (c) => { logs += c; const match = logs.match(/"msg":"web started","port":(\d+)/); if (match) { origin = `http://127.0.0.1:${match[1]}`; clearTimeout(timer); resolve(); } });
    web.on("exit", () => { clearTimeout(timer); reject(new Error(logs)); });
  });
});
after(async () => {
  if (web?.exitCode === null) { web.kill("SIGTERM"); await once(web, "exit"); }
  api.closeAllConnections(); await new Promise<void>((resolve) => api.close(() => resolve()));
});
test("admin can add a connection and arbitrary model without exposing the key after save", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`${origin}/admin/models`);
    const field = (label: string) => page.locator("label").filter({ hasText: label }).locator("input");
    await field("连接标识").fill("local"); await field("显示名称").first().fill("Local provider");
    await field("API 基础地址").fill("http://127.0.0.1:9999/v1"); await field("API Key").fill("fake-browser-secret");
    await page.getByRole("button", { name: "保存连接", exact: true }).click();
    await page.getByRole("button", { name: /Local provider · 密钥已配置/ }).waitFor();
    assert.equal(await field("API Key").inputValue(), "");
    await field("模型标识").fill("free-choice"); await field("显示名称").nth(1).fill("My model");
    await page.locator("label").filter({ hasText: /^服务连接/ }).locator("select").selectOption("local");
    await field("服务商的模型 ID").fill("any-provider-model");
    await page.getByRole("button", { name: "保存模型", exact: true }).click();
    await page.getByText(/My model · any-provider-model/).waitFor();
    assert.equal(writes[0]!.csrf, "test-csrf");
    assert.equal(writes[1]!.body.value.model, "any-provider-model");
    assert.equal((await page.content()).includes("fake-browser-secret"), false);
  } finally { await browser.close(); }
});
