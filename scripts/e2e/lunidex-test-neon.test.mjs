import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  assertMigrationSetAndBuildSql,
  classifyEmptySchemaResult,
  classifySyntheticAuthAccountCount,
  EXPECTED_AUTH_HOST,
  EXPECTED_ENDPOINT_ID,
  MIGRATION_FILES,
  parseAndValidateTestTargets,
  postgresClientEnvironment,
  READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL,
  READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL,
  runPsql,
  syntheticAuthCountIsZero,
} from './lunidex-test-neon.mjs';

const databaseUrl = `postgresql://test-role:test-password@${EXPECTED_ENDPOINT_ID}-pooler.c-10.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require`;
const authUrl = `https://${EXPECTED_AUTH_HOST}/auth`;

test('accepts only the pinned test database and Neon Auth hosts', () => {
  const parsed = parseAndValidateTestTargets(databaseUrl, authUrl, authUrl);
  assert.equal(parsed.host.split('.')[0], `${EXPECTED_ENDPOINT_ID}-pooler`);
  assert.equal(parsed.database, 'neondb');
  assert.equal(parsed.channelBinding, 'require');
  assert.equal(postgresClientEnvironment(parsed).PGSSLMODE, 'verify-full');
  assert.equal(postgresClientEnvironment(parsed).PGCHANNELBINDING, 'require');
  assert.doesNotThrow(() => parseAndValidateTestTargets(
    databaseUrl.replace('sslmode=require', 'sslmode=verify-full'),
    authUrl,
    authUrl,
  ));
  assert.throws(
    () => parseAndValidateTestTargets(
      'postgresql://role:password@production.example.com/neondb',
      authUrl,
      authUrl,
    ),
    /test endpoint identity check failed/,
  );
  assert.throws(
    () => parseAndValidateTestTargets(
      databaseUrl,
      'https://lunidex.app/api/auth',
      authUrl,
    ),
    /test endpoint identity check failed/,
  );
  for (const sslmode of ['disable', 'prefer']) {
    assert.throws(
      () => parseAndValidateTestTargets(
        databaseUrl.replace('sslmode=require', `sslmode=${sslmode}`),
        authUrl,
        authUrl,
      ),
      /test endpoint identity check failed/,
    );
  }
  assert.throws(
    () => parseAndValidateTestTargets(
      databaseUrl.replace('channel_binding=require', 'channel_binding=disable'),
      authUrl,
      authUrl,
    ),
    /test endpoint identity check failed/,
  );
});

test('distinguishes empty schema, non-extension objects, and metadata query failures', () => {
  assert.equal(classifyEmptySchemaResult({ ok: true, output: 'empty' }), 'empty');
  assert.equal(classifyEmptySchemaResult({ ok: true, output: 'not-empty' }), 'non-extension-schema-objects-present');
  assert.equal(classifyEmptySchemaResult({ ok: false, output: '' }), 'metadata-query-failed');
  assert.equal(classifyEmptySchemaResult({ ok: true, output: '' }), 'unexpected-metadata-result');
});

test('synthetic Auth account count requires a verified catalog contract and emits only an aggregate', () => {
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL, /^\s*begin read only;/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL, /set local statement_timeout = '8s'/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL, /set local lock_timeout = '2s'/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL, /pg_catalog\.pg_class/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_CONTRACT_SQL, /pg_catalog\.pg_attribute/i);

  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL, /^\s*begin read only;/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL, /set local statement_timeout = '8s'/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL, /set local lock_timeout = '2s'/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL, /select count\(\*\)::text/i);
  assert.match(READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL, /\^lunidex-e2e\[\+\]\[0-9a-f\]\{32\}@example\[\.\]test\$/);
  assert.doesNotMatch(READ_ONLY_SYNTHETIC_AUTH_USER_COUNT_SQL, /select\s+(?:email|id|\*)/i);

  assert.deepEqual(
    classifySyntheticAuthAccountCount({ ok: true, output: 'ready' }, { ok: true, output: '2' }),
    { status: 'verified', count: '2' },
  );
  assert.equal(syntheticAuthCountIsZero({ status: 'verified', count: '0' }), true);
  assert.equal(syntheticAuthCountIsZero({ status: 'verified', count: '2' }), false);
  assert.equal(syntheticAuthCountIsZero({ status: 'unverified' }), false);
  assert.deepEqual(
    classifySyntheticAuthAccountCount({ ok: true, output: 'unverified' }, { ok: true, output: '2' }),
    { status: 'unverified' },
  );
  assert.deepEqual(
    classifySyntheticAuthAccountCount({ ok: false, output: '' }, { ok: true, output: '2' }),
    { status: 'unverified' },
  );
  assert.deepEqual(
    classifySyntheticAuthAccountCount({ ok: true, output: 'ready' }, { ok: false, output: '' }),
    { status: 'unverified' },
  );
  assert.deepEqual(
    classifySyntheticAuthAccountCount({ ok: true, output: 'ready' }, { ok: true, output: 'email@example.test' }),
    { status: 'unverified' },
  );
});

