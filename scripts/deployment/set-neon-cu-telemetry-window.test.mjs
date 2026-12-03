import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "set-neon-cu-telemetry-window.sh");

function runWindow(hours, contents) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "lunidex-cu-window-"));
  const envPath = path.join(directory, "app.env");
  writeFileSync(envPath, contents, { mode: 0o600 });
  chmodSync(envPath, 0o600);
  const result = spawnSync("bash", [script, String(hours), envPath], { encoding: "utf8" });
  const updated = readFileSync(envPath, "utf8");
  const mode = statSync(envPath).mode & 0o777;
  rmSync(directory, { recursive: true, force: true });
  return { result, updated, mode };
}

test("disabled mode removes only prior telemetry settings and preserves secrets and file mode", () => {
  const source = "NEON_DATABASE_URL=opaque-secret\nKEEP=this\nLUNIDEX_CU_TELEMETRY_ENABLED=true\nLUNIDEX_CU_TELEMETRY_STARTED_AT=1800000000\nLUNIDEX_CU_TELEMETRY_EXPIRES_AT=1800172800\n";
  const { result, updated, mode } = runWindow(0, source);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(updated, "NEON_DATABASE_URL=opaque-secret\nKEEP=this\n");
  assert.equal(mode, 0o600);
  assert.doesNotMatch(result.stdout + result.stderr, /opaque-secret/);
  assert.match(result.stdout, /enabled=false/);
});

test("48-hour mode creates the full window when called and emits only numeric timestamps", () => {
  const before = Math.floor(Date.now() / 1000);
  const { result, updated, mode } = runWindow(48, "NEON_DATABASE_URL=opaque-secret\n");
  const after = Math.floor(Date.now() / 1000);
  const start = Number(updated.match(/^LUNIDEX_CU_TELEMETRY_STARTED_AT=(\d+)$/m)?.[1]);
  const expiry = Number(updated.match(/^LUNIDEX_CU_TELEMETRY_EXPIRES_AT=(\d+)$/m)?.[1]);

  assert.equal(result.status, 0, result.stderr);
  assert.ok(start >= before && start <= after);
  assert.equal(expiry - start, 172800);
  assert.match(updated, /^LUNIDEX_CU_TELEMETRY_ENABLED=true$/m);
  assert.equal(mode, 0o600);
  assert.match(result.stdout, new RegExp(`started_at=${start} expires_at=${expiry} duration_seconds=172800`));
  assert.doesNotMatch(result.stdout + result.stderr, /opaque-secret/);
});

test("rejects all durations except disabled or exactly 48 hours", () => {
  for (const duration of ["24", "47", "49", "-1", "enabled"]) {
    const { result } = runWindow(duration, "KEEP=this\n");
    assert.equal(result.status, 64, `${duration}: ${result.stderr}`);
  }
});
