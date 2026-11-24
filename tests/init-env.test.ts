import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parseEnv } from "node:util";
import { initEnv } from "../scripts/init-env.ts";

test("local bootstrap keeps secrets out of configuration and logs, leaves side effects off and refuses overwrite", () => {
  const root = mkdtempSync(path.join(tmpdir(), "seller-radar-init-"));
  try {
    cpSync(".credentials.example", path.join(root, ".credentials.example"), { recursive: true });
    cpSync(".env.example", path.join(root, ".env.example"));
    const output = execFileSync(process.execPath, [path.resolve("scripts/init-env.ts")], { cwd: root, encoding: "utf8" });
    const read = (file: string) => readFileSync(path.join(root, file), "utf8");
    const auth = parseEnv(read(".credentials/auth.env"));
    const database = parseEnv(read(".credentials/database.env"));
    const caddy = parseEnv(read(".credentials/caddy.env"));
    const envText = read(".env");
    const env = parseEnv(envText);
    const secrets = [auth.ADMIN_PASSWORD!, auth.SESSION_SECRET!, auth.IMG_PROXY_SIGN_SECRET!, auth.SELLER_RADAR_GATE_TOKEN!, database.POSTGRES_PASSWORD!];
    assert.equal(new Set(secrets).size, 5);
    for (const secret of secrets) {
      assert.match(secret, /^[a-f0-9]{64}$/);
      assert.ok(!output.includes(secret) && !envText.includes(secret));
    }
    assert.equal(caddy.SELLER_RADAR_GATE_TOKEN, auth.SELLER_RADAR_GATE_TOKEN);
    assert.equal(new URL(database.DATABASE_URL!).password, database.POSTGRES_PASSWORD);
    assert.equal(new URL(database.TEST_DATABASE_URL!).pathname, "/seller_radar_test");
    assert.equal(env.COLLECT_ENABLED, "false");
    assert.equal(env.MODEL_CALLS_ENABLED, "false");
    assert.equal(env.SELLER_IMPACT_FEISHU_MODE, "off");
    assert.equal(parseEnv(read(".credentials/models.env")).DASHSCOPE_API_KEY, "");
    writeFileSync(path.join(root, ".env"), "existing configuration\n");
    assert.throws(() => initEnv(root), /已经存在/);
    assert.equal(read(".env"), "existing configuration\n");
    assert.equal(parseEnv(read(".credentials/auth.env")).ADMIN_PASSWORD, auth.ADMIN_PASSWORD);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
