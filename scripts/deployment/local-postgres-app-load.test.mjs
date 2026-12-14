import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildPgbenchArgs,
  buildReadOnlySql,
  LIMITS,
  LocalLoadError,
  parseOptions,
  parsePgbenchSummary,
  PG_BENCH_SQL,
  readSyntheticCookieFile,
  validateAppUrl,
  validateCookie,
  validateDatabaseUrl,
} from './local-postgres-app-load.mjs';

function category(assertion, expected) {
  assert.throws(assertion, (error) => error instanceof LocalLoadError && error.category === expected);
}

test('only accepts TCP loopback and dedicated rehearsal database names', () => {
  assert.deepEqual(validateDatabaseUrl('postgresql://load_user:secret@127.0.0.1:5433/lunidex_rehearsal_load_test01'), {
    host: '127.0.0.1',
    port: '5433',
    user: 'load_user',
    password: 'secret',
    database: 'lunidex_rehearsal_load_test01',
  });
  assert.equal(validateDatabaseUrl('postgresql://load_user@[::1]:5432/lunidex_rehearsal_run_test02').host, '::1');
  category(() => validateDatabaseUrl('postgresql://load_user@localhost/lunidex_rehearsal_run_test02'), 'database_target_not_allowed');
  category(() => validateDatabaseUrl('postgresql://load_user@db.example/lunidex_rehearsal_load_test01'), 'database_target_not_allowed');
  category(() => validateDatabaseUrl('postgresql://load_user@127.0.0.1/lunidex_rehearsal_recovered_20261213'), 'database_target_not_allowed');
  category(() => validateDatabaseUrl('postgresql://load_user@127.0.0.1/lunidex_migration_work_20261213'), 'database_target_not_allowed');
  category(() => validateDatabaseUrl('postgresql://load_user@127.0.0.1/lunidex_rehearsal_load_test01?sslmode=disable'), 'database_target_not_allowed');
});

test('only accepts an HTTP app origin on loopback', () => {
  assert.equal(validateAppUrl('http://127.0.0.1:3000').pathname, '/api/auth/get-session');
  assert.equal(validateAppUrl('http://[::1]:3001/').port, '3001');
  category(() => validateAppUrl('http://localhost:3000'), 'app_target_not_allowed');
  category(() => validateAppUrl('https://127.0.0.1:3000'), 'app_target_not_allowed');
  category(() => validateAppUrl('http://lunidex.app'), 'app_target_not_allowed');
  category(() => validateAppUrl('http://127.0.0.1:3000/api/auth/get-session'), 'app_target_not_allowed');
});

test('load options enforce bounded duration and concurrency', () => {
  assert.deepEqual(parseOptions([]), {
    durationSeconds: LIMITS.durationSeconds.default,
    httpConcurrency: LIMITS.httpConcurrency.default,
    pgbenchConcurrency: LIMITS.pgbenchConcurrency.default,
  });
  assert.deepEqual(parseOptions(['--duration-seconds', '10', '--http-concurrency', '1', '--pgbench-concurrency', '5']), {
    durationSeconds: 10,
    httpConcurrency: 1,
    pgbenchConcurrency: 5,
  });
  category(() => parseOptions(['--duration-seconds', '301']), 'load_limit_exceeded');
  category(() => parseOptions(['--http-concurrency', '11']), 'load_limit_exceeded');
  category(() => parseOptions(['--unknown', '1']), 'invalid_arguments');
});

test('cookie validation accepts only a Better Auth session cookie and logs no value', () => {
  assert.match(validateCookie('lunidex-auth.session_token=synthetic-secret'), /^lunidex-auth\.session_token=/);
  category(() => validateCookie('other-session=secret'), 'synthetic_cookie_invalid');
  category(() => validateCookie('lunidex-auth.session_token=secret\nSet-Cookie: leaked'), 'synthetic_cookie_invalid');
});

test('cookie files must be private and outside the repository', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'lunidex-load-test-'));
  const repo = path.join(tempRoot, 'repo');
  const outside = path.join(tempRoot, 'cookie.txt');
  const inside = path.join(repo, 'cookie.txt');
  try {
    await mkdir(repo);
    await writeFile(outside, 'lunidex-auth.session_token=synthetic-secret\n', { mode: 0o600 });
    await writeFile(inside, 'lunidex-auth.session_token=synthetic-secret\n', { mode: 0o600 });
    assert.match(await readSyntheticCookieFile(outside, repo), /^lunidex-auth\.session_token=/);
    await assert.rejects(readSyntheticCookieFile(inside, repo), (error) => (
      error instanceof LocalLoadError && error.category === 'cookie_file_not_allowed'
    ));
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('pgbench receives local DB coordinates, never a URL or session cookie, and executes reads only', () => {
  const target = validateDatabaseUrl('postgresql://load_user:db-secret@127.0.0.1:5432/lunidex_rehearsal_load_test03');
  const args = buildPgbenchArgs(target, { durationSeconds: 30, pgbenchConcurrency: 4 }, '/tmp/read-only.sql');
  assert.ok(args.includes('lunidex_rehearsal_load_test03'));
  assert.ok(!args.some((arg) => arg.includes('db-secret')));
  assert.ok(!args.some((arg) => arg.includes('postgresql://')));
  assert.match(PG_BENCH_SQL, /^SELECT /m);
  assert.doesNotMatch(PG_BENCH_SQL, /\b(?:insert|update|delete|drop|truncate|alter|create)\b/i);
  assert.equal(args[args.indexOf('-R') + 1], '8');
});

test('database workload requires the synthetic Better Auth identity to exist in the target database', () => {
  const sql = buildReadOnlySql('load-test-123@lunidex.invalid');
  assert.match(sql, /neon_auth\."session"/);
  assert.match(sql, /u\.email = 'load-test-123@lunidex\.invalid'/);
  assert.match(sql, /SELECT 1 \/ CASE WHEN EXISTS/);
  assert.doesNotMatch(sql, /\b(?:insert|update|delete|drop|truncate|alter|create)\b/i);
  category(() => buildReadOnlySql("unsafe'@lunidex.invalid"), 'synthetic_better_auth_session_required');
  category(() => buildReadOnlySql('real-user@example.com'), 'synthetic_better_auth_session_required');
});

test('pgbench output is reduced to numeric counters', () => {
  const parsed = parsePgbenchSummary(`
number of transactions actually processed: 120
number of failed transactions: 0 (0.000%)
latency average = 12.34 ms
tps = 4.00 (without initial connection time)
`);
  assert.deepEqual(parsed, {
    transactions: 120,
    failedTransactions: 0,
    averageLatencyMs: 12.34,
    transactionsPerSecond: 4,
  });
});
