import { describe, expect, it, vi } from 'vitest';
import type { PostgresSql } from '@/lib/database/postgres';
import { consumePostgresRateLimit } from './rate-limit-store';

function createMockSql(
  handler: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<Array<{ hit_count: number }>>,
): PostgresSql {
  return vi.fn(handler) as unknown as PostgresSql;
}

describe('consumePostgresRateLimit', () => {
  it('rejects non-positive or non-finite limits without querying Postgres', async () => {
    const sql = createMockSql(async () => [{ hit_count: 1 }]);

    const zero = await consumePostgresRateLimit(sql, 'k', 0, { nowMs: 120_000, windowMs: 60_000 });
    const negative = await consumePostgresRateLimit(sql, 'k', -5, { nowMs: 120_000, windowMs: 60_000 });
    const nan = await consumePostgresRateLimit(sql, 'k', Number.NaN, { nowMs: 120_000, windowMs: 60_000 });

    expect(zero).toMatchObject({ allowed: false, remaining: 0, resetAt: 180_000, backend: 'fail-closed' });
    expect(negative).toMatchObject({ allowed: false, remaining: 0, resetAt: 180_000, backend: 'fail-closed' });
    expect(nan).toMatchObject({ allowed: false, remaining: 0, resetAt: 180_000, backend: 'fail-closed' });
    expect(sql).not.toHaveBeenCalled();
  });

  it('enforces the exact global limit across two independent instances sharing the same DB state', async () => {
    const buckets = new Map<string, number>();

    const makeInstanceSql = () => createMockSql(async (_strings, ...values) => {
      const bucketKey = String(values[0]);
      const windowStart = String(values[1]);
      const compositeKey = `${bucketKey}|${windowStart}`;
      const nextCount = (buckets.get(compositeKey) ?? 0) + 1;
      buckets.set(compositeKey, nextCount);
      return [{ hit_count: nextCount }];
    });

    const instanceA = makeInstanceSql();
    const instanceB = makeInstanceSql();
    const key = 'pg-rl-multi-instance';

    expect(await consumePostgresRateLimit(instanceA, key, 3, { nowMs: 120_000, windowMs: 60_000 }))
      .toEqual({ allowed: true, remaining: 2, resetAt: 180_000, backend: 'postgres' });
    expect(await consumePostgresRateLimit(instanceB, key, 3, { nowMs: 125_000, windowMs: 60_000 }))
      .toEqual({ allowed: true, remaining: 1, resetAt: 180_000, backend: 'postgres' });
    expect(await consumePostgresRateLimit(instanceA, key, 3, { nowMs: 130_000, windowMs: 60_000 }))
      .toEqual({ allowed: true, remaining: 0, resetAt: 180_000, backend: 'postgres' });
    expect(await consumePostgresRateLimit(instanceB, key, 3, { nowMs: 135_000, windowMs: 60_000 }))
      .toEqual({ allowed: false, remaining: 0, resetAt: 180_000, backend: 'postgres' });
  });

  it('enforces the stricter tight-memory fallback cap (floor(limit / 2)) when sql is null', async () => {
    const key = 'pg-rl-null-tight-memory';
    // limit = 6 => tight fallback cap = 3
    expect(await consumePostgresRateLimit(null, key, 6, { nowMs: 120_000 }))
      .toMatchObject({ allowed: true, backend: 'memory-fallback', resetAt: 180_000 });
    expect(await consumePostgresRateLimit(null, key, 6, { nowMs: 121_000 }))
      .toMatchObject({ allowed: true, backend: 'memory-fallback', resetAt: 180_000 });
    expect(await consumePostgresRateLimit(null, key, 6, { nowMs: 122_000 }))
      .toMatchObject({ allowed: true, backend: 'memory-fallback', resetAt: 180_000 });
    expect(await consumePostgresRateLimit(null, key, 6, { nowMs: 123_000 }))
      .toMatchObject({ allowed: false, remaining: 0, backend: 'memory-fallback', resetAt: 180_000 });
  });

  it('fails closed in deny fallbackMode when sql is null or Postgres throws', async () => {
    const nullResult = await consumePostgresRateLimit(null, 'pg-rl-null-deny', 5, {
      nowMs: 120_000,
      fallbackMode: 'deny',
    });
    expect(nullResult).toEqual({
      allowed: false,
      remaining: 0,
      resetAt: 180_000,
      backend: 'fail-closed',
    });

    const sql = createMockSql(async () => {
      throw new Error('connection terminated');
    });
    const errorResult = await consumePostgresRateLimit(sql, 'pg-rl-err-deny', 5, {
      nowMs: 120_000,
      fallbackMode: 'deny',
    });
    expect(errorResult).toEqual({
      allowed: false,
      remaining: 0,
      resetAt: 180_000,
      backend: 'fail-closed',
    });
  });

  it('falls back to tight-memory on Postgres errors when fallbackMode is tight-memory', async () => {
    const sql = createMockSql(async () => {
      throw new Error('connection reset');
    });
    const key = 'pg-rl-error-tight-memory';
    // limit = 4 => tight fallback cap = 2
    expect(await consumePostgresRateLimit(sql, key, 4, { nowMs: 120_000 }))
      .toMatchObject({ allowed: true, backend: 'memory-fallback' });
    expect(await consumePostgresRateLimit(sql, key, 4, { nowMs: 121_000 }))
      .toMatchObject({ allowed: true, backend: 'memory-fallback' });
    expect(await consumePostgresRateLimit(sql, key, 4, { nowMs: 122_000 }))
      .toMatchObject({ allowed: false, remaining: 0, backend: 'memory-fallback' });
  });

  it('handles 42P01 gracefully, caches missing-table state for 60s, then recovers to Postgres', async () => {
    let tableExists = false;
    let calls = 0;
    const sql = createMockSql(async () => {
      calls += 1;
      if (!tableExists) {
        const err = new Error('relation "public.rate_limit_buckets" does not exist') as Error & { code: string };
        err.code = '42P01';
        throw err;
      }
      return [{ hit_count: 1 }];
    });

    // Even with fallbackMode: 'deny', missing table before migration 0016 falls back to tight-memory
    const first = await consumePostgresRateLimit(sql, 'pg-rl-42p01', 4, {
      nowMs: 120_000,
      fallbackMode: 'deny',
    });
    expect(first).toMatchObject({ allowed: true, backend: 'memory-fallback' });
    expect(calls).toBe(1);

    // Within 60s, cached missing-table state skips Postgres query
    const second = await consumePostgresRateLimit(sql, 'pg-rl-42p01', 4, {
      nowMs: 150_000,
      fallbackMode: 'deny',
    });
    expect(second).toMatchObject({ allowed: true, backend: 'memory-fallback' });
    expect(calls).toBe(1);

    // Once migration 0016 is applied and cache expires, automatically switches to Postgres
    tableExists = true;
    const third = await consumePostgresRateLimit(sql, 'pg-rl-42p01', 4, {
      nowMs: 180_001,
      fallbackMode: 'deny',
    });
    expect(third).toEqual({
      allowed: true,
      remaining: 3,
      resetAt: 240_000,
      backend: 'postgres',
    });
    expect(calls).toBe(2);
  });
});
