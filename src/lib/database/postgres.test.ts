import type { QueryResultRow } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPostgresSql } from './postgres';

interface RecordedQuery {
  text: string;
  values: unknown[];
}

function makePool(options: { failBegin?: boolean } = {}) {
  const calls: RecordedQuery[] = [];
  let releaseCount = 0;
  let discardedCount = 0;
  let inFlightQueries = 0;
  let maxInFlightQueries = 0;
  const query = async (text: string, values: unknown[] = []) => {
    inFlightQueries += 1;
    maxInFlightQueries = Math.max(maxInFlightQueries, inFlightQueries);
    try {
      await Promise.resolve();
      calls.push({ text, values });
      if (options.failBegin && text.startsWith('BEGIN')) throw new Error('begin failed');
      if (text === 'FAIL') throw new Error('query failed');
      const row = { statement: text, values } as unknown as QueryResultRow;
      return { rows: [row] };
    } finally {
      inFlightQueries -= 1;
    }
  };

  return {
    calls,
    get releaseCount() {
      return releaseCount;
    },
    get discardedCount() {
      return discardedCount;
    },
    get maxInFlightQueries() {
      return maxInFlightQueries;
    },
    query,
    async connect() {
      return {
        query,
        release(error?: boolean) {
          releaseCount += 1;
          if (error) discardedCount += 1;
        },
      };
    },
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('createPostgresSql', () => {
  it('binds tagged-template values as PostgreSQL parameters', async () => {
    const pool = makePool();
    const sql = createPostgresSql(pool);

    const rows = await sql`SELECT ${'user input'}::text AS name, ${7}::int AS count`;

    expect(pool.calls).toEqual([{
      text: 'SELECT $1::text AS name, $2::int AS count',
      values: ['user input', 7],
    }]);
    expect(rows[0]?.values).toEqual(['user input', 7]);
  });

  it('passes parameterized query values through unchanged', async () => {
    const pool = makePool();
    const sql = createPostgresSql(pool);

    await sql.query('SELECT $1::text AS name', ['Pikachu']);

    expect(pool.calls).toEqual([{
      text: 'SELECT $1::text AS name',
      values: ['Pikachu'],
    }]);
  });

  it('preserves raw fragments while numbering later bound values', async () => {
    const pool = makePool();
    const sql = createPostgresSql(pool);

    await sql`SELECT ${sql.unsafe('now()')} AS checked_at, ${7}::int AS id`;

    expect(pool.calls[0]).toEqual({
      text: 'SELECT now() AS checked_at, $1::int AS id',
      values: [7],
    });
  });

  it('commits callback queries in order without overlapping client calls', async () => {
    const pool = makePool();
    const sql = createPostgresSql(pool);

    const results = await sql.transaction((transaction) => [
      transaction`UPDATE public.profiles SET name = ${'Pika'} WHERE id = ${1}`,
      transaction.query('SELECT $1::int AS id', [1]),
    ], { isolationLevel: 'Serializable' });

    expect(pool.calls.map(({ text }) => text)).toEqual([
      'BEGIN ISOLATION LEVEL SERIALIZABLE',
      'UPDATE public.profiles SET name = $1 WHERE id = $2',
      'SELECT $1::int AS id',
      'COMMIT',
    ]);
    expect(pool.maxInFlightQueries).toBe(1);
    expect(results).toHaveLength(2);
    expect(pool.releaseCount).toBe(1);
  });

  it('rolls back failed callback queries, skips trailing queries, and releases the connection', async () => {
    const pool = makePool();
    const sql = createPostgresSql(pool);

    await expect(sql.transaction((transaction) => [
      transaction.query('FAIL'),
      transaction.query('SELECT 2'),
    ])).rejects.toThrow('query failed');

    expect(pool.calls.map(({ text }) => text)).toEqual(['BEGIN', 'FAIL', 'ROLLBACK']);
    expect(pool.maxInFlightQueries).toBe(1);
    expect(pool.releaseCount).toBe(1);
    expect(pool.discardedCount).toBe(0);
  });

  it('discards the connection when BEGIN fails', async () => {
    const pool = makePool({ failBegin: true });
    const sql = createPostgresSql(pool);

    await expect(sql.transaction(() => [])).rejects.toThrow('begin failed');

    expect(pool.releaseCount).toBe(1);
    expect(pool.discardedCount).toBe(1);
  });
});

describe('database server configuration', () => {
  it('returns no client when neither connection URL is configured', async () => {
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('NEON_DATABASE_URL', '');
    vi.resetModules();

    const server = await import('./postgres');

    expect(server.isPostgresConfigured).toBe(false);
    expect(server.getPostgresClient()).toBeNull();
  });

  it('reuses one PostgreSQL client for the process', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://tester:secret@127.0.0.1:5432/lunidex');
    vi.stubEnv('NEON_DATABASE_URL', '');
    vi.resetModules();

    const server = await import('./postgres');
    const first = server.getPostgresClient();
    const second = server.getPostgresClient();

    expect(first).not.toBeNull();
    expect(second).toBe(first);
    try {
      await globalThis.__lunidexPostgresPool?.end();
    } finally {
      delete globalThis.__lunidexPostgresPool;
      delete globalThis.__lunidexPostgresSql;
    }
  });
});
