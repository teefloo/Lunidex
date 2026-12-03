import { pathToFileURL } from "node:url";
import { readFileSync, writeFileSync } from "node:fs";

const BEGIN_MARKER = "# BEGIN LUNIDEX CU TELEMETRY";
const END_MARKER = "# END LUNIDEX CU TELEMETRY";
const SITE_ANCHOR = "lunidex.app, www.lunidex.app {";
const WINDOW_SECONDS = 48 * 60 * 60;
const PLACEHOLDERS = Object.freeze({
  "{env.LUNIDEX_CU_TELEMETRY_ENABLED}": { value: '"true"', count: 1 },
  "{env.LUNIDEX_CU_TELEMETRY_STARTED_AT}": { value: "<started_at>", count: 3 },
  "{env.LUNIDEX_CU_TELEMETRY_EXPIRES_AT}": { value: "<expires_at>", count: 3 },
});

function parseTimestamp(value, name) {
  const timestamp = typeof value === "number" ? String(value) : value;
  if (typeof timestamp !== "string" || !/^\d{10}$/.test(timestamp)) {
    throw new TypeError(`${name} must be a ten-digit UTC Unix timestamp.`);
  }
  return Number(timestamp);
}

function extractMarkedTelemetryBlock(template) {
  const begin = template.indexOf(BEGIN_MARKER);
  const end = template.indexOf(END_MARKER);
  if (begin < 0 || end <= begin || template.indexOf(BEGIN_MARKER, begin + 1) >= 0
    || template.indexOf(END_MARKER, end + 1) >= 0) {
    throw new Error("The production Caddy template must contain exactly one ordered telemetry block.");
  }

  const beginLine = template.lastIndexOf("\n", begin) + 1;
  const endLine = template.indexOf("\n", end);
  const blockEnd = endLine < 0 ? template.length : endLine;
  return template.slice(beginLine, blockEnd);
}

function stripMarkedTelemetryBlock(config) {
  const lines = config.split(/(?<=\n)/);
  const output = [];
  let inside = false;
  let found = false;

  for (const line of lines) {
    if (line.includes(BEGIN_MARKER)) {
      if (inside || found) throw new Error("The Caddy config contains duplicate telemetry markers.");
      inside = true;
      found = true;
      continue;
    }
    if (line.includes(END_MARKER)) {
      if (!inside) throw new Error("The Caddy config contains an unmatched telemetry end marker.");
      inside = false;
      continue;
    }
    if (!inside) output.push(line);
  }

  if (inside || !found) throw new Error("The Caddy config does not contain one complete telemetry block.");
  return output.join("");
}

/**
 * Adds only the marked access-log directives to the existing production Caddyfile.
 * All traffic, proxy, and TLS directives remain byte-for-byte unchanged.
 */
export function renderCaddyCuTelemetry({
  activeConfig,
  templateConfig,
  startedAt,
  expiresAt,
  now = Math.floor(Date.now() / 1000),
}) {
  if (typeof activeConfig !== "string" || typeof templateConfig !== "string") {
    throw new TypeError("Active and template Caddy configurations must be strings.");
  }

  const start = parseTimestamp(startedAt, "started_at");
  const expiry = parseTimestamp(expiresAt, "expires_at");
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("The current UTC time must be a non-negative integer.");
  if (expiry - start !== WINDOW_SECONDS) {
    throw new RangeError("Caddy telemetry must use the exact 48-hour application window.");
  }
  if (start > now || expiry <= now) {
    throw new RangeError("Caddy telemetry window must have started and must not be expired.");
  }
  if (activeConfig.includes(BEGIN_MARKER) || activeConfig.includes(END_MARKER)) {
    throw new Error("Caddy telemetry is already present; use the protected rollback first.");
  }

  const anchorMatches = activeConfig.split(SITE_ANCHOR).length - 1;
  if (anchorMatches !== 1) {
    throw new Error("The active Caddyfile must contain exactly one Lunidex production site block.");
  }

  let telemetryBlock = extractMarkedTelemetryBlock(templateConfig);
  for (const [placeholder, { value: replacement, count: expectedCount }] of Object.entries(PLACEHOLDERS)) {
    const occurrences = telemetryBlock.split(placeholder).length - 1;
    if (occurrences !== expectedCount) {
      throw new Error(`The telemetry block must contain ${expectedCount} ${placeholder} placeholders.`);
    }
    const value = replacement === "<started_at>" ? String(start)
      : replacement === "<expires_at>" ? String(expiry)
        : replacement;
    telemetryBlock = telemetryBlock.split(placeholder).join(value);
  }
  if (/\{env\.LUNIDEX_CU_TELEMETRY_/.test(telemetryBlock)) {
    throw new Error("The rendered telemetry block still contains an unresolved environment placeholder.");
  }

  const insertionPoint = activeConfig.indexOf(SITE_ANCHOR) + SITE_ANCHOR.length;
  const candidate = `${activeConfig.slice(0, insertionPoint)}\n${telemetryBlock}${activeConfig.slice(insertionPoint)}`;
  if (stripMarkedTelemetryBlock(candidate) !== activeConfig) {
    throw new Error("The candidate changed content outside the telemetry block.");
  }

  return { config: candidate, startedAt: start, expiresAt: expiry };
}

export function removeCaddyCuTelemetry({ activeConfig }) {
  if (typeof activeConfig !== "string") throw new TypeError("Active Caddy configuration must be a string.");
  return stripMarkedTelemetryBlock(activeConfig);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, firstPath, secondPath, thirdArg, fourthArg, fifthPath] = process.argv.slice(2);
  try {
    if (mode === "render" && firstPath && secondPath && thirdArg && fourthArg && fifthPath) {
      const { config } = renderCaddyCuTelemetry({
        activeConfig: readFileSync(firstPath, "utf8"),
        templateConfig: readFileSync(secondPath, "utf8"),
        startedAt: thirdArg,
        expiresAt: fourthArg,
      });
      writeFileSync(fifthPath, config, { mode: 0o600, flag: "wx" });
    } else if (mode === "verify-rollback" && firstPath && secondPath && !thirdArg) {
      const active = readFileSync(firstPath, "utf8");
      const backup = readFileSync(secondPath, "utf8");
      if (stripMarkedTelemetryBlock(active) !== backup) {
        throw new Error("The backup does not restore the active Caddyfile byte-for-byte after removing telemetry.");
      }
    } else {
      throw new Error("Usage: render <active> <template> <started_at> <expires_at> <output> | verify-rollback <active> <backup>");
    }
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : "Caddy telemetry validation failed."}\n`);
    process.exitCode = 78;
  }
}

export const CADDY_CU_TELEMETRY_WINDOW_SECONDS = WINDOW_SECONDS;
export const CADDY_CU_TELEMETRY_MARKERS = Object.freeze({ begin: BEGIN_MARKER, end: END_MARKER });
