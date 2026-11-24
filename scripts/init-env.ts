// Local bootstrap: public configuration in .env, generated secrets only in .credentials/.
// Never prints secrets, accepts provider keys on the command line, or overwrites existing files.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function initEnv(root: string): void {
  const envFile = path.join(root, ".env");
  const credentialDir = path.join(root, ".credentials");
  if (existsSync(envFile) || existsSync(credentialDir)) {
    throw new Error(".env 或 .credentials/ 已经存在，未覆盖。请在本机检查现有配置。");
  }
  const secret = () => randomBytes(32).toString("hex");
  const databasePassword = secret();
  const gateToken = secret();
  const values: Record<string, Record<string, string>> = {
    "auth.env": { ADMIN_PASSWORD: secret(), SESSION_SECRET: secret(), IMG_PROXY_SIGN_SECRET: secret(), SELLER_RADAR_GATE_TOKEN: gateToken },
    "database.env": {
      POSTGRES_USER: "seller_radar", POSTGRES_PASSWORD: databasePassword, POSTGRES_DB: "seller_radar",
      DATABASE_URL: `postgres://seller_radar:${databasePassword}@db:5432/seller_radar`,
      TEST_DATABASE_URL: `postgres://seller_radar:${databasePassword}@db:5432/seller_radar_test`,
    },
    "caddy.env": { SELLER_RADAR_GATE_TOKEN: gateToken },
    "models.env": {}, "integrations.env": {}, "collectors.env": {},
  };
  // Read every template before writing anything, so a missing template leaves no partial setup.
  const files = Object.entries(values).map(([name, replacements]) => {
    let text = readFileSync(path.join(root, ".credentials.example", name), "utf8");
    for (const [key, value] of Object.entries(replacements)) {
      const assignment = new RegExp(`^${key}=.*$`, "m");
      if (!assignment.test(text)) throw new Error(`凭据模板缺少字段：${name} / ${key}`);
      text = text.replace(assignment, `${key}=${value}`);
    }
    return { name, text };
  });
  let envText = readFileSync(path.join(root, ".env.example"), "utf8");
  for (const key of ["COLLECT_ENABLED", "MODEL_CALLS_ENABLED", "FEISHU_CONTENT_PUSH_ENABLED", "FEISHU_INTERNAL_ENABLED", "INDEXNOW_SUBMIT_ENABLED"]) {
    envText = envText.replace(new RegExp(`^${key}=.*$`, "m"), `${key}=false`);
  }
  envText = envText.replace(/^SELLER_IMPACT_FEISHU_MODE=.*$/m, "SELLER_IMPACT_FEISHU_MODE=off");
  mkdirSync(credentialDir, { mode: 0o700 });
  for (const { name, text } of files) writeFileSync(path.join(credentialDir, name), text, { flag: "wx", mode: 0o600 });
  writeFileSync(envFile, envText, { flag: "wx", mode: 0o600 });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length > 2) throw new Error("用法：node scripts/init-env.ts；模型密钥只在本机编辑 .credentials/models.env。");
    initEnv(process.cwd());
    console.log("已生成 .env 与 .credentials/。管理员密码位于 .credentials/auth.env，未输出任何密钥。采集、模型和飞书保持关闭。");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "本机初始化失败");
    process.exitCode = 1;
  }
}
