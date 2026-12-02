import {
  subscribeToPublicCacheEvents,
  type PublicCacheEvent,
  type PublicCacheEventFamily,
} from './public-cache-events';

const MIN_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_WINDOW_MS = 48 * 60 * 60 * 1000;
const FLUSH_INTERVAL_MS = 60 * 1000;

export type NeonTelemetrySystem = 'neon_sql' | 'neon_auth' | 'public_cache';
export type NeonTelemetryMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS' | 'OTHER';
export type NeonTelemetryStatus = '1xx' | '2xx' | '3xx' | '4xx' | '5xx' | 'network_error' | 'hit' | 'miss' | 'coalesced';
export type NeonTelemetryRouteFamily =
  | 'account_api'
  | 'profile_api'
  | 'friends_api'
  | 'battle_room_api'
  | 'quiz_api'
  | 'user_state_api'
  | 'price_alerts_api'
  | 'collection_share_api'
  | 'showcase_api'
  | 'push_api'
  | 'analytics_api'
  | 'cron_tcg_sync_api'
  | 'cron_metrics_retention_api'
  | 'v1_sealed_api'
  | 'sealed_catalogue_api'
  | 'sealed_product_api'
  | 'sealed_private_api'
  | 'price_history_api'
  | 'neon_auth_api'
  | 'health_api'
  | 'sealed_market_page'
  | 'home_page'
  | 'public_profile_page'
  | 'sitemap_index'
  | 'sitemap_file'
  | 'other_api'
  | 'page'
  | 'unscoped';
export type NeonTelemetryFamily =
  | 'query_api'
  | 'auth_session'
  | 'auth_jwks'
  | 'auth_operation'
  | 'auth_other'
  | PublicCacheEventFamily;

export interface NeonTelemetryConfig {
  enabled: boolean;
  startedAtUnixSeconds: number;
  expiresAtUnixSeconds: number;
}

export interface NeonTelemetryEvent {
  system: NeonTelemetrySystem;
  family: NeonTelemetryFamily;
  method: NeonTelemetryMethod;
  status: NeonTelemetryStatus;
  routeFamily?: NeonTelemetryRouteFamily;
}

export interface NeonTelemetryAggregate extends Omit<NeonTelemetryEvent, 'routeFamily'> {
  routeFamily: NeonTelemetryRouteFamily;
  hourUtc: string;
  count: number;
}