test('psql scalar output is a bare marker for exact preflight classification', () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'lunidex-psql-marker-test-'));
  const fakePsql = path.join(workspace, 'psql');
  const originalPath = process.env.PATH;
  try {
    writeFileSync(fakePsql, `#!${process.execPath}\nconst args = process.argv.slice(2);\nif (!args.includes('--tuples-only') || !args.includes('--no-align') || !args.includes('--command')) process.exit(23);\nprocess.stdout.write('empty\\n');\n`);
    chmodSync(fakePsql, 0o700);
    process.env.PATH = workspace + path.delimiter + (originalPath ?? '');
    const result = runPsql({ host: '127.0.0.1', port: '5432', user: 'test-role', password: 'test-password', database: 'test-db' }, 'select marker');
    assert.equal(result.ok, true);
    assert.equal(result.output, 'empty');
    assert.equal(classifyEmptySchemaResult(result), 'empty');
  } finally {
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('builds one fixed migration order and strips only a single outer transaction pair', () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'lunidex-migration-dry-run-'));
  const masterRoot = path.join(workspace, 'master');
  const repairRoot = path.join(workspace, 'repair');
  const masterMigrationDirectory = path.join(masterRoot, 'neon', 'migrations');
  const repairMigrationDirectory = path.join(repairRoot, 'neon', 'migrations');
  mkdirSync(masterMigrationDirectory, { recursive: true });
  mkdirSync(repairMigrationDirectory, { recursive: true });
  try {
    for (const filename of MIGRATION_FILES) {
      const directory = filename.startsWith('0011_') || filename.startsWith('0012_')
        ? repairMigrationDirectory
        : masterMigrationDirectory;
      const transactionWrapper = filename.startsWith('0011_') || filename.startsWith('0012_')
        ? 'select 1;\n'
        : 'begin;\nselect 1;\ncommit;\n';
      writeFileSync(path.join(directory, filename), transactionWrapper);
    }
    const sql = assertMigrationSetAndBuildSql(masterRoot, repairRoot);
    const positions = MIGRATION_FILES.map((filename) => sql.indexOf(`-- Reviewed migration: ${filename}`));
    assert.ok(positions.every((position) => position >= 0));
    assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
    assert.doesNotMatch(sql, /^\s*(?:begin|commit)\s*;/im);

    writeFileSync(path.join(repairMigrationDirectory, MIGRATION_FILES.at(-1)), 'create index concurrently unsafe_idx on public.user_state(user_id);\n');
    assert.throws(() => assertMigrationSetAndBuildSql(masterRoot, repairRoot), /cannot run atomically/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('fails closed when either reviewed repair migration is absent', () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'lunidex-migration-missing-'));
  const masterRoot = path.join(workspace, 'master');
  const repairRoot = path.join(workspace, 'repair');
  mkdirSync(path.join(masterRoot, 'neon', 'migrations'), { recursive: true });
  mkdirSync(path.join(repairRoot, 'neon', 'migrations'), { recursive: true });
  try {
    for (const filename of MIGRATION_FILES.slice(0, -1)) {
      const directory = filename.startsWith('0011_') ? repairRoot : masterRoot;
      writeFileSync(path.join(directory, 'neon', 'migrations', filename), 'select 1;\n');
    }
    assert.throws(
      () => assertMigrationSetAndBuildSql(masterRoot, repairRoot),
      /0012_repair_tcg_price_history_refresh_targets\.sql/,
    );
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
