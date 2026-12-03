import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CADDY_CU_TELEMETRY_WINDOW_SECONDS,
  renderCaddyCuTelemetry,
  removeCaddyCuTelemetry,
} from "./render-caddy-cu-telemetry.mjs";

const template = readFileSync(new URL("../../deploy/production/Caddyfile.production", import.meta.url), "utf8");
const now = 1_800_000_000;
const startedAt = now - 20;
const expiresAt = startedAt + CADDY_CU_TELEMETRY_WINDOW_SECONDS;
const activeConfig = [
  "{",
  "\tservers { trusted_proxies static 192.0.2.0/24 }",
  "}",
  "{$LUNIDEX_HOSTNAMES} {",
  "\tencode zstd gzip",
  "\treverse_proxy app:3000",
  "}",
  "lunidex.app, www.lunidex.app {",
  "\tencode zstd gzip",
  "\treverse_proxy lunidex-production-app:3000",
  "}\n",
].join("\n");

test("renders only the marked telemetry block into the existing production site", () => {
  const result = renderCaddyCuTelemetry({ activeConfig, templateConfig: template, startedAt, expiresAt, now });

  assert.equal(result.startedAt, startedAt);
  assert.equal(result.expiresAt, expiresAt);
  assert.match(result.config, /# BEGIN LUNIDEX CU TELEMETRY/);
  assert.match(result.config, /# END LUNIDEX CU TELEMETRY/);
  assert.match(result.config, new RegExp(`int\\(${startedAt}\\)`));
  assert.match(result.config, new RegExp(`int\\(${expiresAt}\\)`));
  assert.doesNotMatch(result.config, /\{env\.LUNIDEX_CU_TELEMETRY_/);
  assert.equal(removeCaddyCuTelemetry({ activeConfig: result.config }), activeConfig);
  assert.ok(result.config.startsWith(activeConfig.slice(0, activeConfig.indexOf("lunidex.app, www.lunidex.app {")
    + "lunidex.app, www.lunidex.app {".length) + "\n\t"));
});

test("refuses timestamp inputs that are not the same live 48-hour window", () => {
  assert.throws(() => renderCaddyCuTelemetry({
    activeConfig,
    templateConfig: template,
    startedAt,
    expiresAt: expiresAt - 1,
    now,
  }), /exact 48-hour application window/);
  assert.throws(() => renderCaddyCuTelemetry({
    activeConfig,
    templateConfig: template,
    startedAt: now + 1,
    expiresAt: now + 1 + CADDY_CU_TELEMETRY_WINDOW_SECONDS,
    now,
  }), /must have started/);
  assert.throws(() => renderCaddyCuTelemetry({
    activeConfig,
    templateConfig: template,
    startedAt: now - 2 * CADDY_CU_TELEMETRY_WINDOW_SECONDS,
    expiresAt: now - CADDY_CU_TELEMETRY_WINDOW_SECONDS,
    now,
  }), /must not be expired/);
  assert.throws(() => renderCaddyCuTelemetry({
    activeConfig,
    templateConfig: template,
    startedAt: "1;echo bad",
    expiresAt,
    now,
  }), /ten-digit UTC Unix timestamp/);
});

test("refuses active configs that could make the route or TLS change ambiguous", () => {
  assert.throws(() => renderCaddyCuTelemetry({
    activeConfig: activeConfig.replace("lunidex.app, www.lunidex.app {", ""),
    templateConfig: template,
    startedAt,
    expiresAt,
    now,
  }), /exactly one Lunidex production site block/);
  assert.throws(() => renderCaddyCuTelemetry({
    activeConfig: `${activeConfig}\nlunidex.app, www.lunidex.app {}`,
    templateConfig: template,
    startedAt,
    expiresAt,
    now,
  }), /exactly one Lunidex production site block/);
  const alreadyEnabled = activeConfig.replace(
    "lunidex.app, www.lunidex.app {",
    "lunidex.app, www.lunidex.app {\n# BEGIN LUNIDEX CU TELEMETRY\n# END LUNIDEX CU TELEMETRY",
  );
  assert.throws(() => renderCaddyCuTelemetry({
    activeConfig: alreadyEnabled,
    templateConfig: template,
    startedAt,
    expiresAt,
    now,
  }), /already present/);
  assert.throws(() => renderCaddyCuTelemetry({
    activeConfig,
    templateConfig: template.replaceAll("# END LUNIDEX CU TELEMETRY", ""),
    startedAt,
    expiresAt,
    now,
  }), /exactly one ordered telemetry block/);
});

test("rollback removes only telemetry markers and preserves the original Caddyfile bytes", () => {
  const rendered = renderCaddyCuTelemetry({ activeConfig, templateConfig: template, startedAt, expiresAt, now });
  assert.equal(removeCaddyCuTelemetry({ activeConfig: rendered.config }), activeConfig);
});
