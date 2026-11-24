import { useState } from "react";
import type { AdminModelRegistry } from "@aihot/contracts/admin";
import { useAdminAction } from "./action";
import { Button, Card, Field, Input, Select } from "./ui";

type Model = AdminModelRegistry["models"][number];
const emptyModel: Model = { id: "", connectionId: "", name: "", model: "", kind: "chat", enabled: true, vision: false, jsonMode: true, dimensions: 0, reasoningTokens: 0, inputCny: null, outputCny: null, extra: {} };
export function ModelRegistryEditor({ registry: r }: { registry: AdminModelRegistry }) {
  const { run, pending } = useAdminAction();
  const [connection, setConnection] = useState({ id: "", name: "", baseUrl: "", apiKey: "" });
  const [model, setModel] = useState<Model>(emptyModel);
  const [extra, setExtra] = useState("{}");
  const [error, setError] = useState("");
  const saveModel = async () => {
    try {
      const parsed = JSON.parse(extra);
      if (await run("POST", "/api/admin/model-registry", { action: "model", value: { ...model, extra: parsed } }, { success: "模型已保存" })) { setModel(emptyModel); setExtra("{}"); setError(""); }
    } catch { setError("额外参数需要有效的 JSON 对象"); }
  };
  return <div className="mb-5 grid gap-5">
    <Card title="服务连接（OpenAI 兼容接口）">
      <p className="mb-3 text-sm text-ink-3">填入服务商 API 地址和密钥，同一连接可以添加多个模型。密钥只保存在后端，编辑时留空表示保留。</p>
      <div className="mb-3 flex flex-wrap gap-2">{r.connections.map((c) => <Button key={c.id} size="sm" onClick={() => setConnection({ id: c.id, name: c.name, baseUrl: c.baseUrl, apiKey: "" })}>{c.name} · {c.hasKey ? "密钥已配置" : "未配置密钥"}</Button>)}</div>
      <form className="grid gap-3 md:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); if (await run("POST", "/api/admin/model-registry", { action: "connection", value: connection }, { success: "连接已保存" })) setConnection({ id: "", name: "", baseUrl: "", apiKey: "" }); }}>
        <Field label="连接标识（小写字母、数字、连字符）"><Input required value={connection.id} onChange={(e) => setConnection({ ...connection, id: e.target.value })} /></Field>
        <Field label="显示名称"><Input required value={connection.name} onChange={(e) => setConnection({ ...connection, name: e.target.value })} /></Field>
        <Field label="API 基础地址（包含 /v1 等前缀）"><Input required type="url" placeholder="https://服务地址/v1" value={connection.baseUrl} onChange={(e) => setConnection({ ...connection, baseUrl: e.target.value })} /></Field>
        <Field label="API Key"><Input type="password" autoComplete="new-password" value={connection.apiKey} onChange={(e) => setConnection({ ...connection, apiKey: e.target.value })} /></Field>
        <Button type="submit" disabled={!!pending}>保存连接</Button>
      </form>
    </Card>
    <Card title="自定义模型">
      <div className="mb-4 grid gap-2">{r.models.map((m) => <div key={m.id} className="flex flex-wrap items-center gap-3">
        <span>{m.name} · {m.model} · {m.kind === "embedding" ? "向量" : "文本"}{m.enabled ? "" : " · 已停用"}{m.inputCny === null || m.outputCny === null ? " · 价格未完整配置" : ""}</span>
        <Button size="sm" onClick={() => { setModel(m); setExtra(JSON.stringify(m.extra, null, 2)); }}>编辑</Button>
        <Button size="sm" disabled={!m.enabled || !!pending} onClick={() => { void run("POST", `/api/admin/model-registry/${m.id}/test`, {}, { success: "连接与输出格式测试通过" }); }}>测试（可能计费）</Button>
      </div>)}</div>
      <form className="grid gap-3 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void saveModel(); }}>
        <Field label="模型标识（小写字母、数字、连字符）"><Input required value={model.id} onChange={(e) => setModel({ ...model, id: e.target.value })} /></Field>
        <Field label="显示名称"><Input required value={model.name} onChange={(e) => setModel({ ...model, name: e.target.value })} /></Field>
        <Field label="服务连接"><Select required value={model.connectionId} onChange={(e) => setModel({ ...model, connectionId: e.target.value })}><option value="">请选择</option>{r.connections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="服务商的模型 ID"><Input required value={model.model} onChange={(e) => setModel({ ...model, model: e.target.value })} /></Field>
        <Field label="类型"><Select value={model.kind} onChange={(e) => setModel({ ...model, kind: e.target.value as Model["kind"] })}><option value="chat">文本 / 图片理解</option><option value="embedding">向量</option></Select></Field>
        <Field label="状态"><Select value={String(model.enabled)} onChange={(e) => setModel({ ...model, enabled: e.target.value === "true" })}><option value="true">启用</option><option value="false">停用（先切换正在使用的任务）</option></Select></Field>
        {([['inputCny', '输入价格（元 / 百万 token，留空为未知）'], ['outputCny', '输出价格（元 / 百万 token，向量填 0）']] as const).map(([key, label]) => <Field key={key} label={label}><Input type="number" min="0" step="any" value={model[key] ?? ""} onChange={(e) => setModel({ ...model, [key]: e.target.value === "" ? null : Number(e.target.value) })} /></Field>)}
        {model.kind === "embedding" ? <Field label="向量维度（0 表示由服务商决定）"><Input type="number" min="0" value={model.dimensions} onChange={(e) => setModel({ ...model, dimensions: Number(e.target.value) })} /></Field> : <>
          <Field label="支持图片理解"><Select value={String(model.vision)} onChange={(e) => setModel({ ...model, vision: e.target.value === "true" })}><option value="false">否</option><option value="true">是</option></Select></Field>
          <Field label="支持 JSON 模式"><Select value={String(model.jsonMode)} onChange={(e) => setModel({ ...model, jsonMode: e.target.value === "true" })}><option value="true">是</option><option value="false">否（仍需返回可解析 JSON）</option></Select></Field>
          <Field label="额外推理 token 额度"><Input type="number" min="0" value={model.reasoningTokens} onChange={(e) => setModel({ ...model, reasoningTokens: Number(e.target.value) })} /></Field>
        </>}
        <Field label="额外请求参数（JSON，不填写密钥）"><Input value={extra} onChange={(e) => setExtra(e.target.value)} /></Field>
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={!!pending}>保存模型</Button>
        <Button type="button" onClick={() => { setModel(emptyModel); setExtra("{}"); }}>清空，添加新模型</Button>
      </form>
    </Card>
    <Card title="向量模型分配">
      <p className="mb-3 text-sm text-ink-3">更换模型、服务地址或维度后，后续任务会生成对应的新向量。未填写价格时费用无法准确估算，预算仍按每次调用的最低预留额控制。</p>
      <Field label="向量模型"><Select value={r.embedding ?? ""} onChange={(e) => { void run("POST", "/api/admin/model-registry", { action: "embedding", value: e.target.value || null }, { success: "向量模型已切换" }); }}><option value="">部署默认（环境变量）</option>{r.models.filter((m) => m.enabled && m.kind === "embedding").map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select></Field>
    </Card>
  </div>;
}
