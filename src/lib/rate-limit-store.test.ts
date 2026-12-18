import { describe, expect, it, vi } from 'vitest';
import type { PostgresSql } from '@/lib/database/postgres';
import { consumePostgresRateLimit } from './rate-limit-store';

function createMockSql(handler: (strings: TemplateStringsArray, values: unknown[]) => Promise<Array<{ hit_count: number }>>): PostgresSql {
  const fn = vi.fn(handler) as unknown as PostgresSql;
  return fn;
}

describe('consumePostgresRateLimit', () => {
  it('rejects non-positive or non-finite limits without querying Postgres', async () => {
    const sql = createMockSql(async () => [{ hit_count: 1 }]);

    expect(await consumePostgresRateLimit(sql, 'k', 0)).toBe(false);
    expect(await consumePostgresRateLimit(sql, 'k', -5)).toBe(false);
    expect(await consumePostgresRateLimit(sql, 'k', Number.NaN)).toBe(false);
    expect(sql).not.toHaveBeenCalled();
  });

  it('allows requests up to the limit and rejects once exceeded', async () => {
    let count = 0;
    const sql = createMockSql(async () => {
      count += 1;
      return [{ hit_count: count }];
    });

    expect(await consumePostgresRateLimit(sql, 'pg-rl-allow', 2, { nowMs: 120_000, windowMs: 60_000 })).toBe(true);
    expect(await consumePostgresRateLimit(sql, 'pg-rl-allow', 2, { nowMs: 125_000, windowMs: 60_000 })).toBe(true);
    expect(await consumePostgresRateLimit(sql, 'pg-rl-allow', 2, { nowMs: 130_000, windowMs: 60_000 })).toBe(false);
  });

  it('falls back to in-memory rateLimit when sql is null', async () => {
    const key = 'pg-rl-null-fallback';
    expect(await consumePostgresRateLimit(null, key, 1)).toBe(true);
    expect(await consumePostgresRateLimit(null, key, 1)).toBe(false);
  });

  it('falls back to in-memory rateLimit when Postgres throws', async () => {
    const sql = createMockSql(async () => {
      throw new Error('relation "public.rate_limit_buckets" does not exist');
    });
    const key = 'pg-rl-error-fallback';

    expect(await consumePostgresRateLimit(sql, key, 1)).toBe(true);
    expect(await consumePostgresRateLimit(sql, key, 1)).toBe(false);
  });
});
