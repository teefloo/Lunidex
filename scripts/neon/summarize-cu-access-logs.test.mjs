import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CADDY_ROUTE_FAMILIES, summarizeCaddyAccessLines } from './summarize-cu-access-logs.mjs';

test('Caddy maps localized sealed-market pages and bot user agents to fixed labels', () => {
  const caddyfile = readFileSync(new URL('../../deploy/production/Caddyfile.production', import.meta.url), 'utf8');

  assert(caddyfile.includes('~^/(en|fr|es|de|it|ja|ko|zh)/tcg/sealed/market(/.*)?$ sealed_market_page'));
  assert(caddyfile.includes('~(?i)(bot|crawler|spider|slurp) automated'));
});

test('aggregates only fixed route, method, status, traffic, and UTC-hour labels', () => {
  const lines = [
    JSON.stringify({
      ts: Date.parse('2026-12-02T10:22:00Z') / 1000,
      status: 402,
      route_family: 'neon_auth_api',
      http_method: 'GET',
      traffic_class: 'unclassified',
      request: { uri: '/api/auth/get-session?token=private', headers: { Cookie: 'private' } },
      user_id: 'private-user',
    }),
    JSON.stringify({
      ts: Date.parse('2026-12-02T10:59:00Z') / 1000,
      status: 401,
      route_family: 'neon_auth_api',
      http_method: 'GET',
      traffic_class: 'unclassified',
      request: { uri: '/api/auth/get-session?token=another-private' },
    }),
    JSON.stringify({
      ts: Date.parse('2026-12-02T11:00:00Z') / 1000,
      status: 200,
      route_family: 'sealed_catalogue_api',
      http_method: 'GET',
      traffic_class: 'automated',
    }),
  ];

  const result = summarizeCaddyAccessLines(lines);

  assert.equal(result.records_accepted, 3);
  assert.equal(result.records_skipped, 0);
  assert.deepEqual(result.aggregates, [
    {
      hour_utc: '2026-12-02T10:00:00.000Z',
      route_family: 'neon_auth_api',
      method: 'GET',
      status_class: '4xx',
      traffic_class: 'unclassified',
      count: 2,
    },
    {
      hour_utc: '2026-12-02T11:00:00.000Z',
      route_family: 'sealed_catalogue_api',
      method: 'GET',
      status_class: '2xx',
      traffic_class: 'automated',
      count: 1,
    },
  ]);

  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /private|request|user_id|token/);
});

test('accepts every fixed route family emitted by app telemetry and the Caddy map', () => {
  const timestamp = Date.parse('2026-12-02T12:00:00Z') / 1000;
  const result = summarizeCaddyAccessLines(CADDY_ROUTE_FAMILIES.map((route_family) => JSON.stringify({
    ts: timestamp,
    status: 200,
    route_family,
    http_method: 'GET',
    traffic_class: 'unclassified',
  })));

  assert.equal(result.records_accepted, CADDY_ROUTE_FAMILIES.length);
  assert.equal(result.records_skipped, 0);
  assert.deepEqual(
    result.aggregates.map((aggregate) => aggregate.route_family).sort(),
    [...CADDY_ROUTE_FAMILIES].sort(),
  );
});

test('drops malformed events and any unrecognized values instead of copying them to the report', () => {
  const result = summarizeCaddyAccessLines([
    'not-json',
    JSON.stringify({
      ts: Date.now() / 1000,
      status: 200,
      route_family: '/profile/private-handle',
      http_method: 'GET /profile/private-handle',
      traffic_class: 'secret-user-agent',
      headers: { Cookie: 'private' },
    }),
  ]);

  assert.equal(result.records_accepted, 0);
  assert.equal(result.records_skipped, 2);
  assert.deepEqual(result.aggregates, []);
  assert.doesNotMatch(JSON.stringify(result), /private|secret-user-agent/);
});