const methods = new Set<NeonTelemetryMethod>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'OTHER']);
const families = new Set<NeonTelemetryFamily>([
  'query_api',
  'auth_session',
  'auth_jwks',
  'auth_operation',
  'auth_other',
  'sealed_catalogue_cache',
  'sealed_product_cache',
  'price_history_cache',
  'price_history_capture_dedupe',
]);
const statuses = new Set<NeonTelemetryStatus>([
  '1xx', '2xx', '3xx', '4xx', '5xx', 'network_error', 'hit', 'miss', 'coalesced',
]);
const systems = new Set<NeonTelemetrySystem>(['neon_sql', 'neon_auth', 'public_cache']);
const routeFamilies = new Set<NeonTelemetryRouteFamily>([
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

let currentRouteFamily: () => NeonTelemetryRouteFamily | undefined = () => 'unscoped';

/** Supplies a server-runtime route label without exposing async context here. */
export function setNeonTelemetryRouteFamilyProvider(
  provider: () => NeonTelemetryRouteFamily | undefined,
): void {
  currentRouteFamily = provider;
}

function safeRouteFamily(value: NeonTelemetryRouteFamily | undefined): NeonTelemetryRouteFamily {
  return value && routeFamilies.has(value) ? value : 'unscoped';
}

function readCurrentRouteFamily(): NeonTelemetryRouteFamily {
  try {
    return safeRouteFamily(currentRouteFamily());
  } catch {
    return 'unscoped';
  }
}

function safeMethod(method: string | undefined): NeonTelemetryMethod {
  const normalized = method?.toUpperCase() as NeonTelemetryMethod | undefined;
  return normalized && methods.has(normalized) ? normalized : 'OTHER';
}

function statusCategory(status: number): NeonTelemetryStatus {
  if (!Number.isInteger(status) || status < 100 || status > 599) return 'network_error';
  return `${Math.trunc(status / 100)}xx` as NeonTelemetryStatus;
}

function utcHour(unixMilliseconds: number): string {
  const date = new Date(unixMilliseconds);
  date.setUTCMinutes(0, 0, 0);
  return date.toISOString();
}

function aggregateKey(event: NeonTelemetryEvent, hourUtc: string): string {
  return [event.system, event.family, event.routeFamily ?? 'unscoped', event.method, event.status, hourUtc].join('|');
}

/**
 * Creates a bounded in-memory telemetry aggregator. Its only output is a set
 * of counters; request URLs, identifiers, SQL, headers, and error messages are
 * intentionally outside this API.
 */
export function createNeonCuTelemetry(
  config: NeonTelemetryConfig,
  write: (aggregate: NeonTelemetryAggregate) => void,
  now: () => number = Date.now,
) {
  const counts = new Map<string, NeonTelemetryAggregate>();
  const startedAtMs = config.startedAtUnixSeconds * 1000;
  const expiresAtMs = config.expiresAtUnixSeconds * 1000;
  const windowDurationMs = expiresAtMs - startedAtMs;
  const validWindow = Number.isSafeInteger(config.startedAtUnixSeconds)
    && Number.isSafeInteger(config.expiresAtUnixSeconds)
    && config.enabled
    && windowDurationMs >= MIN_WINDOW_MS
    && windowDurationMs <= MAX_WINDOW_MS;

  function isActive(at = now()): boolean {
    return validWindow && at >= startedAtMs && at < expiresAtMs;
  }

  function record(event: NeonTelemetryEvent, at = now()): void {
    if (!isActive(at)) return;
    if (!systems.has(event.system) || !families.has(event.family) || !statuses.has(event.status)) return;

    const safeEvent: Omit<NeonTelemetryEvent, 'routeFamily'> & { routeFamily: NeonTelemetryRouteFamily } = {
      system: event.system,
      family: event.family,
      routeFamily: safeRouteFamily(event.routeFamily),
      method: safeMethod(event.method),
      status: event.status,
    };
    const hourUtc = utcHour(at);
    const key = aggregateKey(safeEvent, hourUtc);
    const current = counts.get(key);
    counts.set(key, { ...safeEvent, hourUtc, count: (current?.count ?? 0) + 1 });
  }

  function flush(at = now()): number {
    if (!isActive(at)) {
      counts.clear();
      return 0;
    }

    return flushPending();
  }

  /** Drains counters already accepted during the window, including at expiry. */
  function flushPending(): number {
    const pending = [...counts.values()];
    counts.clear();
    for (const aggregate of pending) {
      try {
        write(aggregate);
      } catch {
        // Telemetry must not change the result of a database or auth request.
      }
    }
    return pending.length;
  }

  return {
    isConfigured: () => validWindow,
    isActive,
    record,
    flush,
    flushPending,
    pendingAggregateCount: () => counts.size,
  };
}

function unixSeconds(value: string | undefined): number {
  if (!value || !/^\d{10}$/.test(value)) return 0;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

const telemetry = createNeonCuTelemetry({
  enabled: process.env.LUNIDEX_CU_TELEMETRY_ENABLED === 'true',
  startedAtUnixSeconds: unixSeconds(process.env.LUNIDEX_CU_TELEMETRY_STARTED_AT),
  expiresAtUnixSeconds: unixSeconds(process.env.LUNIDEX_CU_TELEMETRY_EXPIRES_AT),
}, (aggregate) => {
  console.info(JSON.stringify({ event: 'lunidex_neon_cu_telemetry', ...aggregate }));
});

type FlushTimerRecorder = Pick<ReturnType<typeof createNeonCuTelemetry>, 'isActive' | 'flush' | 'flushPending'>;

/** Starts on first observed activity and drains accepted counters on expiry. */
export function createNeonTelemetryFlushController(
  recorder: FlushTimerRecorder,
  timers: {
    setInterval?: (callback: () => void, intervalMs: number) => ReturnType<typeof setInterval>;
    clearInterval?: (timer: ReturnType<typeof setInterval>) => void;
    intervalMs?: number;
  } = {},
): { ensureFlushTimer: () => void; stop: () => void } {
  const setTimer = timers.setInterval ?? setInterval;
  const clearTimer = timers.clearInterval ?? clearInterval;
  const intervalMs = timers.intervalMs ?? FLUSH_INTERVAL_MS;
  let timer: ReturnType<typeof setInterval> | null = null;

  function stop(): void {
    if (timer) clearTimer(timer);
    timer = null;
  }

  function ensureFlushTimer(): void {
    if (timer || !recorder.isActive()) return;
    timer = setTimer(() => {
      if (!recorder.isActive()) {
        // Events accepted before expiry must not be discarded by flush()'s
        // normal inactive-window guard.
        recorder.flushPending();
        stop();
        return;
      }
      recorder.flush();
    }, intervalMs);
    timer.unref?.();
  }

  return { ensureFlushTimer, stop };
}

const flushController = createNeonTelemetryFlushController(telemetry);
const ensureFlushTimer = flushController.ensureFlushTimer;

export function recordNeonHttpCall(
  event: Omit<NeonTelemetryEvent, 'method' | 'status'>,
  method: string | undefined,
  status: number | 'network_error',
): void {
  if (!telemetry.isActive()) return;
  ensureFlushTimer();
  telemetry.record({
    ...event,
    method: safeMethod(method),
    status: status === 'network_error' ? status : statusCategory(status),
  });
}

export function flushNeonCuTelemetry(): number {
  return telemetry.flush();
}

/**
 * Adapter kept on the instrumentation side of the boundary. It can be tested
 * with synthetic events without importing any cache implementation.
 */
function forwardPublicCacheEventToTelemetry(
  event: Readonly<PublicCacheEvent>,
  recorder: Pick<ReturnType<typeof createNeonCuTelemetry>, 'record'>,
  routeFamily: NeonTelemetryRouteFamily | undefined,
): void {
  recorder.record({
    system: 'public_cache',
    family: event.family,
    method: event.method,
    status: event.outcome,
    routeFamily: safeRouteFamily(routeFamily),
  });
}

export function connectPublicCacheEventsToTelemetry(
  recorder: TelemetryRecorder,
  getRouteFamily: () => NeonTelemetryRouteFamily | undefined,
  ensureFlush: () => void = () => {},
  subscribe: typeof subscribeToPublicCacheEvents = subscribeToPublicCacheEvents,
): () => void {
  if (!recorder.isConfigured()) return () => {};
  return subscribe((event) => {
    if (!recorder.isActive()) return;
    ensureFlush();
    let routeFamily: NeonTelemetryRouteFamily | undefined;
    try {
      routeFamily = getRouteFamily();
    } catch {
      routeFamily = undefined;
    }
    forwardPublicCacheEventToTelemetry(event, recorder, routeFamily);
  });
}

connectPublicCacheEventsToTelemetry(telemetry, readCurrentRouteFamily, ensureFlushTimer);

export function isNeonCuTelemetryConfigured(): boolean {
  return telemetry.isConfigured();
}

function authFamilyForPath(pathname: string): NeonTelemetryFamily {
  const pathOnly = pathname.split('?', 1)[0];
  if (/(?:^|\/)get-session\/?$/i.test(pathOnly)) return 'auth_session';
  if (/(?:^|\/)jwks(?:\.json)?\/?$/i.test(pathOnly) || /\.well-known\/.+\/keys?\/?$/i.test(pathOnly)) {
    return 'auth_jwks';
  }
  if (/(?:^|\/)api\/auth\//i.test(pathOnly)) return 'auth_operation';
  return 'auth_other';
}

export function classifyNeonAuthPath(pathname: string): NeonTelemetryFamily {
  return authFamilyForPath(pathname);
}

type TelemetryRecorder = Pick<ReturnType<typeof createNeonCuTelemetry>, 'isConfigured' | 'isActive' | 'record'>;
type NeonRequestSelector = (input: RequestInfo | URL, init?: RequestInit) => Omit<NeonTelemetryEvent, 'method' | 'status'> | null;

/** Wraps a fetch implementation while passing no request contents to telemetry. */
export function wrapNeonFetchForTelemetry(
  originalFetch: typeof fetch,
  recorder: TelemetryRecorder,
  select: NeonRequestSelector,
  ensureFlush: () => void = () => {},
): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (!recorder.isActive()) return originalFetch(input, init);

    let event: Omit<NeonTelemetryEvent, 'method' | 'status'> | null;
    try {
      event = select(input, init);
    } catch {
      event = null;
    }
    if (!event) return originalFetch(input, init);

    // Arm the aggregate flush before awaiting provider I/O; cache events are
    // not required for SQL/Auth telemetry to be persisted locally.
    ensureFlush();
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    try {
      const response = await originalFetch(input, init);
      recorder.record({ ...event, method: safeMethod(method), status: statusCategory(response.status) });
      return response;
    } catch (error) {
      recorder.record({ ...event, method: safeMethod(method), status: 'network_error' });
      throw error;
    }
  };
}

let authFetchInstalled = false;

/** Counts outbound fetches to the configured Neon Auth/JWKS origins only. */
export function installNeonAuthFetchInstrumentation(): void {
  if (authFetchInstalled || !telemetry.isConfigured()) return;

  const authOrigins = new Set<string>();
  for (const value of [process.env.NEON_AUTH_BASE_URL, process.env.NEON_AUTH_JWKS_URL]) {
    if (!value) continue;
    try {
      authOrigins.add(new URL(value).origin);
    } catch {
      // Invalid provider configuration should not break application startup.
    }
  }
  if (authOrigins.size === 0) return;

  const originalFetch = globalThis.fetch;
  globalThis.fetch = wrapNeonFetchForTelemetry(originalFetch, telemetry, (input) => {
    let url: URL;
    try {
      url = new URL(input instanceof Request ? input.url : input.toString());
    } catch {
      return null;
    }
    if (!authOrigins.has(url.origin)) return null;
    return {
      system: 'neon_auth',
      family: authFamilyForPath(url.pathname),
      routeFamily: readCurrentRouteFamily(),
    };
  }, ensureFlushTimer);
  authFetchInstalled = true;
}

let sqlFetchInstalled = false;

/**
 * Wraps the Neon serverless driver's actual fetch hook. The request body is
 * opaque to this wrapper, so SQL text and parameters are never inspected.
 */
export function installNeonSqlFetchInstrumentation(fetchHook: {
  get: () => typeof fetch | undefined;
  set: (fetchFunction: typeof fetch) => void;
}): void {
  if (sqlFetchInstalled || !telemetry.isConfigured()) return;
  const originalFetch = fetchHook.get() ?? globalThis.fetch;
  fetchHook.set(wrapNeonFetchForTelemetry(originalFetch, telemetry, () => ({
    system: 'neon_sql',
    family: 'query_api',
    routeFamily: readCurrentRouteFamily(),
  }), ensureFlushTimer));
  sqlFetchInstalled = true;
}
