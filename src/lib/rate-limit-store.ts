import type { PostgresSql } from '@/lib/database/postgres';
import { rateLimit } from '@/lib/rate-limit';

const DEFAULT_WINDOW_MS = 60_000;
const MAX_KEY_LENGTH = 256;

interface HitCountRow {
  hit_count: number | string;
}

export interface PostgresRateLimitOptions {
  windowMs?: number;
  nowMs?: number;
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

/**
 * Multi-instance fixed-window rate limiter backed by `public.rate_limit_buckets`.
 * Falls back to the process-local `rateLimit()` helper if Postgres is not
 * configured or if the database call fails (for example before migration 0016
 * has been applied).
 */
export async function consumePostgresRateLimit(
  sql: PostgresSql | null,
  key: string,
  maxRequests: number,
  options: PostgresRateLimitOptions = {},
): Promise<boolean> {
  if (!Number.isFinite(maxRequests) || maxRequests < 1) return false;

  const limit = Math.floor(maxRequests);
  const windowMs = options.windowMs && Number.isFinite(options.windowMs) && options.windowMs >= 1_000
    ? Math.floor(options.windowMs)
    : DEFAULT_WINDOW_MS;

  if (!sql) {
    return rateLimit(key, limit);
  }

  const nowMs = options.nowMs ?? Date.now();
  const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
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
      return rateLimit(key, limit);
    }
    return hitCount <= limit;
  } catch {
    return rateLimit(key, limit);
  }
}
