import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("admin credentials can be loaded from the ignored auth file", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "seller-radar-credentials-"));
  const previousDir = process.env.AIHOT_CREDENTIALS_DIR;
  const previousPassword = process.env.ADMIN_PASSWORD;
  try {
    writeFileSync(path.join(dir, "auth.env"), "ADMIN_PASSWORD=file-only-password\n", { encoding: "utf8", mode: 0o600 });
    process.env.AIHOT_CREDENTIALS_DIR = dir;
    delete process.env.ADMIN_PASSWORD;

    const { config } = await import(`../packages/backend/src/config.ts?credentials-test=${Date.now()}`);
    assert.equal(config.adminPassword, "file-only-password");
  } finally {
    if (previousDir === undefined) delete process.env.AIHOT_CREDENTIALS_DIR;
    else process.env.AIHOT_CREDENTIALS_DIR = previousDir;
    if (previousPassword === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previousPassword;
    rmSync(dir, { recursive: true, force: true });
  }
});
