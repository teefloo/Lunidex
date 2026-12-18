import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import pg from 'pg';

const MIGRATION_PATH = path.resolve('neon/migrations/0016_rate_limit_buckets.sql');
const PORT = 55439;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunidex-pg17-rl-'));
const dataDir = path.join(tmpDir, 'data');
const logFile = path.join(tmpDir, 'postgres.log');

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function main() {
  let started = false;
  let poolA;
  let poolB;

  try {
    execFileSync('initdb', ['-D', dataDir, '-U', 'postgres', '--auth=trust', '--no-sync'], {
      stdio: 'pipe',
    });
    fs.appendFileSync(
      path.join(dataDir, 'postgresql.conf'),
      `\nlisten_addresses = '127.0.0.1'\nport = ${PORT}\nmax_connections = 25\nshared_buffers = 32MB\n`,
    );
    execFileSync('pg_ctl', ['-D', dataDir, '-l', logFile, '-w', 'start'], { stdio: 'pipe' });
    started = true;

    const connectionString = `postgresql://postgres@127.0.0.1:${PORT}/postgres`;
    poolA = new pg.Pool({ connectionString, max: 6 });
    poolB = new pg.Pool({ connectionString, max: 6 });

    const migrationSql = fs.readFileSync(MIGRATION_PATH, 'utf8');
    await poolA.query(migrationSql);
    // Verify idempotency
    await poolA.query(migrationSql);

    const LIMIT = 50;
    const TOTAL_REQUESTS = 100;
    const WINDOW_MS = 60_000;
    const windowStart = new Date(Math.floor(Date.now() / WINDOW_MS) * WINDOW_MS).toISOString();
    const expiresAt = new Date(Math.floor(Date.now() / WINDOW_MS) * WINDOW_MS + WINDOW_MS * 2).toISOString();

    const query = `
      INSERT INTO public.rate_limit_buckets (bucket_key, window_start, hit_count, expires_at)
      VALUES ($1, $2::timestamptz, 1, $3::timestamptz)
      ON CONFLICT (bucket_key, window_start)
      DO UPDATE SET hit_count = public.rate_limit_buckets.hit_count + 1
      RETURNING hit_count
    `;

    // Concurrently fire 50 requests through instance A and 50 through instance B
    const latencies = [];
    const results = await Promise.all(
      Array.from({ length: TOTAL_REQUESTS }, async (_, i) => {
        const pool = i % 2 === 0 ? poolA : poolB;
        const t0 = performance.now();
        const res = await pool.query(query, ['bench:multi-instance', windowStart, expiresAt]);
        latencies.push(performance.now() - t0);
        const hitCount = Number(res.rows[0].hit_count);
        return { instance: i % 2 === 0 ? 'A' : 'B', hitCount, allowed: hitCount <= LIMIT };
      }),
    );

    const allowedCount = results.filter((r) => r.allowed).length;
    const deniedCount = results.filter((r) => !r.allowed).length;
    const allowedA = results.filter((r) => r.instance === 'A' && r.allowed).length;
    const allowedB = results.filter((r) => r.instance === 'B' && r.allowed).length;

    // Seed 500 expired rows and measure retention delete latency
    await poolA.query(`
      INSERT INTO public.rate_limit_buckets (bucket_key, window_start, hit_count, expires_at)
      SELECT 'expired:' || g, now() - interval '10 minutes', 1, now() - interval '5 minutes'
      FROM generate_series(1, 500) AS g
    `);
    const delStart = performance.now();
    const delRes = await poolA.query(`DELETE FROM public.rate_limit_buckets WHERE expires_at < now()`);
    const delMs = performance.now() - delStart;

    const remainingRows = await poolA.query(`SELECT count(*)::int AS cnt FROM public.rate_limit_buckets`);

    console.log(
      JSON.stringify(
        {
          postgresVersion: (await poolA.query('SHOW server_version')).rows[0].server_version,
          migrationIdempotent: true,
          limit: LIMIT,
          totalConcurrentRequests: TOTAL_REQUESTS,
          allowedCount,
          deniedCount,
          allowedByInstance: { A: allowedA, B: allowedB },
          exactCapEnforced: allowedCount === LIMIT && deniedCount === TOTAL_REQUESTS - LIMIT,
          latencyMs: {
            p50: Number(percentile(latencies, 50).toFixed(2)),
            p95: Number(percentile(latencies, 95).toFixed(2)),
            p99: Number(percentile(latencies, 99).toFixed(2)),
            max: Number(Math.max(...latencies).toFixed(2)),
          },
          cleanup500ExpiredRows: {
            deleted: delRes.rowCount,
            durationMs: Number(delMs.toFixed(2)),
            remainingActiveRows: remainingRows.rows[0].cnt,
          },
        },
        null,
        2,
      ),
    );

    if (allowedCount !== LIMIT) {
      throw new Error(`Expected exactly ${LIMIT} allowed, got ${allowedCount}`);
    }
  } finally {
    if (poolA) await poolA.end().catch(() => {});
    if (poolB) await poolB.end().catch(() => {});
    if (started) {
      try {
        execFileSync('pg_ctl', ['-D', dataDir, '-m', 'fast', '-w', 'stop'], { stdio: 'pipe' });
      } catch {
        // best-effort cleanup
      }
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
