import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { sql } from "../db.ts";
import { credential } from "../config.ts";
import { audit } from "../audit.ts";

const id = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
export const connectionSchema = z.object({
  id, name: z.string().trim().min(1).max(100),
  baseUrl: z.string().refine((s) => {
    const url = URL.parse(s);
    return url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
  }, "需要不含凭据、查询参数的 HTTP(S) 地址"),
  apiKey: z.string().trim().max(4096).optional(),
}).strict();
export const registeredModelSchema = z.object({
  id, connectionId: id, name: z.string().trim().min(1).max(100), model: z.string().trim().min(1).max(200),
  kind: z.enum(["chat", "embedding"]), enabled: z.boolean(), vision: z.boolean(), jsonMode: z.boolean(),
  dimensions: z.number().int().min(0).max(65536), reasoningTokens: z.number().int().min(0).max(200000),
  inputCny: z.number().finite().nonnegative().nullable(), outputCny: z.number().finite().nonnegative().nullable(),
  extra: z.record(z.string(), z.unknown()).refine((v) => !Object.keys(v).some((k) => ["model", "messages", "input", "stream", "api_key", "authorization"].includes(k)), "额外参数不能覆盖模型、内容或认证"),
}).strict();
export type RegisteredModel = z.infer<typeof registeredModelSchema>;
type Connection = Omit<z.infer<typeof connectionSchema>, "apiKey"> & { sealedKey: string };
export interface ModelRegistry { connections: Connection[]; models: RegisteredModel[]; embedding: string | null }
const setting = "modelRegistry";
function key() {
  const secret = credential("auth", "SESSION_SECRET");
  if (!secret || secret.length < 16) throw new Error("保存模型密钥需要至少 16 位 SESSION_SECRET");
  return createHash("sha256").update(`model-registry:${secret}`).digest();
}
export function sealKey(value: string): string {
  const iv = randomBytes(12); const cipher = createCipheriv("aes-256-gcm", key(), iv);
  return Buffer.concat([iv, cipher.update(value, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64");
}
export function openKey(value: string): string {
  const bytes = Buffer.from(value, "base64"); const decipher = createDecipheriv("aes-256-gcm", key(), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString("utf8");
}
export async function registry(): Promise<ModelRegistry> {
  const [row] = await sql<{ value: ModelRegistry }[]>`SELECT value FROM settings WHERE key = ${setting}`;
  return row?.value ?? { connections: [], models: [], embedding: null };
}
export function publicRegistry(r: ModelRegistry) {
  return { ...r, connections: r.connections.map(({ sealedKey, ...c }) => ({ ...c, hasKey: !!sealedKey })) };
}
export async function saveRegistry(input: unknown, actor: string, usedModels: string[]) {
  const command = z.discriminatedUnion("action", [
    z.object({ action: z.literal("connection"), value: connectionSchema }),
    z.object({ action: z.literal("model"), value: registeredModelSchema }),
    z.object({ action: z.literal("embedding"), value: id.nullable() }),
  ]).parse(input);
  return sql.begin(async (tx) => {
    // Serialize whole-document edits across API processes.
    await tx`SELECT pg_advisory_xact_lock(hashtext(${setting}))`;
    const [row] = await tx<{ value: ModelRegistry }[]>`SELECT value FROM settings WHERE key = ${setting}`;
    const r = row?.value ?? { connections: [], models: [], embedding: null };
    const assigned = await tx<{ value: { model?: string } }[]>`SELECT value FROM settings WHERE key LIKE 'models.%'`;
    const inUse = new Set([...usedModels, ...assigned.flatMap((row) => row.value.model ? [row.value.model] : [])]);
    const before = publicRegistry(r);
    if (command.action === "connection") {
      const { apiKey, ...c } = command.value;
      const old = r.connections.find((x) => x.id === c.id);
      if (!apiKey && !old) throw Object.assign(new Error("首次添加连接需要 API Key"), { statusCode: 400 });
      r.connections = [...r.connections.filter((x) => x.id !== c.id), { ...c, sealedKey: apiKey ? sealKey(apiKey) : old!.sealedKey }];
    } else if (command.action === "model") {
      const m = command.value;
      if (!r.connections.some((c) => c.id === m.connectionId)) throw Object.assign(new Error("请先添加服务连接"), { statusCode: 400 });
      const old = r.models.find((x) => x.id === m.id);
      if (inUse.has(`custom:${m.id}`) && (!m.enabled || (old && old.kind !== m.kind))) throw Object.assign(new Error("请先切换正在使用此模型的任务"), { statusCode: 400 });
      if (r.embedding === m.id && (!m.enabled || m.kind !== "embedding")) throw Object.assign(new Error("请先切换向量模型"), { statusCode: 400 });
      r.models = [...r.models.filter((x) => x.id !== m.id), m];
    } else {
      if (command.value && !r.models.some((m) => m.id === command.value && m.enabled && m.kind === "embedding")) throw Object.assign(new Error("请选择已启用的向量模型"), { statusCode: 400 });
      r.embedding = command.value;
    }
    await tx`INSERT INTO settings (key, value, updated_by) VALUES (${setting}, ${tx.json(r as never)}, ${actor}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`;
    await audit(actor, "models.configure", setting, "后台模型配置", before, publicRegistry(r), { db: tx });
    return publicRegistry(r);
  });
}
export function connectionFor(r: ModelRegistry, m: RegisteredModel) {
  const c = r.connections.find((c) => c.id === m.connectionId);
  if (!c) throw new Error("模型服务连接不存在");
  return { baseUrl: c.baseUrl, apiKey: openKey(c.sealedKey) };
}

export function estimateModelCost(m: { inputCny: number | null; outputCny: number | null }, usage: Record<string, unknown> | null) {
  if (m.inputCny === null || m.outputCny === null || !usage) return null;
  const input = Number(usage.prompt_tokens ?? usage.total_tokens ?? 0), output = Number(usage.completion_tokens ?? 0);
  if (!Number.isFinite(input) || !Number.isFinite(output) || input < 0 || output < 0) return null;
  return { amount: (input * m.inputCny + output * m.outputCny) / 1e6, currency: "CNY", basis: "estimated" as const };
}
