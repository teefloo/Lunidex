import { getPostgresClient, type PostgresSql } from '@/lib/database/postgres';
import { rateLimit } from '@/lib/rate-limit';

const DEFAULT_WINDOW_MS = 60_000;
const MAX_KEY_LENGTH = 256;
const MISSING_TABLE_CACHE_MS = 60_000;

interface HitCountRow {
  hit_count: number | string;
}

export type RateLimitFallbackMode = 'tight-memory' | 'deny';
export type RateLimitBackend = 'postgres' | 'memory-fallback' | 'fail-closed';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  backend: RateLimitBackend;
}

export interface PostgresRateLimitOptions {
  windowMs?: number;
  nowMs?: number;
  fallbackMode?: RateLimitFallbackMode;
}

const missingTableUntilBySql = new WeakMap<PostgresSql, number>();

function resolveWindowMs(windowMs: number | undefined): number {
  return windowMs && Number.isFinite(windowMs) && windowMs >= 1_000
    ? Math.floor(windowMs)
    : DEFAULT_WINDOW_MS;
}

function normalizeBucketKey(key: string): string {
  if (key.length <= MAX_KEY_LENGTH) return key;

  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `hash:${(hash >>> 0).toString(16)}:${key.length}`;
}

function isUndefinedTableError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const code = 'code' in error ? (error as { code?: unknown }).code : undefined;
  if (code === '42P01') return true;
  const message = error instanceof Error ? error.message : '';
  return message.includes('rate_limit_buckets') && message.includes('does not exist');
}

function applyFallback(
  key: string,
  limit: number,
  windowMs: number,
  nowMs: number,
  fallbackMode: RateLimitFallbackMode,
): RateLimitResult {
  const resetAt = Math.floor(nowMs / windowMs) * windowMs + windowMs;
  if (fallbackMode === 'deny') {
    return {
      allowed: false,
      remaining: 0,
      resetAt,
      backend: 'fail-closed',
    };
  }

  // Enforce a stricter per-instance cap during degraded fallback so a
  // transient DB outage cannot multiply the effective limit across N instances.
  const strictLimit = Math.max(1, Math.floor(limit / 2));
  const allowed = rateLimit(key, strictLimit);
  return {
    allowed,
    remaining: allowed ? Math.max(0, strictLimit - 1) : 0,
    resetAt,
    backend: 'memory-fallback',
  };
}

/**
 * Multi-instance fixed-window rate limiter backed by `public.rate_limit_buckets`.
 * Falls back according to `options.fallbackMode` (default `'tight-memory'`) if
 * Postgres is not configured or if the database call fails.
 * If `public.rate_limit_buckets` has not been migrated yet (`42P01`), gracefully
 * falls back to `'tight-memory'` and caches that state for 60s before retrying.
 */
export async function consumePostgresRateLimit(
  sql: PostgresSql | null,
  key: string,
  maxRequests: number,
  options: PostgresRateLimitOptions = {},
): Promise<RateLimitResult> {
  const windowMs = resolveWindowMs(options.windowMs);
  const nowMs = options.nowMs ?? Date.now();
  const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
  const resetAt = windowStartMs + windowMs;

  if (!Number.isFinite(maxRequests) || maxRequests < 1) {
    return {
      allowed: false,
      remaining: 0,
      resetAt,
      backend: 'fail-closed',
    };
  }

  const limit = Math.floor(maxRequests);
  const fallbackMode = options.fallbackMode ?? 'tight-memory';

  if (!sql) {
    return applyFallback(key, limit, windowMs, nowMs, fallbackMode);
  }

  const missingUntil = missingTableUntilBySql.get(sql) ?? 0;
  if (nowMs < missingUntil) {
    return applyFallback(key, limit, windowMs, nowMs, 'tight-memory');
  }

  const windowStart = new Date(windowStartMs).toISOString();
  const expiresAt = new Date(windowStartMs + windowMs * 2).toISOString();
  const bucketKey = normalizeBucketKey(key);

  try {
    const rows = await sql<HitCountRow>`
      insert into public.rate_limit_buckets (bucket_key, window_start, hit_count, expires_at)
      values (${bucketKey}, ${windowStart}::timestamptz, 1, ${expiresAt}::timestamptz)
      on conflict (bucket_key, window_start) do update
      set hit_count = public.rate_limit_buckets.hit_count + 1,
          expires_at = greatest(public.rate_limit_buckets.expires_at, excluded.expires_at)
      returning hit_count
    `;
    const hitCount = Number(rows[0]?.hit_count ?? 0);
    if (!Number.isFinite(hitCount) || hitCount < 1) {
      return applyFallback(key, limit, windowMs, nowMs, fallbackMode);
    }
    return {
      allowed: hitCount <= limit,
      remaining: Math.max(0, limit - hitCount),
      resetAt,
      backend: 'postgres',
    };
  } catch (error) {
    if (isUndefinedTableError(error)) {
      missingTableUntilBySql.set(sql, nowMs + MISSING_TABLE_CACHE_MS);
      return applyFallback(key, limit, windowMs, nowMs, 'tight-memory');
    }
    return applyFallback(key, limit, windowMs, nowMs, fallbackMode);
  }
}

/**
 * Convenience wrapper for Next.js route handlers using the shared Postgres client.
 */
export async function consumeRouteRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number = DEFAULT_WINDOW_MS,
  options: Omit<PostgresRateLimitOptions, 'windowMs'> = {},
): Promise<RateLimitResult> {
  return consumePostgresRateLimit(getPostgresClient(), key, maxRequests, {
    ...options,
    windowMs,
  });
}
