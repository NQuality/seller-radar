import assert from "node:assert/strict";
import { test } from "node:test";
import { redactSellerNotice, sensitiveWarnings } from "../redaction.ts";

test("browser redaction covers seller identifiers without destroying effective dates", () => {
  const raw = [
    "生效日期：2026-10-15",
    "邮箱：owner@example.com",
    "电话：+1 (206) 555-0199",
    "订单：123-1234567-1234567",
    "ASIN：B0ABC12DEF",
    "卖家ID：A1B2C3D4E5F6G7",
    "货件：FBA123456789",
    "Merchant Token: TOKEN_ABC12345",
    "Case ID: 12345-ABC",
    "SKU: SLEEP-BLACK-M",
    "姓名：张三",
    "地址：上海市浦东新区测试路 100 号",
  ].join("\n");
  const result = redactSellerNotice(raw);
  assert.match(result.text, /2026-10-15/);
  for (const secret of [
    "owner@example.com", "+1 (206) 555-0199", "123-1234567-1234567", "B0ABC12DEF",
    "A1B2C3D4E5F6G7", "FBA123456789", "TOKEN_ABC12345", "12345-ABC", "SLEEP-BLACK-M", "张三", "测试路",
  ]) assert.equal(result.text.includes(secret), false, secret);
  assert.equal(result.replacements["订单号"], 1, "specific identifiers are redacted before the generic phone rule");
  assert.deepEqual(result.remainingWarnings, []);
  assert.deepEqual(sensitiveWarnings(result.text), []);
});

test("additional names are replaced locally and the server warning rejects residual secrets", () => {
  const result = redactSellerNotice("请联系李雷处理该通知。", ["李雷"]);
  assert.equal(result.text, "请联系[已脱敏:姓名]处理该通知。");
  assert.deepEqual(sensitiveWarnings("仍有 seller@example.com 和 B0ABC12DEF"), ["邮箱", "ASIN"]);
});
