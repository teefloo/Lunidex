import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { emitPublicCacheEvent, subscribeToPublicCacheEvents } from './public-cache-events';
import {
  classifyNeonAuthPath,
  connectPublicCacheEventsToTelemetry,
  createNeonCuTelemetry,
  createNeonTelemetryFlushController,
  type NeonTelemetryEvent,
  type NeonTelemetryRouteFamily,
  wrapNeonFetchForTelemetry,
} from './cu-telemetry';
import { getCurrentNeonTelemetryRouteFamily, withNeonTelemetryRouteFamily } from './cu-route-context';

const start = Date.parse('2026-12-02T10:00:00.000Z') / 1000;
const config = {
  enabled: true,
  startedAtUnixSeconds: start,
  expiresAtUnixSeconds: start + 24 * 60 * 60,
};

function event(overrides: Partial<NeonTelemetryEvent> = {}): NeonTelemetryEvent {
  return {
    system: 'neon_sql',
    family: 'query_api',
    method: 'GET',
    status: '2xx',
    ...overrides,
  };
}

describe('Neon CU telemetry aggregation', () => {
  it('groups calls by UTC hour, service, safe family, method, and status category', () => {
    const write = vi.fn();
    const telemetry = createNeonCuTelemetry(config, write, () => Date.parse('2026-12-02T10:15:00Z'));

    telemetry.record(event(), Date.parse('2026-12-02T10:05:00Z'));
    telemetry.record(event(), Date.parse('2026-12-02T10:59:00Z'));
    telemetry.record(event({ method: 'POST' }), Date.parse('2026-12-02T10:15:00Z'));
    telemetry.record(event({ status: '5xx' }), Date.parse('2026-12-02T10:15:00Z'));
    telemetry.record(event({ system: 'neon_auth', family: 'auth_session' }), Date.parse('2026-12-02T10:15:00Z'));
    telemetry.record(event(), Date.parse('2026-12-02T11:00:00Z'));

    expect(telemetry.flush(Date.parse('2026-12-02T11:01:00Z'))).toBe(5);
    expect(write.mock.calls.map(([aggregate]) => aggregate)).toEqual(expect.arrayContaining([
      expect.objectContaining({ hourUtc: '2026-12-02T10:00:00.000Z', count: 2, system: 'neon_sql', method: 'GET', status: '2xx' }),
      expect.objectContaining({ hourUtc: '2026-12-02T10:00:00.000Z', count: 1, method: 'POST', status: '2xx' }),
      expect.objectContaining({ hourUtc: '2026-12-02T10:00:00.000Z', count: 1, method: 'GET', status: '5xx' }),
      expect.objectContaining({ hourUtc: '2026-12-02T10:00:00.000Z', count: 1, system: 'neon_auth', family: 'auth_session' }),
      expect.objectContaining({ hourUtc: '2026-12-02T11:00:00.000Z', count: 1 }),
    ]));
  });

  it('emits nothing while disabled and rejects windows outside 24 to 48 hours', () => {
    const write = vi.fn();
    const disabled = createNeonCuTelemetry({ ...config, enabled: false }, write);
    const short = createNeonCuTelemetry({ ...config, expiresAtUnixSeconds: start + 23 * 60 * 60 }, write);
    const long = createNeonCuTelemetry({ ...config, expiresAtUnixSeconds: start + 49 * 60 * 60 }, write);

    disabled.record(event());
    short.record(event());
    long.record(event());

    expect(disabled.isConfigured()).toBe(false);
    expect(short.isConfigured()).toBe(false);
    expect(long.isConfigured()).toBe(false);
    expect(disabled.flush()).toBe(0);
    expect(write).not.toHaveBeenCalled();
  });

  it('accepts each fixed application route label from the aligned route map', () => {
    const write = vi.fn();
    const telemetry = createNeonCuTelemetry(config, write, () => Date.parse('2026-12-02T10:00:00Z'));
    const routeFamilies = [
      'account_api', 'profile_api', 'friends_api', 'battle_room_api', 'quiz_api', 'user_state_api',
      'price_alerts_api', 'price_history_api', 'collection_share_api', 'showcase_api', 'push_api',
      'analytics_api', 'cron_tcg_sync_api', 'cron_metrics_retention_api', 'v1_sealed_api',
      'sealed_catalogue_api', 'sealed_product_api', 'sealed_private_api', 'sealed_market_page',
      'neon_auth_api', 'health_api', 'home_page', 'public_profile_page', 'sitemap_index', 'sitemap_file',
      'other_api', 'page',
    ] as const satisfies readonly NeonTelemetryRouteFamily[];

    for (const routeFamily of routeFamilies) telemetry.record(event({ routeFamily }));

    expect(telemetry.flush()).toBe(routeFamilies.length);
    expect(new Set(write.mock.calls.map(([aggregate]) => aggregate.routeFamily))).toEqual(new Set(routeFamilies));
  });

  it('accepts 24- and 48-hour windows and stops recording at the configured expiry', () => {
    const write = vi.fn();
    const telemetry = createNeonCuTelemetry({
      enabled: true,
      startedAtUnixSeconds: start,
      expiresAtUnixSeconds: start + 48 * 60 * 60,
    }, write);
    const started = Date.parse('2026-12-02T10:00:00Z');
    const expires = Date.parse('2026-12-04T10:00:00Z');

    telemetry.record(event(), started - 1);
    telemetry.record(event(), started);
    telemetry.record(event(), expires - 1);
    telemetry.record(event(), expires);

    expect(telemetry.flush(expires)).toBe(0);
    expect(write).not.toHaveBeenCalled();
    expect(telemetry.pendingAggregateCount()).toBe(0);
    expect(telemetry.isActive(expires - 1)).toBe(true);
    expect(telemetry.isActive(expires)).toBe(false);
  });

  it('does not rearm the flush timer or record public-cache events after expiry', () => {
    const expires = Date.parse('2026-12-03T10:00:00Z');
    const write = vi.fn();
    const ensureFlush = vi.fn();
    const telemetry = createNeonCuTelemetry({
      ...config,
      expiresAtUnixSeconds: expires / 1000,
    }, write, () => expires);
    const unsubscribe = connectPublicCacheEventsToTelemetry(
      telemetry,
      () => 'sealed_market_page',
      ensureFlush,
    );

    emitPublicCacheEvent({
      family: 'sealed_catalogue_cache',
      outcome: 'hit',
      method: 'GET',
    });

    expect(telemetry.isConfigured()).toBe(true);
    expect(telemetry.isActive()).toBe(false);
    expect(telemetry.pendingAggregateCount()).toBe(0);
    expect(telemetry.flush()).toBe(0);
    expect(ensureFlush).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('does not subscribe a public-cache collector when telemetry is disabled', () => {
    const disabled = createNeonCuTelemetry({ ...config, enabled: false }, vi.fn());
    const subscribe = vi.fn(subscribeToPublicCacheEvents);
    const getRouteFamily = vi.fn(() => 'sealed_market_page' as const);
    const ensureFlush = vi.fn();

    const unsubscribe = connectPublicCacheEventsToTelemetry(disabled, getRouteFamily, ensureFlush, subscribe);
    emitPublicCacheEvent({ family: 'sealed_catalogue_cache', outcome: 'hit', method: 'GET' });

    expect(subscribe).not.toHaveBeenCalled();
    expect(getRouteFamily).not.toHaveBeenCalled();
    expect(ensureFlush).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('maps Auth paths only to fixed low-cardinality labels', () => {
    expect(classifyNeonAuthPath('/api/auth/get-session?user=private')).toBe('auth_session');
    expect(classifyNeonAuthPath('/.well-known/jwks.json')).toBe('auth_jwks');
    expect(classifyNeonAuthPath('/api/auth/sign-in/email/private-user-id')).toBe('auth_operation');
    expect(classifyNeonAuthPath('/internal/provider/path/private-user-id')).toBe('auth_other');
  });

  it('records public cache hit and miss counts without cache keys', () => {
    const write = vi.fn();
    const telemetry = createNeonCuTelemetry(config, write, () => Date.parse('2026-12-02T10:00:00Z'));
    telemetry.record(event({
      system: 'public_cache',
      family: 'price_history_cache',
      method: 'GET',
      status: 'hit',
    }));
    telemetry.record(event({
      system: 'public_cache',
      family: 'price_history_cache',
      method: 'GET',
      status: 'miss',
    }));

    expect(telemetry.flush()).toBe(2);
    const serialized = JSON.stringify(write.mock.calls);
    expect(serialized).toContain('price_history_cache');
    expect(serialized).toContain('hit');
    expect(serialized).toContain('miss');
    expect(serialized).not.toContain('cardId');
  });

  it('adapts aggregate cache events without importing cache implementations', () => {
    const write = vi.fn();
    const telemetry = createNeonCuTelemetry(config, write, () => Date.parse('2026-12-02T10:00:00Z'));
    const unsubscribe = connectPublicCacheEventsToTelemetry(telemetry, () => 'sealed_market_page');

    emitPublicCacheEvent({
      family: 'sealed_catalogue_cache',
      outcome: 'miss',
      method: 'GET',
    });
    emitPublicCacheEvent({
      family: 'sealed_catalogue_cache',
      outcome: 'hit',
      method: 'GET',
    });
    unsubscribe();

    expect(telemetry.flush()).toBe(2);
    expect(write).toHaveBeenCalledWith(expect.objectContaining({
      system: 'public_cache',
      family: 'sealed_catalogue_cache',
      routeFamily: 'sealed_market_page',
      method: 'GET',
      status: 'miss',
      count: 1,
    }));
    expect(write).toHaveBeenCalledWith(expect.objectContaining({
      system: 'public_cache',
      family: 'sealed_catalogue_cache',
      routeFamily: 'sealed_market_page',
      method: 'GET',
      status: 'hit',
      count: 1,
    }));
  });

  it('counts actual fetch responses without retaining request URLs, bodies, or headers', async () => {
    const write = vi.fn();
    const telemetry = createNeonCuTelemetry(config, write, () => Date.parse('2026-12-02T10:00:00Z'));
    const originalFetch = vi.fn(async () => new Response('private response body', { status: 402 }));
    const fetch = wrapNeonFetchForTelemetry(originalFetch as typeof globalThis.fetch, telemetry, () => ({
      system: 'neon_auth',
      family: 'auth_session',
    }));
    const response = await fetch('https://auth.example.invalid/api/auth/get-session?token=private-token', {
      method: 'POST',
      headers: { Cookie: 'private-cookie', Authorization: 'private-bearer' },
      body: 'private SQL-like payload',
    });

    expect(response.status).toBe(402);
    expect(telemetry.flush()).toBe(1);
    const serialized = JSON.stringify(write.mock.calls);
    expect(serialized).not.toContain('private-token');
    expect(serialized).not.toContain('private-cookie');
    expect(serialized).not.toContain('private-bearer');
    expect(serialized).not.toContain('private SQL-like payload');
    expect(serialized).not.toContain('private response body');
    expect(write).toHaveBeenCalledWith(expect.objectContaining({
      system: 'neon_auth',
      family: 'auth_session',
      method: 'POST',
      status: '4xx',
      count: 1,
    }));
  });

  it('records network failures without replacing the original error', async () => {
    const write = vi.fn();
    const telemetry = createNeonCuTelemetry(config, write, () => Date.parse('2026-12-02T10:00:00Z'));
    const failure = new Error('upstream failure containing a private URL');
    const fetch = wrapNeonFetchForTelemetry(vi.fn(async () => { throw failure; }) as typeof globalThis.fetch, telemetry, () => ({
      system: 'neon_sql',
      family: 'query_api',
    }));

    await expect(fetch('https://db.example.invalid/sql?credential=private')).rejects.toBe(failure);
    telemetry.flush();
    const serialized = JSON.stringify(write.mock.calls);
    expect(serialized).not.toContain('private URL');
    expect(serialized).not.toContain('credential=private');
    expect(write).toHaveBeenCalledWith(expect.objectContaining({
      system: 'neon_sql',
      family: 'query_api',
      status: 'network_error',
      count: 1,
    }));
  });

  it.each([
    ['SQL-only', { system: 'neon_sql', family: 'query_api' }],
    ['Auth-only', { system: 'neon_auth', family: 'auth_session' }],
  ] as const)('flushes %s fetch activity without cache events', async (_label, fetchEvent) => {
    const write = vi.fn();
    const telemetry = createNeonCuTelemetry(config, write, () => Date.parse('2026-12-02T10:15:00Z'));
    let tick: (() => void) | undefined;
    const setIntervalMock = vi.fn((callback: () => void) => {
      tick = callback;
      return { unref: vi.fn() } as unknown as ReturnType<typeof setInterval>;
    });
    const clearIntervalMock = vi.fn();
    const flushController = createNeonTelemetryFlushController(telemetry, {
      setInterval: setIntervalMock,
      clearInterval: clearIntervalMock,
    });
    const wrappedFetch = wrapNeonFetchForTelemetry(
      vi.fn(async () => new Response('ok', { status: 200 })) as typeof fetch,
      telemetry,
      () => ({ ...fetchEvent, routeFamily: 'price_history_api' }),
      flushController.ensureFlushTimer,
    );

    await wrappedFetch('https://provider.example.invalid/resource');

    expect(setIntervalMock).toHaveBeenCalledTimes(1);
    expect(telemetry.pendingAggregateCount()).toBe(1);
    expect(write).not.toHaveBeenCalled();
    expect(tick).toBeDefined();
    tick?.();

    expect(write).toHaveBeenCalledWith(expect.objectContaining({
      system: fetchEvent.system,
      family: fetchEvent.family,
      routeFamily: 'price_history_api',
      status: '2xx',
      count: 1,
    }));
    flushController.stop();
    expect(clearIntervalMock).toHaveBeenCalledTimes(1);
  });

  it('flushes accepted partial counters when the timer observes window expiry', () => {
    const started = Date.parse('2026-12-02T10:00:00Z');
    const expires = started + 24 * 60 * 60 * 1000;
    let now = expires - 1;
    const write = vi.fn();
    const telemetry = createNeonCuTelemetry({
      enabled: true,
      startedAtUnixSeconds: started / 1000,
      expiresAtUnixSeconds: expires / 1000,
    }, write, () => now);
    let tick: (() => void) | undefined;
    const clearIntervalMock = vi.fn();
    const flushController = createNeonTelemetryFlushController(telemetry, {
      setInterval: (callback: () => void) => {
        tick = callback;
        return { unref: vi.fn() } as unknown as ReturnType<typeof setInterval>;
      },
      clearInterval: clearIntervalMock,
    });

    telemetry.record(event({ system: 'neon_auth', family: 'auth_session' }));
    flushController.ensureFlushTimer();
    expect(telemetry.pendingAggregateCount()).toBe(1);

    now = expires;
    tick?.();

    expect(write).toHaveBeenCalledWith(expect.objectContaining({
      system: 'neon_auth',
      family: 'auth_session',
      count: 1,
    }));
    expect(telemetry.pendingAggregateCount()).toBe(0);
    expect(clearIntervalMock).toHaveBeenCalledTimes(1);
    telemetry.record(event(), expires);
    expect(telemetry.pendingAggregateCount()).toBe(0);
  });

  it('keeps the production Caddy access log privacy-filtered, locally rotated, and auto-expiring', () => {
    const caddyfile = readFileSync(new URL('../../../deploy/production/Caddyfile.production', import.meta.url), 'utf8');

    expect(caddyfile).toContain('log_skip @cuTelemetryInactive');
    expect(caddyfile).toContain('{time.now.unix}');
    expect(caddyfile).toContain('roll_minutes 0 30');
    expect(caddyfile).toContain('roll_keep 96');
    expect(caddyfile).toContain('roll_keep_for 48h');
    expect(caddyfile).toContain('mode 0600');
    const fields = caddyfile.match(/fields\s*\{([^}]*)\}/)?.[1];
    expect(fields).toBeDefined();
    expect(fields).toContain('request delete');
    expect(fields).toContain('bytes_read delete');
    expect(fields).toContain('user_id delete');
    expect(fields).toContain('size delete');
    expect(fields).toContain('resp_headers delete');
    expect(fields).not.toMatch(/request\s*>/);
    expect(caddyfile).toContain('route_family {lunidex_route_family}');
    expect(caddyfile).toContain('http_method {lunidex_method}');
    expect(caddyfile).toContain('traffic_class {lunidex_traffic_class}');
    expect(caddyfile).not.toMatch(/log_append\s+\S+\s+\{http\.request\.uri/);
  });

  it('associates concurrent SQL fetches with fixed route families without retaining request data', async () => {
    const write = vi.fn();
    const telemetry = createNeonCuTelemetry(config, write, () => Date.parse('2026-12-02T10:15:00Z'));
    const wrappedFetch = wrapNeonFetchForTelemetry(
      vi.fn(async () => new Response('ok', { status: 200 })) as typeof fetch,
      telemetry,
      () => ({ system: 'neon_sql', family: 'query_api', routeFamily: getCurrentNeonTelemetryRouteFamily() }),
    );

    await Promise.all([
      withNeonTelemetryRouteFamily('price_history_api', async () => {
        await Promise.resolve();
        await wrappedFetch(new Request('https://sql.example/query?cardId=private-id', {
          method: 'POST',
          headers: { authorization: 'private-token' },
          body: 'private SQL text',
        }));
      }),
      withNeonTelemetryRouteFamily('sealed_market_page', async () => {
        await Promise.resolve();
        await wrappedFetch(new Request('https://sql.example/query?cardId=another-private-id', {
          method: 'POST',
          headers: { authorization: 'another-private-token' },
          body: 'another private SQL text',
        }));
      }),
    ]);

    expect(telemetry.flush()).toBe(2);
    expect(write.mock.calls.map(([aggregate]) => aggregate.routeFamily).sort()).toEqual([
      'price_history_api',
      'sealed_market_page',
    ]);
    const serialized = JSON.stringify(write.mock.calls);
    expect(serialized).not.toContain('private-id');
    expect(serialized).not.toContain('private-token');
    expect(serialized).not.toContain('private SQL text');
    expect(serialized).not.toContain('sql.example');
  });
});
