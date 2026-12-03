#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

export const CADDY_ROUTE_FAMILIES = Object.freeze([
  'account_api',
  'profile_api',
  'friends_api',
  'battle_room_api',
  'quiz_api',
  'user_state_api',
  'price_alerts_api',
  'collection_share_api',
  'showcase_api',
  'push_api',
  'analytics_api',
  'cron_tcg_sync_api',
  'cron_metrics_retention_api',
  'v1_sealed_api',
  'sealed_catalogue_api',
  'sealed_product_api',
  'sealed_private_api',
  'price_history_api',
  'neon_auth_api',
  'health_api',
  'sealed_market_page',
  'home_page',
  'public_profile_page',
  'sitemap_index',
  'sitemap_file',
  'other_api',
  'page',
  'unscoped',
]);
const ROUTES = new Set(CADDY_ROUTE_FAMILIES);
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'OTHER']);
const TRAFFIC_CLASSES = new Set(['external_hermes', 'automated', 'unclassified']);

function statusClass(status) {
  if (!Number.isInteger(status) || status < 100 || status > 599) return null;
  return `${Math.trunc(status / 100)}xx`;
}

function hourUtc(timestampSeconds) {
  if (typeof timestampSeconds !== 'number' || !Number.isFinite(timestampSeconds)) return null;
  const date = new Date(timestampSeconds * 1000);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCMinutes(0, 0, 0);
  return date.toISOString();
}

/** Reduces already privacy-filtered Caddy access records to allowlisted counts. */
export function summarizeCaddyAccessLines(lines) {
  const aggregates = new Map();
  let accepted = 0;
  let skipped = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      skipped += 1;
      continue;
    }

    const hour = hourUtc(record.ts);
    const category = statusClass(record.status);
    if (
      !hour
      || !category
      || !ROUTES.has(record.route_family)
      || !METHODS.has(record.http_method)
      || !TRAFFIC_CLASSES.has(record.traffic_class)
    ) {
      skipped += 1;
      continue;
    }

    const key = [hour, record.route_family, record.http_method, category, record.traffic_class].join('|');
    const aggregate = aggregates.get(key);
    if (aggregate) aggregate.count += 1;
    else {
      aggregates.set(key, {
        hour_utc: hour,
        route_family: record.route_family,
        method: record.http_method,
        status_class: category,
        traffic_class: record.traffic_class,
        count: 1,
      });
    }
    accepted += 1;
  }

  return {
    records_accepted: accepted,
    records_skipped: skipped,
    aggregates: [...aggregates.values()].sort((left, right) => (
      left.hour_utc.localeCompare(right.hour_utc)
      || left.route_family.localeCompare(right.route_family)
      || left.method.localeCompare(right.method)
      || left.status_class.localeCompare(right.status_class)
      || left.traffic_class.localeCompare(right.traffic_class)
    )),
  };
}

function readLogFile(filename) {
  const content = readFileSync(filename);
  const decoded = filename.endsWith('.gz') ? gunzipSync(content) : content;
  return decoded.toString('utf8').split(/\r?\n/);
}

function main(filenames) {
  if (filenames.length === 0) {
    process.stderr.write('Usage: node scripts/neon/summarize-cu-access-logs.mjs <access-log.json[.gz]> [...]\n');
    process.exitCode = 64;
    return;
  }

  const lines = [];
  for (const filename of filenames) {
    try {
      lines.push(...readLogFile(filename));
    } catch {
      process.stderr.write('Unable to read one of the supplied access log files.\n');
      process.exitCode = 66;
      return;
    }
  }

  process.stdout.write(`${JSON.stringify(summarizeCaddyAccessLines(lines), null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
